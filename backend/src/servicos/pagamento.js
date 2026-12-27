import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import * as repoPagamentos from '../repos/pagamentos.js';
import * as repoPedidos from '../repos/pedidos.js';
import { emTransacao } from '../db/pool.js';
import { ErroHttp } from '../erros.js';
import { formatarBRL, formatarCodigo } from './formatos.js';

const TEMPO_LIMITE_MS = 8_000;
const INTERVALO_CONFERENCIA_MS = 4_000;
const MAXIMO_CONFERIDOS = 500;
const PRAZO_PARA_PAGAR_MS = 24 * 60 * 60_000;
const FOLGA_DO_VENCIMENTO_MS = 60_000;
const ATRASO_PARA_AVISAR_MS = 15 * 60_000;
const VALIDADE_DO_RECUSADO_MS = 2 * 24 * 60 * 60_000;
const TEMPO_LIMITE_DO_PAINEL_MS = 3_000;
const ESPERA_DA_TRAVA_MS = 500;
const TENTATIVAS_COM_TRAVA = 6;

export class PagamentoIndisponivel extends Error {
  constructor(status = 0) {
    super('Mercado Pago indisponível.');
    this.status = status;
  }
}

const SITUACOES = {
  created: 'pendente',
  processing: 'pendente',
  action_required: 'pendente',
  processed: 'aprovado',
  failed: 'recusado',
  canceled: 'cancelado',
  expired: 'cancelado',
  refunded: 'devolvido',
  charged_back: 'devolvido'
};

const MUDANCAS_PERMITIDAS = {
  pendente: ['aprovado', 'recusado', 'cancelado', 'devolvido'],
  recusado: ['pendente', 'aprovado', 'cancelado', 'devolvido'],
  cancelado: ['aprovado', 'devolvido'],
  aprovado: ['devolvido'],
  devolvido: []
};

const emReais = (centavos) => (Number(centavos) / 100).toFixed(2);
const emCentavos = (reais) => Math.round(Number(reais) * 100);
const emAnalise = (pagamento) => pagamento?.situacao === 'pendente' && pagamento.detalhe === 'processing';
const devolvidoEmParte = (pagamento) => pagamento.situacao === 'aprovado' && pagamento.detalhe === 'partially_refunded';
const idadeMs = (pagamento) => Date.now() - new Date(pagamento.criado_em).getTime();
const semResultado = (pagamento) => Boolean(pagamento.codigo_externo) && (pagamento.situacao === 'pendente'
  || (pagamento.situacao === 'recusado' && idadeMs(pagamento) < VALIDADE_DO_RECUSADO_MS));
const esperandoCliente = (pagamento) => pagamento?.situacao === 'pendente' && pagamento.detalhe === 'action_required';

export const novoVencimento = () => new Date(Date.now() + PRAZO_PARA_PAGAR_MS);

const prazoTerminou = (pedido) => Boolean(pedido.vence_em) && new Date(pedido.vence_em) <= new Date();

export const venceu = (pedido) => pedido.status === 'novo'
  && Boolean(pedido.vence_em)
  && new Date(pedido.vence_em).getTime() + FOLGA_DO_VENCIMENTO_MS <= Date.now();

export function podePagar(config, pedido) {
  return Boolean(config.pagamento)
    && pedido.status === 'novo'
    && !prazoTerminou(pedido)
    && !pedido.dados_apagados_em
    && Boolean(pedido.cliente_email)
    && pedido.frete_centavos != null
    && Number(pedido.total_centavos) > 0;
}

function linkSeguro(texto) {
  try {
    const url = new URL(texto);
    const confiavel = url.protocol === 'https:' && /(^|\.)mercadopago\.com(\.br)?$/.test(url.hostname);
    return confiavel ? url.toString() : null;
  } catch {
    return null;
  }
}

