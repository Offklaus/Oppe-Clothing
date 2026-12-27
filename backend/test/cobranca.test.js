import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { CLIENTE_TESTE, ORIGEM, SENHA_TESTE, clienteAdmin, consultarPedido, prepararBanco, subirServidor } from './ajuda.js';
import { montarConfig } from '../src/config.js';
import { criarUsuario } from '../src/servicos/autenticacao.js';

const TOKEN = 'chave-secreta-de-teste';
const SEGREDO = 'assinatura-secreta-de-teste';
let pool;
let srv;
let semSegredo;
let desligado;
let banco;
let cobrancas;
let porChave;
let recebidas;
let falha;
let mudarResposta;
let aoCriar;
let pagamentoLigado;
let sequencia = 0;

const postar = (base, caminho, corpo, cabecalhos = { origin: ORIGEM }) => fetch(base + caminho, {
  method: 'POST', headers: { 'content-type': 'application/json', ...cabecalhos }, body: JSON.stringify(corpo)
});
const pagar = (codigo, base = srv.base, origem = { origin: ORIGEM }) => postar(base, '/api/pagamentos', { codigo }, origem);
const ver = async (codigo) => (await consultarPedido(srv.base, codigo)).json();
const pagamentosDe = async (codigo) => (await pool.query(
  'SELECT g.* FROM pagamentos g JOIN pedidos p ON p.id = g.pedido_id WHERE p.codigo = $1 ORDER BY g.id', [codigo]
)).rows;
const statusDe = async (codigo) => (await pool.query('SELECT status FROM pedidos WHERE codigo = $1', [codigo])).rows[0].status;

async function novoPedido({ frete = 2255 } = {}) {
  const res = await postar(srv.base, '/api/pedidos', {
    chave: crypto.randomUUID(), itens: [{ id: 'drip', tamanho: 'M', qtd: 2 }], cliente: CLIENTE_TESTE
  });
  const codigo = (await res.json()).codigo.replace('-', '');
  if (frete != null) {
    await pool.query(
      `UPDATE pedidos SET frete_centavos = $2::int, frete_servico = 'Correios PAC', total_centavos = total_centavos + $2::int WHERE codigo = $1`,
      [codigo, frete]
    );
  }
  return codigo;
}

function assinar(id, { segredo = SEGREDO, requisicao = 'req-1', ts = String(Date.now()) } = {}) {
  const v1 = createHmac('sha256', segredo).update(`id:${id.toLowerCase()};request-id:${requisicao};ts:${ts};`).digest('hex');
  return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requisicao };
}
const avisar = (id, cabecalhos = assinar(id), { base = srv.base, tipo = 'order' } = {}) =>
  postar(base, `/api/pagamentos/aviso?data.id=${id}&type=${tipo}`, { type: tipo, data: { id } }, cabecalhos);

before(async () => {
  pool = await prepararBanco();
  await pool.query("UPDATE produtos SET preco_centavos = 8000 WHERE slug = 'drip'");
  banco = createServer((req, res) => {
    let texto = '';
    req.on('data', (parte) => { texto += parte; }).on('end', () => {
      const corpo = texto ? JSON.parse(texto) : null;
      recebidas.push({ metodo: req.method, caminho: req.url, cabecalhos: req.headers, corpo });
      const responder = (status, dados) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(dados));
      if (req.url.endsWith('/shipment/calculate')) {
        return responder(200, [{ id: 1, name: 'PAC', price: '23.72', custom_price: '23.72', custom_delivery_time: 8, company: { name: 'Correios' } }]);
      }
      if (falha) return responder(falha, { errors: [] });
      if (req.method === 'GET') {
        const achada = cobrancas.get(req.url.split('/').pop());
        return achada ? responder(200, achada) : responder(404, {});
      }
      if (req.url.endsWith('/cancel')) {
        const achada = cobrancas.get(req.url.split('/').at(-2));
        if (!achada) return responder(404, {});
        if (!['created', 'action_required'].includes(achada.status)) return responder(409, { errors: [] });
        achada.status = 'canceled';
        return responder(200, achada);
      }
      const chave = req.headers['x-idempotency-key'];
      if (!porChave.has(chave)) {
        const id = `ORDTST${String(++sequencia).padStart(6, '0')}`;
        const nova = {
          id, status: 'created', currency: 'BRL', external_reference: corpo.external_reference, total_amount: corpo.total_amount,
          checkout_url: `https://www.mercadopago.com.br/checkout/v1/redirect?order_id=${id}`
        };
        cobrancas.set(id, nova);
        porChave.set(chave, nova);
      }
      Promise.resolve(aoCriar?.(porChave.get(chave))).then((status) => (status
        ? responder(status, { errors: [] })
        : responder(201, { ...porChave.get(chave), ...mudarResposta })));
      return undefined;
    });
  });
  await new Promise((ok) => { banco.listen(0, '127.0.0.1', ok); });
  pagamentoLigado = { token: TOKEN, ambiente: 'teste', segredo: SEGREDO, url: `http://127.0.0.1:${banco.address().port}` };
  semSegredo = await subirServidor(pool, { config: { pagamento: { ...pagamentoLigado, segredo: '' } } });
  desligado = await subirServidor(pool);
});
after(async () => {
  await Promise.all([semSegredo.fechar(), desligado.fechar(), new Promise((ok) => { banco.close(ok); })]);
  await pool.end();
});
afterEach(() => srv.fechar());
beforeEach(async () => {
  srv = await subirServidor(pool, { config: { pagamento: pagamentoLigado } });
  cobrancas = new Map();
  porChave = new Map();
  recebidas = [];
  falha = 0;
  mudarResposta = {};
  aoCriar = null;
});

