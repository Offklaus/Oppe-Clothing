import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { CLIENTE_TESTE, ORIGEM, SENHA_TESTE, clienteAdmin, prepararBanco, subirServidor } from './ajuda.js';
import { config as configReal } from '../src/config.js';
import { criarUsuario } from '../src/servicos/autenticacao.js';
import { conferirCobrancas, vencerPedidos } from '../src/servicos/vencimento.js';

const UM_DIA_MS = 24 * 60 * 60_000;
let pool;
let srv;
let externo;
let config;
let cobrancas;
let recebidas;
let falha;
let aoCriar;
let produtoId;
let sequencia = 0;

const postar = (caminho, corpo) => fetch(srv.base + caminho, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGEM }, body: JSON.stringify(corpo)
});
const consultar = async (chave) => (await postar('/api/pedidos/consulta', { chave })).json();
const estoque = async () => (await pool.query("SELECT quantidade FROM estoque WHERE produto_id = $1 AND tamanho = 'M'", [produtoId])).rows[0].quantidade;
const pedidoDe = async (chave) => (await pool.query('SELECT * FROM pedidos WHERE chave = $1', [chave])).rows[0];
const cobrancaDe = async (chave) => {
  const { rows } = await pool.query(
    'SELECT g.* FROM pagamentos g JOIN pedidos p ON p.id = g.pedido_id WHERE p.chave = $1 ORDER BY g.id DESC LIMIT 1', [chave]
  );
  return rows[0];
};
const passarDoPrazo = (chave) => pool.query("UPDATE pedidos SET vence_em = now() - interval '2 minutes' WHERE chave = $1", [chave]);

async function entrarNoPainel() {
  await criarUsuario(pool, { email: 'dona@oppe.com', nome: 'Dona', senha: SENHA_TESTE });
  const admin = clienteAdmin(srv.base);
  await admin.pedir('POST', '/login', { email: 'dona@oppe.com', senha: SENHA_TESTE });
  return admin;
}
const pendencias = async (admin) => (await admin.pedir('GET', '/resumo')).corpo.pendencias.map((p) => p.texto).join('\n');
const envelhecer = (chave) => pool.query(
  "UPDATE pagamentos SET criado_em = now() - interval '1 day' WHERE pedido_id = (SELECT id FROM pedidos WHERE chave = $1)", [chave]
);

async function novoPedido({ pagar = true, frete = true } = {}) {
  const chave = crypto.randomUUID();
  const res = await postar('/api/pedidos', {
    chave, itens: [{ id: 'drip', tamanho: 'M', qtd: 2 }], cliente: CLIENTE_TESTE, ...(frete ? { frete: { id: 1, centavos: 2372 } } : {})
  });
  assert.equal(res.status, 201);
  if (pagar) assert.equal((await postar('/api/pagamentos', { chave })).status, 200);
  return { chave, criado: await res.json() };
}