async function chamar({ url, token }, caminho, { corpo, chave, limiteMs = TEMPO_LIMITE_MS } = {}) {
  const envia = Boolean(chave);
  let resposta;
  let dados;
  try {
    resposta = await fetch(`${url}${caminho}`, {
      method: envia ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(limiteMs),
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        ...(envia ? { 'content-type': 'application/json', 'x-idempotency-key': chave } : {})
      },
      body: corpo ? JSON.stringify(corpo) : undefined
    });
    if (resposta.ok) dados = await resposta.json();
  } catch (erro) {
    console.error(`Pagamento: a consulta falhou (${erro.name}).`);
    throw new PagamentoIndisponivel();
  }
  if (!resposta.ok) {
    console.error(`Pagamento: a consulta voltou com ${resposta.status}${resposta.status === 401 ? ' (chave recusada)' : ''}.`);
    throw new PagamentoIndisponivel(resposta.status);
  }
  return dados;
}

function duracaoDaCobranca(pedido, pagamento) {
  const fim = pedido.vence_em ? new Date(pedido.vence_em).getTime() : new Date(pagamento.criado_em).getTime() + PRAZO_PARA_PAGAR_MS;
  const minutos = Math.ceil((fim - new Date(pagamento.criado_em).getTime()) / 60_000);
  return `PT${Math.max(minutos, 1)}M`;
}

function montarCobranca(pedido, pagamento, siteUrl) {
  const itens = pedido.itens.map((i) => ({
    title: `${i.nome} (${i.cor}) - Tam. ${i.tamanho}`,
    unit_price: emReais(i.preco_centavos),
    quantity: i.qtd
  }));
  itens.push({ title: `Frete - ${pedido.frete_servico}`, unit_price: emReais(pedido.frete_centavos), quantity: 1 });
  const retorno = `${siteUrl}/acompanhar?pedido=${pedido.chave}`;
  const duracao = duracaoDaCobranca(pedido, pagamento);
  return {
    type: 'online',
    processing_mode: 'manual',
    total_amount: emReais(pagamento.valor_centavos),
    external_reference: pagamento.chave,
    expiration_time: duracao,
    payer: { email: pedido.cliente_email },
    items: itens.filter((i) => Number(i.unit_price) > 0),
    config: {
      default_payment_due_date: duracao,
      payment_method: { not_allowed_types: ['ticket'] },
      online: { success_url: retorno, failure_url: retorno, pending_url: retorno, auto_return: 'approved' }
    }
  };
}

const doAmbienteCerto = (acesso, codigoExterno) =>
  codigoExterno.startsWith('ORDTST') === (acesso.ambiente === 'teste');

async function marcarNaoEncontrada(pool, pagamento) {
  console.error(`Pagamento ${pagamento.id}: a cobrança não existe nesta conta do Mercado Pago.`);
  await emTransacao(pool, async (db) => {
    await repoPedidos.travar(db, pagamento.pedido_id);
    const atual = await repoPagamentos.travar(db, pagamento.id);
    if (!semResultado(atual)) return;
    await repoPagamentos.mudarSituacao(db, atual.id, { situacao: 'cancelado', detalhe: 'nao_encontrada' });
  });
}

async function sincronizar(pool, config, pagamento, { limiteMs } = {}) {
  let cobranca;
  try {
    cobranca = await chamar(config.pagamento, `/v1/orders/${encodeURIComponent(pagamento.codigo_externo)}`, { limiteMs });
  } catch (erro) {
    if (erro.status !== 404 || !semResultado(pagamento) || idadeMs(pagamento) < PRAZO_PARA_PAGAR_MS) throw erro;
    await marcarNaoEncontrada(pool, pagamento);
    return;
  }
  const situacao = Object.hasOwn(SITUACOES, cobranca.status) ? SITUACOES[cobranca.status] : null;
  if (!situacao) {
    console.error(`Pagamento ${pagamento.id}: situação desconhecida.`);
    return;
  }
  await emTransacao(pool, async (db) => {
    const pedido = await repoPedidos.travar(db, pagamento.pedido_id);
    const atual = await repoPagamentos.travar(db, pagamento.id);
    const confere = cobranca.id === atual.codigo_externo
      && [atual.chave, `${pedido.codigo}-${atual.id}`].includes(cobranca.external_reference)
      && cobranca.currency === 'BRL'
      && emCentavos(cobranca.total_amount) === atual.valor_centavos;
    if (!confere) {
      console.error(`Pagamento ${atual.id}: a cobrança não confere com o pedido.`);
      return;
    }
    const mudou = situacao !== atual.situacao;
    if (mudou && !MUDANCAS_PERMITIDAS[atual.situacao].includes(situacao)) return;
    const detalhe = situacao === 'aprovado' && cobranca.status_detail === 'partially_refunded' ? 'partially_refunded' : cobranca.status;
    if (!mudou && detalhe === atual.detalhe) return;
    const aprovou = mudou && situacao === 'aprovado';
    await repoPagamentos.mudarSituacao(db, atual.id, {
      situacao, detalhe, emDobro: aprovou && !['novo', 'cancelado'].includes(pedido.status)
    });
    if (aprovou && pedido.status === 'novo') {
      await repoPedidos.atualizar(db, pagamento.pedido_id, { status: 'pago' }, pedido.status);
    }
  });
}

