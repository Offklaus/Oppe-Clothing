import { formatarBRL, plural } from './formatos.js';

const TEMPO_LIMITE_MS = 8_000;
const VALIDADE_MS = 10 * 60_000;
const MAXIMO_GUARDADO = 500;
const MAXIMO_OPCOES = 6;

export class FreteIndisponivel extends Error {}

const cotacoes = new Map();

export const medidasPreenchidas = (loja) => Boolean(
  loja.cep_origem && loja.pacote_peso_gramas && loja.pacote_altura_cm && loja.pacote_largura_cm && loja.pacote_comprimento_cm
);

export const freteLigado = (config, loja) => Boolean(config.frete) && medidasPreenchidas(loja);

export function vencimentoDaChave(token) {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(exp) ? new Date(exp * 1000) : null;
  } catch {
    return null;
  }
}

function montarConsulta(loja, itens, cep) {
  return {
    from: { postal_code: loja.cep_origem },
    to: { postal_code: cep },
    products: itens.map(({ id, qtd, precoCentavos }) => ({
      id,
      width: loja.pacote_largura_cm,
      height: loja.pacote_altura_cm,
      length: loja.pacote_comprimento_cm,
      weight: loja.pacote_peso_gramas / 1000,
      insurance_value: (precoCentavos ?? 0) / 100,
      quantity: qtd
    })),
    options: { receipt: false, own_hand: false }
  };
}

const numero = (valor) => (valor == null || valor === '' ? NaN : Number(valor));
const texto = (valor) => (typeof valor === 'string' ? valor.trim().slice(0, 50) : '');

function lerOpcao(servico) {
  if (!servico || servico.error) return null;
  const id = numero(servico.id);
  const preco = numero(servico.custom_price ?? servico.price);
  const prazo = numero(servico.custom_delivery_time ?? servico.delivery_time);
  if (!Number.isInteger(id) || !Number.isFinite(preco) || preco < 0 || preco > 100_000) return null;
  const nome = [texto(servico.company?.name), texto(servico.name)].filter(Boolean).join(' ');
  if (!nome) return null;
  return { id, nome, centavos: Math.round(preco * 100), prazoDias: Number.isInteger(prazo) && prazo >= 0 ? prazo : null };
}

async function consultar({ url, token, contato }, consulta) {
  let resposta;
  let corpo;
  try {
    resposta = await fetch(`${url}/api/v2/me/shipment/calculate`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'user-agent': `Oppe Clothing (${contato})`
      },
      body: JSON.stringify(consulta)
    });
    if (resposta.ok) corpo = await resposta.json();
  } catch (erro) {
    console.error(`Frete: a consulta falhou (${erro.name}).`);
    throw new FreteIndisponivel();
  }
  if (!resposta.ok) {
    console.error(`Frete: a consulta voltou com ${resposta.status}${resposta.status === 401 ? ' (chave recusada ou vencida)' : ''}.`);
    throw new FreteIndisponivel();
  }
  const lista = Array.isArray(corpo) ? corpo : [corpo];
  return lista.map(lerOpcao).filter(Boolean).sort((a, b) => a.centavos - b.centavos).slice(0, MAXIMO_OPCOES);
}

export async function cotar(acesso, loja, itens, cep) {
  const consulta = montarConsulta(loja, itens, cep);
  const chave = JSON.stringify([acesso.url, consulta]);
  const agora = Date.now();
  const guardada = cotacoes.get(chave);
  if (guardada && guardada.ate > agora) return guardada.opcoes;

  const opcoes = consultar(acesso, consulta);
  cotacoes.delete(chave);
  if (cotacoes.size >= MAXIMO_GUARDADO) cotacoes.delete(cotacoes.keys().next().value);
  cotacoes.set(chave, { opcoes, ate: agora + VALIDADE_MS });
  try {
    return await opcoes;
  } catch (erro) {
    if (cotacoes.get(chave)?.opcoes === opcoes) cotacoes.delete(chave);
    throw erro;
  }
}

export const prazoTexto = (dias) => (dias == null ? '' : `até ${plural(dias, 'dia útil', 'dias úteis')} após a postagem`);

export function freteTexto({ centavos, nome, prazoDias }) {
  const detalhe = [nome, prazoTexto(prazoDias)].filter(Boolean).join(', ');
  return `${detalhe}: ${formatarBRL(centavos)}`;
}