before(async () => {
  pool = await prepararBanco();
  externo = createServer((req, res) => {
    let texto = '';
    req.on('data', (parte) => { texto += parte; }).on('end', () => {
      const corpo = texto ? JSON.parse(texto) : null;
      recebidas.push({ metodo: req.method, caminho: req.url, corpo });
      const responder = (status, dados) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(dados));
      if (req.url.endsWith('/shipment/calculate')) {
        return responder(200, [{ id: 1, name: 'PAC', price: '23.72', custom_price: '23.72', custom_delivery_time: 8, company: { name: 'Correios' } }]);
      }
      if (falha) return responder(falha, {});
      const partes = req.url.split('/');
      if (req.url.endsWith('/cancel')) {
        const achada = cobrancas.get(partes.at(-2));
        if (!achada) return responder(404, {});
        if (!['created', 'action_required'].includes(achada.status)) return responder(409, {});
        achada.status = 'canceled';
        return responder(200, achada);
      }
      if (req.method === 'GET') {
        const achada = cobrancas.get(partes.at(-1));
        return achada ? responder(200, achada) : responder(404, {});
      }
      const id = `ORDTST${++sequencia}`;
      const nova = {
        id, status: 'created', currency: 'BRL', external_reference: corpo.external_reference, total_amount: corpo.total_amount,
        checkout_url: `https://www.mercadopago.com.br/checkout/v1/redirect?order_id=${id}`
      };
      cobrancas.set(id, nova);
      Promise.resolve(aoCriar?.()).then(() => responder(201, nova));
      return undefined;
    });
  });
  await new Promise((ok) => { externo.listen(0, '127.0.0.1', ok); });
  const url = `http://127.0.0.1:${externo.address().port}`;
  config = {
    ...configReal,
    pagamento: { token: 'chave', ambiente: 'teste', segredo: '', url },
    frete: { token: 'chave', ambiente: 'teste', contato: 'loja@exemplo.com', url }
  };
});
after(async () => {
  await Promise.all([srv?.fechar(), new Promise((ok) => { externo.close(ok); })]);
  await pool.end();
});
beforeEach(async () => {
  await srv?.fechar();
  srv = await subirServidor(pool, { config: { pagamento: config.pagamento, frete: config.frete } });
  cobrancas = new Map();
  recebidas = [];
  falha = 0;
  aoCriar = null;
  await pool.query('TRUNCATE pedidos, estoque_movimentos, estoque, usuarios_admin CASCADE');
  await pool.query(`UPDATE configuracoes_loja SET cep_origem = '37500000', pacote_peso_gramas = 300,
                    pacote_altura_cm = 4, pacote_largura_cm = 25, pacote_comprimento_cm = 30`);
  ({ rows: [{ id: produtoId }] } = await pool.query(
    "UPDATE produtos SET preco_centavos = 8000, controla_estoque = true WHERE slug = 'drip' RETURNING id"
  ));
  await pool.query("INSERT INTO estoque (produto_id, tamanho, quantidade) VALUES ($1, 'M', 5)", [produtoId]);
});

test('vencimento: o pedido pago pelo site ganha 24 horas, e a cobrança termina junto e sem boleto', async () => {
  const { chave, criado } = await novoPedido();
  assert.ok(Math.abs(new Date(criado.venceEm) - Date.now() - UM_DIA_MS) < 60_000);
  assert.equal((await consultar(chave)).venceEm, criado.venceEm);
  const { corpo } = recebidas.find((r) => r.caminho === '/v1/orders');
  const minutos = Number(/^PT(\d+)M$/.exec(corpo.expiration_time)[1]);
  assert.ok(minutos >= 1439 && minutos <= 1440);
  assert.equal(corpo.config.default_payment_due_date, corpo.expiration_time);
  assert.deepEqual(corpo.config.payment_method, { not_allowed_types: ['ticket'] });
});

test('vencimento: sem pagamento, encerra a cobrança, cancela o pedido e devolve as peças uma vez só', async () => {
  const { chave } = await novoPedido();
  assert.equal(await estoque(), 3);
  assert.equal(await vencerPedidos(pool, config), 0, 'antes do prazo nada muda');
  await passarDoPrazo(chave);
  const rodadas = await Promise.all([vencerPedidos(pool, config), vencerPedidos(pool, config)]);
  assert.equal(rodadas[0] + rodadas[1], 1);
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.equal((await pedidoDe(chave)).status, 'cancelado');
  assert.equal(await estoque(), 5);
  const cobranca = await cobrancaDe(chave);
  assert.equal(cobranca.situacao, 'cancelado');
  assert.equal(cobrancas.get(cobranca.codigo_externo).status, 'canceled');
});

test('vencimento: quem confirmou e nunca clicou em pagar também vence', async () => {
  const { chave } = await novoPedido({ pagar: false });
  await passarDoPrazo(chave);
  assert.equal(await vencerPedidos(pool, config), 1);
  assert.equal(await estoque(), 5);
});

test('vencimento: pagamento feito no último minuto vira pago, não cancelado', async () => {
  const { chave } = await novoPedido();
  cobrancas.get((await cobrancaDe(chave)).codigo_externo).status = 'processed';
  await passarDoPrazo(chave);
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.equal((await pedidoDe(chave)).status, 'pago');
  assert.equal(await estoque(), 3);
});