const contaPara = (config, pagamento) =>
  pagamento.ambiente === 'producao' || pagamento.ambiente === config.pagamento?.ambiente;

export async function encerrarCobrancas(pool, config, pedidoId) {
  const abertas = (await repoPagamentos.listarDoPedido(pool, pedidoId)).filter((p) => semResultado(p) && contaPara(config, p));
  for (const { codigo_externo: codigoExterno, ambiente, situacao } of abertas) {
    if (ambiente !== config.pagamento?.ambiente) {
      if (situacao === 'recusado') continue;
      throw new PagamentoIndisponivel();
    }
    try {
      await chamar(config.pagamento, `/v1/orders/${encodeURIComponent(codigoExterno)}/cancel`, { chave: randomUUID() });
    } catch (erro) {
      if (![400, 404, 409].includes(erro.status)) throw erro;
    }
    await sincronizar(pool, config, await repoPagamentos.buscarPorCodigoExterno(pool, codigoExterno));
  }
}

export async function temPagamentoEmAberto(db, config, pedidoId) {
  const lista = await repoPagamentos.listarDoPedido(db, pedidoId);
  return lista.some((p) => contaPara(config, p) && (p.situacao === 'aprovado' || (p.situacao === 'pendente' && p.codigo_externo)));
}

export async function foiPago(db, pedido) {
  if (pedido.eventos.some((e) => e.status === 'pago')) return true;
  return (await repoPagamentos.listarDoPedido(db, pedido.id)).some((p) => ['aprovado', 'devolvido'].includes(p.situacao));
}

const conferidos = new Map();

function conferidoHaPouco(codigoExterno) {
  const agora = Date.now();
  if ((conferidos.get(codigoExterno) ?? 0) > agora) return true;
  conferidos.delete(codigoExterno);
  if (conferidos.size >= MAXIMO_CONFERIDOS) conferidos.delete(conferidos.keys().next().value);
  conferidos.set(codigoExterno, agora + INTERVALO_CONFERENCIA_MS);
  return false;
}

export async function conferirPagamentos(pool, config, pedidoId, { painel = false } = {}) {
  if (!config.pagamento) return;
  const lista = (await repoPagamentos.listarDoPedido(pool, pedidoId)).filter((p) => p.ambiente === config.pagamento.ambiente
    && (semResultado(p) || (painel && p.situacao === 'aprovado' && p.codigo_externo)));
  try {
    for (const pagamento of lista) {
      if (conferidoHaPouco(pagamento.codigo_externo)) continue;
      await sincronizar(pool, config, pagamento, painel ? { limiteMs: TEMPO_LIMITE_DO_PAINEL_MS } : {});
    }
  } catch (erro) {
    if (!(erro instanceof PagamentoIndisponivel)) throw erro;
  }
}

export async function conferirAbertos(pool, config) {
  if (!config.pagamento) return;
  for (const pagamento of await repoPagamentos.listarAbertos(pool, config.pagamento.ambiente)) {
    try {
      if (pagamento.pedido_status === 'novo') await sincronizar(pool, config, pagamento);
      else await encerrarCobrancas(pool, config, pagamento.pedido_id);
    } catch (erro) {
      if (!(erro instanceof PagamentoIndisponivel)) throw erro;
      if (erro.status !== 404) return;
    }
  }
}