test('cobrança: a chave precisa vir inteira e a assinatura é opcional', () => {
  const base = { MERCADO_PAGO_ACCESS_TOKEN: 'abc' };
  assert.equal(montarConfig(base).pagamento.segredo, '');
  assert.equal(montarConfig({ ...base, MERCADO_PAGO_ASSINATURA: ' s ' }).pagamento.segredo, 's');
  assert.throws(() => montarConfig({ MERCADO_PAGO_ACCESS_TOKEN: 'abc def' }), /ACCESS_TOKEN/);
});

test('cobrança: no site publicado, a chave de teste não liga o pagamento', () => {
  const teste = { MERCADO_PAGO_ACCESS_TOKEN: 'abc', SITE_URL: 'https://oppe.exemplo', NODE_ENV: 'production' };
  const publicado = montarConfig(teste);
  assert.equal(publicado.pagamento, null);
  assert.equal(publicado.pagamentoDeTesteBloqueado, true);
  const real = montarConfig({ ...teste, MERCADO_PAGO_AMBIENTE: 'producao' });
  assert.equal(real.pagamento.ambiente, 'producao');
  assert.equal(real.pagamentoDeTesteBloqueado, false);
  assert.equal(montarConfig({ ...teste, NODE_ENV: 'development' }).pagamento.ambiente, 'teste');
});