test('vencimento: pagamento em análise ou Mercado Pago fora do ar seguram o cancelamento', async () => {
  const { chave } = await novoPedido();
  const { codigo_externo: id } = await cobrancaDe(chave);
  await passarDoPrazo(chave);
  cobrancas.get(id).status = 'processing';
  assert.equal(await vencerPedidos(pool, config), 0);
  falha = 500;
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.equal((await pedidoDe(chave)).status, 'novo');
  assert.equal(await estoque(), 3);
  const publico = await consultar(chave);
  assert.equal(publico.pagamento.podePagar, false);
  assert.match(publico.pagamento.aviso, /prazo/);
  assert.equal(publico.codigo, null);
  assert.equal((await postar('/api/pagamentos', { chave })).status, 503);
  falha = 0;
  cobrancas.get(id).status = 'failed';
  assert.equal(await vencerPedidos(pool, config), 1);
});

test('pix: gerado e ainda não pago mostra o aviso, usa a mesma cobrança e vira pago quando cai', async () => {
  const { chave } = await novoPedido();
  const { codigo_externo: id, link } = await cobrancaDe(chave);
  cobrancas.get(id).status = 'action_required';
  const esperando = await consultar(chave);
  assert.equal(esperando.status, 'novo');
  assert.equal(esperando.codigo, null);
  assert.equal(esperando.pagamento.podePagar, true);
  assert.equal(esperando.pagamento.esperando, true);
  assert.match(esperando.pagamento.aviso, /Pix/);
  assert.deepEqual(await (await postar('/api/pagamentos', { chave })).json(), { url: link });
  assert.equal(cobrancas.size, 1, 'não cria uma segunda cobrança');
  cobrancas.get(id).status = 'processed';
  await postar('/api/pagamentos', { chave });
  const pago = await consultar(chave);
  assert.equal(pago.status, 'pago');
  assert.ok(pago.codigo);
});

test('pix: gerado e não pago vence junto com o pedido e devolve a peça', async () => {
  const { chave } = await novoPedido();
  const { codigo_externo: id } = await cobrancaDe(chave);
  cobrancas.get(id).status = 'action_required';
  await passarDoPrazo(chave);
  assert.equal(await vencerPedidos(pool, config), 1);
  assert.equal(cobrancas.get(id).status, 'canceled');
  assert.equal(await estoque(), 5);
});

test('vencimento: pedido combinado pelo WhatsApp não vence sozinho', async () => {
  await srv.fechar();
  srv = await subirServidor(pool, { config: { pagamento: config.pagamento } });
  const { chave, criado } = await novoPedido({ pagar: false, frete: false });
  assert.equal(criado.pagaNoSite, false);
  assert.equal((await pedidoDe(chave)).vence_em, null);
  await pool.query("UPDATE pedidos SET criado_em = now() - interval '10 days' WHERE chave = $1", [chave]);
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.equal((await pedidoDe(chave)).status, 'novo');
});

test('vencimento: o cliente que volta depois do prazo vê o cancelamento, sem código e sem botão de pagar', async () => {
  const { chave } = await novoPedido();
  await passarDoPrazo(chave);
  const publico = await consultar(chave);
  assert.equal(publico.status, 'cancelado');
  assert.equal(publico.codigo, null);
  assert.equal(publico.pagamento, null);
  assert.match(publico.resumo, /pagamento não foi feito/);
  assert.equal(await estoque(), 5);
  assert.equal((await postar('/api/pagamentos', { chave })).status, 409);
});

test('painel: cancelar encerra a cobrança, e reativar dá um novo prazo', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  await criarUsuario(pool, { email: 'dona@oppe.com', nome: 'Dona', senha: SENHA_TESTE });
  const admin = clienteAdmin(srv.base);
  await admin.pedir('POST', '/login', { email: 'dona@oppe.com', senha: SENHA_TESTE });
  assert.ok((await admin.pedir('GET', `/pedidos/${id}`)).corpo.vencimento);
  assert.equal((await admin.pedir('PUT', `/pedidos/${id}`, { status: 'cancelado' })).status, 200);
  assert.equal(cobrancas.get((await cobrancaDe(chave)).codigo_externo).status, 'canceled');
  assert.equal(await estoque(), 5);
  await passarDoPrazo(chave);
  assert.equal((await admin.pedir('PUT', `/pedidos/${id}`, { status: 'novo' })).status, 200);
  assert.ok((await pedidoDe(chave)).vence_em > new Date());
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.equal((await postar('/api/pagamentos', { chave })).status, 200);
  await admin.pedir('PUT', `/pedidos/${id}`, { status: 'pago' });
  assert.equal((await admin.pedir('GET', `/pedidos/${id}`)).corpo.vencimento, null);
});

