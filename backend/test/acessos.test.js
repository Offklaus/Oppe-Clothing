import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CLIENTE_TESTE, SENHA_TESTE, clienteAdmin, fazerPedido, prepararBanco, subirServidor } from './ajuda.js';
import { criarUsuario } from '../src/servicos/autenticacao.js';

let pool;
let srv;
let dona;
let ajudante;
let id;

async function entrar(email, nome) {
  await criarUsuario(pool, { email, nome, senha: SENHA_TESTE });
  const admin = clienteAdmin(srv.base);
  assert.equal((await admin.pedir('POST', '/login', { email, senha: SENHA_TESTE })).status, 200);
  return admin;
}
const abrir = (admin) => admin.pedir('GET', `/pedidos/${id}`);
const atividade = async (tipo) => (await dona.pedir('GET', `/auditoria${tipo ? `?tipo=${tipo}` : ''}`)).corpo;

before(async () => {
  pool = await prepararBanco();
  srv = await subirServidor(pool);
  dona = await entrar('dona@oppe.com', 'Dona');
  ajudante = await entrar('ajudante@oppe.com', 'Ajudante');
});
after(async () => {
  await srv.fechar();
  await pool.end();
});
beforeEach(async () => {
  await pool.query('TRUNCATE pedidos CASCADE');
  await pool.query("DELETE FROM auditoria WHERE entidade = 'pedido'");
  const chave = crypto.randomUUID();
  await fazerPedido(srv.base, [{ id: 'drip', tamanho: 'M', qtd: 1 }], { chave });
  ({ rows: [{ id }] } = await pool.query('SELECT id FROM pedidos WHERE chave = $1', [chave]));
});

test('acessos: abrir o pedido registra quem abriu, sem guardar dados do cliente', async () => {
  const { corpo } = await abrir(dona);
  assert.deepEqual(corpo.acessos.map((a) => a.usuario), ['Dona']);
  assert.deepEqual((await abrir(ajudante)).corpo.acessos.map((a) => a.usuario), ['Ajudante', 'Dona']);
  const [ultima] = await atividade();
  assert.equal(ultima.usuario, 'Ajudante');
  assert.equal(ultima.descricao, `abriu o pedido #${corpo.codigo} e viu os dados do cliente`);
  assert.ok(ultima.ip);
  const { rows } = await pool.query('SELECT to_jsonb(a)::text AS texto FROM auditoria a');
  for (const dado of [CLIENTE_TESTE.nome, CLIENTE_TESTE.email, CLIENTE_TESTE.logradouro]) {
    assert.ok(rows.every((r) => !r.texto.includes(dado)));
  }
});

test('acessos: reabrir em menos de 30 minutos conta uma vez, mesmo com pedidos ao mesmo tempo', async () => {
  await Promise.all([abrir(dona), abrir(dona), abrir(dona)]);
  assert.equal((await abrir(dona)).corpo.acessos.length, 1);
  await pool.query("UPDATE auditoria SET criado_em = now() - interval '31 minutes' WHERE acao = 'pedido_visto'");
  assert.equal((await abrir(dona)).corpo.acessos.length, 2);
});

test('acessos: a lista de pedidos, o pedido inexistente e quem está sem login não registram', async () => {
  await dona.pedir('GET', '/pedidos');
  assert.equal((await dona.pedir('GET', '/pedidos/999999')).status, 404);
  assert.equal((await abrir(clienteAdmin(srv.base))).status, 401);
  assert.equal((await atividade('acessos')).length, 0);
});

test('acessos: pedido com os dados apagados não gera registro novo, e os antigos continuam', async () => {
  await abrir(dona);
  await dona.pedir('PUT', `/pedidos/${id}`, { status: 'cancelado' });
  assert.equal((await dona.pedir('POST', `/pedidos/${id}/apagar-dados`)).status, 200);
  assert.deepEqual((await abrir(ajudante)).corpo.acessos.map((a) => a.usuario), ['Dona']);
});

test('acessos: se o registro falhar, o painel não mostra os dados', async () => {
  await pool.query("ALTER TABLE auditoria ADD CONSTRAINT teste_falha CHECK (acao <> 'pedido_visto') NOT VALID");
  try {
    const r = await abrir(dona);
    assert.ok(r.status >= 400);
    assert.ok(!JSON.stringify(r.corpo).includes(CLIENTE_TESTE.email));
  } finally {
    await pool.query('ALTER TABLE auditoria DROP CONSTRAINT teste_falha');
  }
});

test('acessos: a Atividade separa quem abriu dados do resto', async () => {
  await abrir(dona);
  await dona.pedir('PUT', `/pedidos/${id}`, { status: 'cancelado' });
  const acessos = await atividade('acessos');
  const mudancas = await atividade('mudancas');
  assert.equal(acessos.length, 1);
  assert.ok(mudancas.some((a) => a.descricao.startsWith('atualizou o pedido')));
  assert.ok(mudancas.every((a) => !a.descricao.startsWith('abriu o pedido')));
  assert.equal((await dona.pedir('GET', '/auditoria?tipo=outro')).status, 400);
});