test('cobrança: envia peças e frete, com o valor do banco, e devolve o link', async () => {
  const codigo = await novoPedido();
  const res = await pagar(codigo);
  assert.equal(res.status, 200);
  const { url, ...resto } = await res.json();
  assert.match(url, /^https:\/\/www\.mercadopago\.com\.br\//);
  assert.deepEqual(resto, {});
  const [{ corpo, cabecalhos }] = recebidas;
  const [salvo] = await pagamentosDe(codigo);
  assert.equal(cabecalhos.authorization, `Bearer ${TOKEN}`);
  assert.equal(cabecalhos['x-idempotency-key'], salvo.chave);
  assert.equal(corpo.total_amount, '182.55');
  assert.equal(corpo.items.reduce((s, i) => s + Math.round(Number(i.unit_price) * 100) * i.quantity, 0), 18255);
  assert.equal(corpo.external_reference, salvo.chave);
  const { rows: [{ chave }] } = await pool.query('SELECT chave FROM pedidos WHERE codigo = $1', [codigo]);
  assert.equal(corpo.config.online.success_url, `https://oppe.exemplo/acompanhar?pedido=${chave}`);
  assert.ok(!JSON.stringify(corpo).includes(codigo), 'o código não vai para o Mercado Pago antes do pagamento');
  assert.deepEqual(corpo.payer, { email: CLIENTE_TESTE.email });
  assert.equal(salvo.situacao, 'pendente');
  assert.equal(salvo.valor_centavos, 18255);
});

test('código: só chega ao cliente depois do pagamento aprovado', async () => {
  await pool.query(`UPDATE configuracoes_loja SET cep_origem = '37500000', pacote_peso_gramas = 300,
                    pacote_altura_cm = 4, pacote_largura_cm = 25, pacote_comprimento_cm = 30`);
  const comFrete = await subirServidor(pool, { config: {
    pagamento: pagamentoLigado,
    frete: { token: TOKEN, ambiente: 'teste', contato: 'loja@exemplo.com', url: pagamentoLigado.url }
  } });
  try {
    const chave = crypto.randomUUID();
    const corpo = { chave, itens: [{ id: 'drip', tamanho: 'M', qtd: 1 }], cliente: CLIENTE_TESTE, frete: { id: 1, centavos: 2372 } };
    const criado = await (await postar(comFrete.base, '/api/pedidos', corpo)).json();
    const { rows: [{ codigo }] } = await pool.query('SELECT codigo FROM pedidos WHERE chave = $1', [chave]);
    const formatado = `${codigo.slice(0, 4)}-${codigo.slice(4)}`;
    const semCodigo = (dados) => {
      const texto = JSON.stringify(dados);
      assert.ok(!texto.includes(codigo) && !texto.includes(formatado));
    };
    const consultar = async () => (await postar(comFrete.base, '/api/pedidos/consulta', { chave })).json();
    assert.equal(criado.pagaNoSite, true);
    assert.equal(criado.whatsappUrl, undefined);
    assert.equal(criado.acompanharUrl, `/acompanhar?pedido=${chave}`);
    semCodigo(criado);
    semCodigo(await (await postar(comFrete.base, '/api/pedidos', corpo)).json());
    semCodigo(await consultar());
    semCodigo(await (await postar(comFrete.base, '/api/pagamentos', { chave })).json());
    const [{ codigo_externo: id }] = await pagamentosDe(codigo);
    cobrancas.get(id).status = 'processed';
    assert.equal((await avisar(id, assinar(id), { base: comFrete.base })).status, 200);
    const pago = await consultar();
    assert.equal(pago.status, 'pago');
    assert.equal(pago.codigo, formatado);
  } finally {
    await comFrete.fechar();
  }
});

test('código: chave inválida ou desconhecida não abre pedido nenhum', async () => {
  assert.equal((await postar(srv.base, '/api/pedidos/consulta', { chave: 'abc' })).status, 400);
  assert.equal((await postar(srv.base, '/api/pedidos/consulta', { chave: crypto.randomUUID() })).status, 404);
  assert.equal((await postar(srv.base, '/api/pagamentos', { chave: crypto.randomUUID() })).status, 404);
});

test('cobrança: clicar várias vezes não cria cobranças repetidas', async () => {
  const codigo = await novoPedido();
  const juntas = await Promise.all([pagar(codigo), pagar(codigo), pagar(codigo)]);
  const links = await Promise.all(juntas.map(async (r) => (await r.json()).url));
  links.push((await (await pagar(codigo)).json()).url);
  assert.equal(new Set(links).size, 1);
  assert.equal(cobrancas.size, 1);
  assert.equal((await pagamentosDe(codigo)).length, 1);
});

test('cobrança: só o site da loja abre o pagamento, e só de pedido que pode ser pago', async () => {
  const semFrete = await novoPedido({ frete: null });
  const codigo = await novoPedido();
  assert.equal((await pagar(codigo, srv.base, {})).status, 403);
  assert.equal((await pagar(codigo, srv.base, { origin: 'https://outro.exemplo' })).status, 403);
  assert.equal((await pagar('ZZZZZZZZ')).status, 404);
  assert.equal((await pagar(semFrete)).status, 409);
  assert.equal((await pagar(codigo, desligado.base)).status, 409);
  await pool.query("UPDATE pedidos SET status = 'cancelado' WHERE codigo = $1", [codigo]);
  assert.equal((await pagar(codigo)).status, 409);
  assert.equal(recebidas.length, 0);
  assert.equal((await ver(semFrete)).pagamento, null);
});

test('cobrança: com o Mercado Pago fora do ar avisa o cliente e tenta de novo com a mesma chave', async () => {
  const codigo = await novoPedido();
  falha = 500;
  const res = await pagar(codigo);
  assert.equal(res.status, 503);
  assert.match((await res.json()).erro, /WhatsApp/);
  falha = 0;
  assert.equal((await pagar(codigo)).status, 200);
  assert.equal(recebidas[0].cabecalhos['x-idempotency-key'], recebidas[1].cabecalhos['x-idempotency-key']);
  assert.equal((await pagamentosDe(codigo)).length, 1);
});

test('cobrança: se os dados mudaram e a chave foi recusada, a tentativa seguinte usa outra', async () => {
  const codigo = await novoPedido();
  falha = 409;
  assert.equal((await pagar(codigo)).status, 503);
  falha = 0;
  assert.equal((await pagar(codigo)).status, 200);
  const lista = await pagamentosDe(codigo);
  assert.deepEqual(lista.map((p) => p.situacao), ['cancelado', 'pendente']);
  assert.notEqual(lista[0].chave, lista[1].chave);
});

test('cobrança: com outro clique em andamento, espera e devolve o mesmo link', async () => {
  const codigo = await novoPedido();
  let ocupado = 2;
  aoCriar = () => (ocupado-- > 0 ? 423 : 0);
  assert.equal((await pagar(codigo)).status, 200);
  assert.deepEqual((await pagamentosDe(codigo)).map((p) => p.situacao), ['pendente']);
  assert.equal(cobrancas.size, 1);
});

test('cobrança: chave recusada depois que outro clique já abriu a cobrança usa o link que existe', async () => {
  const codigo = await novoPedido();
  aoCriar = async (nova) => {
    await pool.query('UPDATE pagamentos SET codigo_externo = $2, link = $3 WHERE chave = $1', [nova.external_reference, nova.id, nova.checkout_url]);
    return 409;
  };
  const res = await pagar(codigo);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).url, [...cobrancas.values()][0].checkout_url);
  assert.deepEqual((await pagamentosDe(codigo)).map((p) => p.situacao), ['pendente']);
});