test('recusada: se a mesma cobrança for paga depois, o pedido vira pago e não vence', async () => {
  const { chave } = await novoPedido();
  const { codigo_externo: id } = await cobrancaDe(chave);
  cobrancas.get(id).status = 'failed';
  await consultar(chave);
  assert.equal((await cobrancaDe(chave)).situacao, 'recusado');
  cobrancas.get(id).status = 'processed';
  await passarDoPrazo(chave);
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.equal((await pedidoDe(chave)).status, 'pago');
  assert.equal(await estoque(), 3);
});

test('recusada: se foi paga depois, "Pagar agora" não abre uma segunda cobrança', async () => {
  const { chave } = await novoPedido();
  const { codigo_externo: id } = await cobrancaDe(chave);
  cobrancas.get(id).status = 'failed';
  await consultar(chave);
  cobrancas.get(id).status = 'processed';
  assert.equal((await postar('/api/pagamentos', { chave })).status, 409);
  assert.equal(cobrancas.size, 1);
  assert.equal((await pedidoDe(chave)).status, 'pago');
});

test('rotina: descobre sozinha um pagamento sem o cliente voltar ao site', async () => {
  const { chave } = await novoPedido();
  cobrancas.get((await cobrancaDe(chave)).codigo_externo).status = 'processed';
  await conferirCobrancas(pool, config);
  assert.equal((await pedidoDe(chave)).status, 'pago');
});

test('painel: marcar como pago à mão encerra a cobrança do site', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  assert.equal((await admin.pedir('PUT', `/pedidos/${id}`, { status: 'pago' })).corpo.avisoPagamento, null);
  assert.equal(cobrancas.get((await cobrancaDe(chave)).codigo_externo).status, 'canceled');
});

test('painel: avisa quando o site recebe um pagamento de um pedido já marcado como pago', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  cobrancas.get((await cobrancaDe(chave)).codigo_externo).status = 'processed';
  const { corpo } = await admin.pedir('PUT', `/pedidos/${id}`, { status: 'pago' });
  assert.match(corpo.avisoPagamento, /duas vezes/);
});

test('painel: pagamento normal pelo site não gera aviso de pagamento em dobro', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  cobrancas.get((await cobrancaDe(chave)).codigo_externo).status = 'processed';
  await conferirCobrancas(pool, config);
  assert.equal((await admin.pedir('GET', `/pedidos/${id}`)).corpo.avisoPagamento, null);
});

test('painel: cancelar com o Mercado Pago fora do ar avisa, e a rotina encerra a cobrança depois', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const { codigo_externo: codigo } = await cobrancaDe(chave);
  const admin = await entrarNoPainel();
  falha = 500;
  const { status, corpo } = await admin.pedir('PUT', `/pedidos/${id}`, { status: 'cancelado' });
  assert.equal(status, 200);
  assert.match(corpo.avisoPagamento, /ainda está aberta/);
  assert.match(await pendencias(admin), /cobrança aberta/);
  falha = 0;
  await conferirCobrancas(pool, config);
  assert.equal(cobrancas.get(codigo).status, 'canceled');
  assert.equal((await admin.pedir('GET', `/pedidos/${id}`)).corpo.avisoPagamento, null);
  assert.doesNotMatch(await pendencias(admin), /cobrança aberta/);
});

test('cobrança: se a loja cancela enquanto o pagamento abre, o cliente não recebe o link', async () => {
  const { chave } = await novoPedido({ pagar: false });
  aoCriar = () => pool.query("UPDATE pedidos SET status = 'cancelado' WHERE chave = $1", [chave]);
  assert.equal((await postar('/api/pagamentos', { chave })).status, 409);
  assert.deepEqual([...cobrancas.values()].map((c) => c.status), ['canceled']);
});