const foraDoAr = () => new ErroHttp(503, 'Não deu para abrir o pagamento agora. Tente de novo em instantes ou combine com a gente pelo WhatsApp.');
const naoDaParaPagar = () => new ErroHttp(409, 'Este pedido não pode ser pago por aqui. Fale com a gente pelo WhatsApp.');

async function reservar(pool, config, pedidoId) {
  return emTransacao(pool, async (db) => {
    await repoPedidos.travar(db, pedidoId);
    const pedido = await repoPedidos.obter(db, pedidoId);
    if (['pago', 'em_preparacao', 'enviado', 'entregue'].includes(pedido.status)) throw new ErroHttp(409, 'Este pedido já foi pago.');
    if (pedido.status === 'novo' && prazoTerminou(pedido)) throw new ErroHttp(409, 'O prazo para pagar este pedido terminou. Faça um novo pedido.');
    if (!podePagar(config, pedido)) throw naoDaParaPagar();
    const { ambiente } = config.pagamento;
    const lista = (await repoPagamentos.listarDoPedido(db, pedidoId)).filter((p) => p.ambiente === ambiente);
    const ultimo = lista.at(-1);
    if (ultimo?.situacao === 'devolvido' || lista.some((p) => p.situacao === 'aprovado')) throw naoDaParaPagar();
    if (lista.some(emAnalise)) throw new ErroHttp(409, 'Seu pagamento está em análise. Aguarde o resultado antes de tentar de novo.');
    if (ultimo?.situacao === 'pendente') return { pedido, pagamento: ultimo };
    const pagamento = await repoPagamentos.criar(db, { pedidoId, valorCentavos: Number(pedido.total_centavos), ambiente });
    return { pedido, pagamento };
  });
}

async function criarCobranca(pool, acesso, corpo, pagamento) {
  for (let tentativa = 1; ; tentativa += 1) {
    try {
      return { cobranca: await chamar(acesso, '/v1/orders', { corpo, chave: pagamento.chave }) };
    } catch (erro) {
      const { status } = erro;
      if (status === 423) await esperar(ESPERA_DA_TRAVA_MS);
      else if ([400, 409, 422].includes(status)) await repoPagamentos.descartarSemCobranca(pool, pagamento.id);
      else throw erro;
      const atual = await repoPagamentos.buscarPorId(pool, pagamento.id);
      if (atual.link) return { link: atual.link };
      if (status !== 423 || tentativa >= TENTATIVAS_COM_TRAVA) throw erro;
    }
  }
}

async function guardarSeAindaVale(pool, pagamento, cobranca) {
  return emTransacao(pool, async (db) => {
    const pedido = await repoPedidos.travar(db, pagamento.pedido_id);
    await repoPagamentos.guardarCobranca(db, pagamento.id, cobranca);
    return pedido.status === 'novo';
  });
}

export async function abrirCobranca(pool, config, pedidoId) {
  if (!config.pagamento) throw naoDaParaPagar();
  const acesso = config.pagamento;
  try {
    for (const anterior of await repoPagamentos.listarDoPedido(pool, pedidoId)) {
      if (anterior.ambiente === acesso.ambiente && semResultado(anterior)) await sincronizar(pool, config, anterior);
    }

    const { pedido, pagamento } = await reservar(pool, config, pedidoId);
    if (pagamento.link) return { url: pagamento.link };

    const { cobranca, link: jaAberto } = await criarCobranca(pool, acesso, montarCobranca(pedido, pagamento, config.siteUrl), pagamento);
    if (jaAberto) return { url: jaAberto };
    const link = linkSeguro(cobranca.checkout_url);
    if (typeof cobranca.id !== 'string' || !link || !doAmbienteCerto(acesso, cobranca.id)) {
      console.error(`Pagamento ${pagamento.id}: resposta inesperada. Confira se a chave é do ambiente ${acesso.ambiente}.`);
      throw new PagamentoIndisponivel();
    }
    if (!await guardarSeAindaVale(pool, pagamento, { codigoExterno: cobranca.id, link })) {
      await encerrarCobrancas(pool, config, pedidoId);
      throw naoDaParaPagar();
    }
    return { url: link };
  } catch (erro) {
    if (erro instanceof PagamentoIndisponivel) throw foraDoAr();
    throw erro;
  }
}