test('cobrança: aberta depois de outro clique ter descartado a tentativa, volta a valer', async () => {
  const codigo = await novoPedido();
  aoCriar = async (nova) => {
    await pool.query("UPDATE pagamentos SET situacao = 'cancelado', detalhe = 'nao_criada' WHERE chave = $1", [nova.external_reference]);
  };
  assert.equal((await pagar(codigo)).status, 200);
  const [salvo] = await pagamentosDe(codigo);
  assert.equal(salvo.situacao, 'pendente');
  assert.ok(salvo.codigo_externo);
});

test('cobrança: recusa link estranho e cobrança real quando o ambiente é de teste', async () => {
  const codigo = await novoPedido();
  mudarResposta = { checkout_url: 'https://mercadopago.com.br.golpe.exemplo/pagar' };
  assert.equal((await pagar(codigo)).status, 503);
  mudarResposta = { checkout_url: 'http://www.mercadopago.com.br/pagar' };
  assert.equal((await pagar(codigo)).status, 503);
  mudarResposta = { id: 'ORD01REAL' };
  assert.equal((await pagar(codigo)).status, 503);
  assert.equal((await pagamentosDe(codigo))[0].codigo_externo, null);
});

test('aviso: pagamento aprovado muda o pedido para pago uma vez só', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  cobrancas.get(id).status = 'processed';
  const respostas = await Promise.all([avisar(id), avisar(id), avisar(id)]);
  assert.deepEqual(respostas.map((r) => r.status), [200, 200, 200]);
  assert.equal(await statusDe(codigo), 'pago');
  assert.equal((await pagamentosDe(codigo))[0].situacao, 'aprovado');
  const { rows } = await pool.query(
    "SELECT 1 FROM pedido_eventos e JOIN pedidos p ON p.id = e.pedido_id WHERE p.codigo = $1 AND e.status = 'pago'", [codigo]
  );
  assert.equal(rows.length, 1);
  assert.equal((await pagar(codigo)).status, 409);
  const publico = await ver(codigo);
  assert.equal(publico.statusRotulo, 'Pagamento confirmado');
  assert.equal(publico.pagamento, null);
});

test('aviso: sem assinatura válida nada acontece', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  cobrancas.get(id).status = 'processed';
  recebidas = [];
  const outra = assinar(id, { segredo: 'errado' });
  const trocada = { ...assinar(id), 'x-request-id': 'outro' };
  for (const cabecalhos of [{}, outra, trocada, assinar('ORDTST999999'), { 'x-signature': 'ts=1,v1=zz' }, { 'x-signature': 'lixo' }]) {
    assert.equal((await avisar(id, cabecalhos)).status, 401);
  }
  assert.equal((await avisar(id, assinar(id), { base: semSegredo.base })).status, 503);
  assert.equal((await avisar(id, assinar(id), { base: desligado.base })).status, 503);
  assert.equal(recebidas.length, 0);
  assert.equal(await statusDe(codigo), 'novo');
});

