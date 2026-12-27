import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CLIENTE_TESTE, SENHA_TESTE, clienteAdmin, fazerPedido, prepararBanco, subirServidor } from './ajuda.js';
import { criarUsuario } from '../src/servicos/autenticacao.js';
import { apagarDadosAntigos } from '../src/servicos/limpeza.js';

let pool;
let srv;
let admin;

const definirPrazo = (meses) => pool.query('UPDATE configuracoes_loja SET apagar_dados_meses = $1', [meses]);
const linha = async (id) => (await pool.query('SELECT * FROM pedidos WHERE id = $1', [id])).rows[0];
const apagado = async (id) => Boolean((await linha(id)).dados_apagados_em);

async function pedidoEncerrado(status, mesesAtras) {
  const chave = crypto.randomUUID();
  assert.equal((await fazerPedido(srv.base, [{ id: 'drip', tamanho: 'M', qtd: 1 }], { chave })).status, 201);
  const { rows: [{ id }] } = await pool.query('UPDATE pedidos SET status = $2 WHERE chave = $1 RETURNING id', [chave, status]);
  await pool.query("UPDATE pedido_eventos SET criado_em = now() - interval '10 years' WHERE pedido_id = $1", [id]);
  await pool.query(
    'INSERT INTO pedido_eventos (pedido_id, status, criado_em) VALUES ($1, $2, now() - make_interval(months => $3::int))', [id, status, mesesAtras]
  );
  return id;
}

before(async () => {
  pool = await prepararBanco();
  srv = await subirServidor(pool);
  await criarUsuario(pool, { email: 'dona@oppe.com', nome: 'Dona', senha: SENHA_TESTE });
  admin = clienteAdmin(srv.base);
  await admin.pedir('POST', '/login', { email: 'dona@oppe.com', senha: SENHA_TESTE });
});
after(async () => {
  await srv.fechar();
  await pool.end();
});
beforeEach(async () => {
  await pool.query('TRUNCATE pedidos CASCADE');
  await definirPrazo(null);
});

test('limpeza: vem desligada e não apaga nada', async () => {
  const id = await pedidoEncerrado('entregue', 100);
  assert.equal(await apagarDadosAntigos(pool), 0);
  assert.equal(await apagado(id), false);
});

test('limpeza: apaga só os pedidos encerrados há mais tempo que o prazo', async () => {
  const antigos = [await pedidoEncerrado('entregue', 7), await pedidoEncerrado('cancelado', 7)];
  const ficam = [await pedidoEncerrado('entregue', 5), await pedidoEncerrado('enviado', 7), await pedidoEncerrado('pago', 7), await pedidoEncerrado('novo', 7)];
  await definirPrazo(6);
  const rodadas = await Promise.all([apagarDadosAntigos(pool), apagarDadosAntigos(pool)]);
  assert.equal(rodadas[0] + rodadas[1], 2);
  for (const id of antigos) {
    const guardado = JSON.stringify(await linha(id));
    for (const dado of [CLIENTE_TESTE.nome, CLIENTE_TESTE.email, '5535999990000', CLIENTE_TESTE.logradouro]) {
      assert.ok(!guardado.includes(dado), `${dado} continua no banco`);
    }
  }
  for (const id of ficam) assert.equal(await apagado(id), false);
  assert.equal(await apagarDadosAntigos(pool), 0);
});

test('limpeza: pedido cancelado com pagamento sem devolução continua com o contato', async () => {
  const id = await pedidoEncerrado('cancelado', 12);
  await pool.query("INSERT INTO pagamentos (pedido_id, ambiente, valor_centavos, situacao, chave) VALUES ($1, 'teste', 1000, 'aprovado', $2)", [id, crypto.randomUUID()]);
  await definirPrazo(6);
  assert.equal(await apagarDadosAntigos(pool), 0);
  await pool.query("UPDATE pagamentos SET situacao = 'devolvido' WHERE pedido_id = $1", [id]);
  assert.equal(await apagarDadosAntigos(pool), 1);
});

test('limpeza: cobrança que nunca foi criada não impede de apagar, mas uma cobrança real sem resposta impede', async () => {
  const id = await pedidoEncerrado('cancelado', 12);
  await pool.query("INSERT INTO pagamentos (pedido_id, ambiente, valor_centavos) VALUES ($1, 'producao', 1000)", [id]);
  const real = await pedidoEncerrado('cancelado', 12);
  await pool.query("INSERT INTO pagamentos (pedido_id, ambiente, valor_centavos, codigo_externo) VALUES ($1, 'producao', 1000, 'ORD01')", [real]);
  await definirPrazo(6);
  assert.equal(await apagarDadosAntigos(pool), 1);
  assert.equal(await apagado(id), true);
  assert.equal(await apagado(real), false);
});

test('limpeza: a loja escolhe o prazo no painel, vê quantos pedidos atinge e a atividade registra', async () => {
  await pedidoEncerrado('entregue', 7);
  const { opcoes, ...atual } = (await admin.pedir('GET', '/loja')).corpo;
  assert.equal(atual.apagarDadosMeses, '');
  assert.deepEqual(opcoes.apagarDados.map((o) => [o.valor, o.atingidos]), [['', 0], ['3', 1], ['6', 1], ['12', 0], ['24', 0], ['60', 0]]);
  const prazoNoSite = async () => (await (await fetch(`${srv.base}/api/loja`)).json()).prazoDosDados;
  assert.equal(await prazoNoSite(), null);
  assert.equal((await admin.pedir('PUT', '/loja', { ...atual, apagarDadosMeses: '1' })).status, 400);
  const salvo = await admin.pedir('PUT', '/loja', { ...atual, apagarDadosMeses: '6' });
  assert.equal(salvo.status, 200);
  assert.equal(salvo.corpo.apagarDadosMeses, '6');
  assert.equal(await prazoNoSite(), '6 meses');
  assert.equal(await apagarDadosAntigos(pool), 1);
  const [ultima] = (await admin.pedir('GET', '/auditoria')).corpo;
  assert.equal(ultima.usuario, 'Sistema');
  assert.match(ultima.descricao, /^apagou sozinho os dados do cliente do pedido #.+ \(prazo de 6 meses\)$/);
  assert.equal((await admin.pedir('PUT', '/loja', { ...atual, apagarDadosMeses: '' })).status, 200);
  assert.equal(await prazoNoSite(), null);
});