function assinaturaConfere(segredo, { assinatura, requisicao, codigoExterno }) {
  const partes = Object.fromEntries(String(assinatura ?? '').split(',').map((parte) => {
    const corte = parte.indexOf('=');
    return [parte.slice(0, corte).trim(), parte.slice(corte + 1).trim()];
  }));
  if (!/^\d{1,20}$/.test(partes.ts ?? '') || !/^[0-9a-f]{64}$/.test(partes.v1 ?? '')) return false;
  const manifesto = [
    `id:${codigoExterno.toLowerCase()};`,
    requisicao ? `request-id:${requisicao};` : '',
    `ts:${partes.ts};`
  ].join('');
  const esperada = createHmac('sha256', segredo).update(manifesto).digest();
  return timingSafeEqual(esperada, Buffer.from(partes.v1, 'hex'));
}

export async function receberAviso(pool, config, aviso) {
  const segredo = config.pagamento?.segredo;
  if (!segredo) throw new ErroHttp(503, 'Avisos de pagamento desligados.');
  const codigoExterno = typeof aviso.codigoExterno === 'string' ? aviso.codigoExterno.slice(0, 100) : '';
  if (!codigoExterno || !assinaturaConfere(segredo, { ...aviso, codigoExterno })) throw new ErroHttp(401, 'Assinatura inválida.');
  if (aviso.tipo !== 'order') return;
  const pagamento = await repoPagamentos.buscarPorCodigoExterno(pool, codigoExterno);
  if (!pagamento) return;
  try {
    await sincronizar(pool, config, pagamento);
  } catch (erro) {
    if (erro instanceof PagamentoIndisponivel) throw new ErroHttp(503, 'Tente de novo em instantes.');
    throw erro;
  }
}

const ROTULOS = {
  pendente: 'Aguardando',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
  cancelado: 'Cancelado ou vencido',
  devolvido: 'Devolvido'
};

const ALERTAS = {
  canceladoPago: {
    pedido: 'Este pedido está cancelado, mas tem um pagamento aprovado. Confira se é preciso devolver o valor no Mercado Pago.',
    resumo: 'está cancelado, mas tem um pagamento aprovado'
  },
  emDobro: {
    pedido: 'O site recebeu um pagamento quando este pedido já estava marcado como pago. Confira no Mercado Pago se o cliente pagou duas vezes.',
    resumo: 'recebeu um pagamento pelo site quando já estava marcado como pago'
  },
  devolvido: {
    pedido: 'O pagamento deste pedido foi devolvido ou contestado no Mercado Pago. Confira antes de enviar as peças.',
    resumo: 'teve o pagamento devolvido ou contestado'
  },
  devolvidoEmParte: {
    pedido: 'Parte do valor deste pedido foi devolvida ao cliente no Mercado Pago. Confira antes de enviar as peças.',
    resumo: 'teve parte do valor devolvida ao cliente'
  },
  cobrancaAberta: {
    pedido: 'A cobrança deste pedido ainda está aberta no Mercado Pago, e o cliente pode conseguir pagar. A loja tenta encerrar sozinha a cada 5 minutos.',
    resumo: 'ainda tem uma cobrança aberta no Mercado Pago'
  },
  naoVenceu: {
    pedido: 'Este pedido passou do prazo para pagar, mas não deu para encerrar a cobrança no Mercado Pago. As peças continuam separadas.',
    resumo: 'passou do prazo para pagar, mas não deu para encerrar a cobrança'
  }
};