test('painel: abrir o pedido confere o pagamento na hora', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  cobrancas.get((await cobrancaDe(chave)).codigo_externo).status = 'processed';
  assert.equal((await admin.pedir('GET', `/pedidos/${id}`)).corpo.status, 'pago');
});

test('painel: dinheiro devolvido avisa no pedido e na página inicial', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  const cobranca = cobrancas.get((await cobrancaDe(chave)).codigo_externo);
  cobranca.status = 'processed';
  await conferirCobrancas(pool, config);
  assert.doesNotMatch(await pendencias(admin), /devolvido/);
  cobranca.status = 'charged_back';
  const { corpo } = await admin.pedir('GET', `/pedidos/${id}`);
  assert.equal(corpo.status, 'pago');
  assert.match(corpo.avisoPagamento, /devolvido ou contestado/);
  assert.match(await pendencias(admin), /devolvido ou contestado/);
});

test('painel: devolução de parte do valor também avisa', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  const cobranca = cobrancas.get((await cobrancaDe(chave)).codigo_externo);
  Object.assign(cobranca, { status: 'processed', status_detail: 'accredited' });
  await conferirCobrancas(pool, config);
  cobranca.status_detail = 'partially_refunded';
  const { corpo } = await admin.pedir('GET', `/pedidos/${id}`);
  assert.match(corpo.avisoPagamento, /[Pp]arte do valor/);
  assert.equal(corpo.pagamentos[0].situacaoRotulo, 'Devolvido em parte');
});

test('vencimento: cobrança que não existe mais na conta não segura o estoque para sempre', async () => {
  const { chave } = await novoPedido();
  cobrancas.clear();
  await passarDoPrazo(chave);
  assert.equal(await vencerPedidos(pool, config), 0, 'cobrança recém-criada espera');
  await envelhecer(chave);
  assert.equal(await vencerPedidos(pool, config), 1);
  assert.equal((await cobrancaDe(chave)).situacao, 'cancelado');
  assert.equal(await estoque(), 5);
});

test('vencimento: pedido que não consegue vencer aparece na página inicial do painel', async () => {
  const { chave } = await novoPedido();
  const admin = await entrarNoPainel();
  falha = 401;
  await pool.query("UPDATE pedidos SET vence_em = now() - interval '1 hour' WHERE chave = $1", [chave]);
  assert.equal(await vencerPedidos(pool, config), 0);
  assert.match(await pendencias(admin), /passou do prazo/);
});

test('painel: salvar com a tela antiga não desfaz o pagamento', async () => {
  const { chave } = await novoPedido();
  const { id } = await pedidoDe(chave);
  const admin = await entrarNoPainel();
  cobrancas.get((await cobrancaDe(chave)).codigo_externo).status = 'processed';
  await conferirCobrancas(pool, config);
  const recusado = await admin.pedir('PUT', `/pedidos/${id}`, { status: 'cancelado', statusAnterior: 'novo' });
  assert.equal(recusado.status, 409);
  assert.match(recusado.corpo.erro, /Pagamento confirmado/);
  assert.equal((await pedidoDe(chave)).status, 'pago');
  assert.equal((await admin.pedir('PUT', `/pedidos/${id}`, { status: 'em_preparacao', statusAnterior: 'pago' })).status, 200);
  assert.equal((await admin.pedir('PUT', `/pedidos/${id}`, { statusAnterior: 'em_preparacao' })).status, 400);
});

test('painel: avisa quando os avisos automáticos do Mercado Pago estão desligados', async () => {
  const admin = await entrarNoPainel();
  assert.match(await pendencias(admin), /avisos automáticos/);
  await srv.fechar();
  srv = await subirServidor(pool, { config: { pagamento: { ...config.pagamento, segredo: 'segredo' } } });
  const outro = clienteAdmin(srv.base);
  await outro.pedir('POST', '/login', { email: 'dona@oppe.com', senha: SENHA_TESTE });
  assert.doesNotMatch(await pendencias(outro), /avisos automáticos/);
});