test('aviso: aviso desconhecido é aceito sem efeito, e falha na consulta pede nova tentativa', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  assert.equal((await avisar('ORDTSTNAOEXISTE')).status, 200);
  assert.equal((await avisar(id, assinar(id), { tipo: 'payment' })).status, 200);
  falha = 500;
  assert.equal((await avisar(id)).status, 503);
  assert.equal(await statusDe(codigo), 'novo');
});

test('aviso: cobrança com valor, moeda ou pedido diferente não paga o pedido', async () => {
  for (const errado of [{ total_amount: '1.00' }, { currency: 'USD' }, { external_reference: 'OUTRO-1' }]) {
    const codigo = await novoPedido();
    await pagar(codigo);
    const [{ codigo_externo: id }] = await pagamentosDe(codigo);
    Object.assign(cobrancas.get(id), { status: 'processed' }, errado);
    assert.equal((await avisar(id)).status, 200);
    assert.equal(await statusDe(codigo), 'novo');
    assert.equal((await pagamentosDe(codigo))[0].situacao, 'pendente');
  }
});

test('retorno: consultar o pedido confere o pagamento mesmo sem aviso', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  cobrancas.get(id).status = 'processed';
  assert.equal((await ver(codigo)).status, 'pago');
});

test('retorno: consultar com o Mercado Pago fora do ar continua mostrando o pedido', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  falha = 500;
  const publico = await ver(codigo);
  assert.equal(publico.status, 'novo');
  assert.equal(publico.pagamento.podePagar, true);
});

test('recusado: o cliente é avisado e a nova tentativa cria outra cobrança', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  cobrancas.get(id).status = 'failed';
  await avisar(id);
  assert.match((await ver(codigo)).pagamento.aviso, /não foi aprovado/);
  assert.equal((await pagar(codigo)).status, 200);
  const lista = await pagamentosDe(codigo);
  assert.deepEqual(lista.map((p) => p.situacao), ['recusado', 'pendente']);
  assert.notEqual(lista[0].chave, lista[1].chave);
});

test('em análise: não deixa pagar de novo enquanto não sai o resultado', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  cobrancas.get(id).status = 'processing';
  assert.equal((await pagar(codigo)).status, 409);
  assert.deepEqual((await ver(codigo)).pagamento.podePagar, false);
  assert.equal(cobrancas.size, 1);
});

test('ordem trocada: um aviso atrasado não desfaz um pagamento aprovado', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id }] = await pagamentosDe(codigo);
  cobrancas.get(id).status = 'processed';
  await avisar(id);
  cobrancas.get(id).status = 'processing';
  await avisar(id);
  assert.equal((await pagamentosDe(codigo))[0].situacao, 'aprovado');
  cobrancas.get(id).status = 'refunded';
  await avisar(id);
  assert.equal((await pagamentosDe(codigo))[0].situacao, 'devolvido');
  assert.equal(await statusDe(codigo), 'pago');
});

test('painel: mostra os pagamentos e avisa se um pedido cancelado foi pago', async () => {
  const codigo = await novoPedido();
  await pagar(codigo);
  const [{ codigo_externo: id, pedido_id: pedidoId }] = await pagamentosDe(codigo);
  await pool.query("UPDATE pedidos SET status = 'cancelado' WHERE id = $1", [pedidoId]);
  cobrancas.get(id).status = 'processed';
  await avisar(id);
  assert.equal(await statusDe(codigo), 'cancelado');
  await criarUsuario(pool, { email: 'dona@oppe.com', nome: 'Dona', senha: SENHA_TESTE });
  const admin = clienteAdmin(srv.base);
  await admin.pedir('POST', '/login', { email: 'dona@oppe.com', senha: SENHA_TESTE });
  const { corpo } = await admin.pedir('GET', `/pedidos/${pedidoId}`);
  assert.equal(corpo.pagamentos[0].situacaoRotulo, 'Aprovado');
  assert.equal(corpo.pagamentos[0].valorTexto.replace(/\s/g, ' '), 'R$ 182,55');
  assert.equal(corpo.pagamentos[0].teste, true);
  assert.match(corpo.avisoPagamento, /cancelado/);
  assert.ok(!JSON.stringify(corpo).includes(TOKEN));
});