function alertaDoPagamento(config, pedido, lista) {
  const cancelado = pedido.status === 'cancelado';
  const aprovados = lista.filter((p) => p.situacao === 'aprovado');
  const devolvido = lista.some((p) => p.situacao === 'devolvido' && !p.em_dobro);
  if (cancelado && aprovados.length) return ALERTAS.canceladoPago;
  if (!cancelado && !devolvido && aprovados.some((p) => p.em_dobro)) return ALERTAS.emDobro;
  if (!cancelado && devolvido && !aprovados.length) return ALERTAS.devolvido;
  if (!cancelado && aprovados.some(devolvidoEmParte)) return ALERTAS.devolvidoEmParte;
  if (pedido.status !== 'novo' && lista.some((p) => p.situacao === 'pendente' && p.codigo_externo && contaPara(config, p))) {
    return ALERTAS.cobrancaAberta;
  }
  const atrasado = pedido.status === 'novo' && pedido.vence_em && new Date(pedido.vence_em).getTime() + ATRASO_PARA_AVISAR_MS <= Date.now();
  return atrasado && !lista.some(emAnalise) ? ALERTAS.naoVenceu : null;
}

export async function pendenciasDoPagamento(db, config) {
  const lista = [];
  if (config.pagamentoDeTesteBloqueado) {
    lista.push(['O pagamento pelo site está desligado: a chave do Mercado Pago no servidor é de teste. Troque pela chave real.', null]);
  }
  if (config.pagamento && !config.pagamento.segredo) {
    lista.push(['Os avisos automáticos do Mercado Pago estão desligados. Sem eles, a confirmação do pagamento pode demorar alguns minutos.', null]);
  }
  for (const pedido of await repoPedidos.listarComAlertaDePagamento(db)) {
    const alerta = alertaDoPagamento(config, pedido, pedido.pagamentos);
    if (alerta) lista.push([`O pedido #${formatarCodigo(pedido.codigo)} ${alerta.resumo}.`, `/admin/pedidos/${pedido.id}`]);
  }
  return lista;
}

const rotuloDoPagamento = (p) => {
  if (emAnalise(p)) return 'Em análise';
  if (devolvidoEmParte(p)) return 'Devolvido em parte';
  if (p.detalhe === 'nao_encontrada') return 'Não encontrado no Mercado Pago';
  return ROTULOS[p.situacao];
};

export async function pagamentosParaAdmin(db, config, pedido) {
  const lista = await repoPagamentos.listarDoPedido(db, pedido.id);
  return {
    pagamentos: lista.map((p) => ({
      id: p.id,
      situacaoRotulo: rotuloDoPagamento(p),
      valorTexto: formatarBRL(p.valor_centavos),
      codigo: p.codigo_externo,
      teste: p.ambiente === 'teste',
      quando: p.atualizado_em
    })).reverse(),
    avisoPagamento: alertaDoPagamento(config, pedido, lista)?.pedido ?? null
  };
}

export async function situacaoParaCliente(db, config, pedido) {
  if (pedido.status === 'novo' && prazoTerminou(pedido)) {
    return { podePagar: false, aviso: 'O prazo para pagar terminou. Estamos conferindo se algum pagamento chegou.' };
  }
  if (!podePagar(config, pedido)) return null;
  const lista = (await repoPagamentos.listarDoPedido(db, pedido.id)).filter((p) => p.ambiente === config.pagamento.ambiente);
  const ultimo = lista.at(-1);
  if (ultimo?.situacao === 'devolvido' || lista.some((p) => p.situacao === 'aprovado')) return null;
  if (lista.some(emAnalise)) {
    return { podePagar: false, aviso: 'O Mercado Pago está analisando seu pagamento. O resultado aparece aqui.' };
  }
  if (esperandoCliente(ultimo)) {
    return {
      podePagar: true,
      esperando: true,
      aviso: 'Se você gerou um Pix, pague no aplicativo do seu banco. Assim que ele cair, a confirmação aparece aqui sozinha.'
    };
  }
  return {
    podePagar: true,
    aviso: ultimo?.situacao === 'recusado' ? 'O pagamento não foi aprovado. Você pode tentar de novo com outro cartão ou outra forma de pagamento.' : null
  };
}
