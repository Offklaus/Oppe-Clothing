import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { CLIENTE_TESTE, ORIGEM, SENHA_TESTE, clienteAdmin, consultarPedido, prepararBanco, subirServidor } from './ajuda.js';
import { montarConfig } from '../src/config.js';
import { criarUsuario } from '../src/servicos/autenticacao.js';

const TOKEN = 'token-secreto-de-teste';
const ITENS = [{ id: 'drip', tamanho: 'M', qtd: 2 }];
const RESPOSTA = [
  { id: 2, name: 'SEDEX', price: '41.90', custom_price: '39.90', delivery_time: 3, custom_delivery_time: 4, company: { name: 'Correios' } },
  { id: 1, name: 'PAC', price: '23.72', custom_price: '23.72', custom_delivery_time: 8, company: { name: 'Correios' } },
  { id: 3, name: '.Package', error: 'Serviço indisponível para o trecho.', company: { name: 'Jadlog' } },
  { id: 4, name: 'Sem preço', price: null, company: { name: 'Jadlog' } }
];

let pool;
let srv;
let desligado;
let cotador;
let recebidas = [];
let responder;
let cepSeguinte = 10000000;

const novoCep = () => String(++cepSeguinte);
const postar = (base, caminho, corpo, origem = ORIGEM) => fetch(base + caminho, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(origem ? { origin: origem } : {}) }, body: JSON.stringify(corpo)
});
const pedir = (cep, frete, base = srv.base) => postar(base, '/api/pedidos', {
  chave: crypto.randomUUID(), itens: ITENS, cliente: { ...CLIENTE_TESTE, cep }, ...(frete === undefined ? {} : { frete })
});
const contar = async () => (await pool.query('SELECT count(*)::int AS n FROM pedidos')).rows[0].n;

before(async () => {
  pool = await prepararBanco();
  await pool.query("UPDATE produtos SET preco_centavos = 12990 WHERE slug = 'drip'");
  cotador = createServer((req, res) => {
    let texto = '';
    req.on('data', (parte) => { texto += parte; }).on('end', () => {
      recebidas.push({ caminho: req.url, cabecalhos: req.headers, corpo: JSON.parse(texto) });
      const { status, corpo } = responder();
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo));
    });
  });
  await new Promise((ok) => { cotador.listen(0, '127.0.0.1', ok); });
  const frete = { token: TOKEN, ambiente: 'teste', contato: 'loja@exemplo.com', url: `http://127.0.0.1:${cotador.address().port}` };
  srv = await subirServidor(pool, { config: { frete } });
  desligado = await subirServidor(pool, { config: { frete: null } });
});
after(async () => {
  await Promise.all([srv.fechar(), desligado.fechar(), new Promise((ok) => { cotador.close(ok); })]);
  await pool.end();
});
beforeEach(async () => {
  recebidas = [];
  responder = () => ({ status: 200, corpo: RESPOSTA });
  await pool.query(`UPDATE configuracoes_loja SET cep_origem = '37500000', pacote_peso_gramas = 300,
                    pacote_altura_cm = 4, pacote_largura_cm = 25, pacote_comprimento_cm = 30`);
});

test('frete: a chave é opcional, mas precisa vir com ambiente e contato válidos', () => {
  assert.equal(montarConfig({}).frete, null);
  const base = { MELHOR_ENVIO_TOKEN: 'abc', MELHOR_ENVIO_CONTATO: 'loja@exemplo.com' };
  assert.equal(montarConfig(base).frete.url, 'https://sandbox.melhorenvio.com.br');
  assert.equal(montarConfig({ ...base, MELHOR_ENVIO_AMBIENTE: 'producao' }).frete.url, 'https://melhorenvio.com.br');
  assert.throws(() => montarConfig({ ...base, MELHOR_ENVIO_AMBIENTE: 'x' }), /AMBIENTE/);
  assert.throws(() => montarConfig({ ...base, MELHOR_ENVIO_CONTATO: '' }), /CONTATO/);
  assert.throws(() => montarConfig({ ...base, MELHOR_ENVIO_TOKEN: 'abc def' }), /TOKEN/);
});

test('frete: envia só CEPs, medidas e valores, e devolve as opções da mais barata para a mais cara', async () => {
  const cep = novoCep();
  const res = await postar(srv.base, '/api/frete', { cep, itens: ITENS });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const texto = await res.text();
  assert.ok(!texto.includes(TOKEN));
  const { opcoes, aviso } = JSON.parse(texto);
  assert.equal(aviso, null);
  assert.deepEqual(opcoes.map((o) => [o.id, o.nome, o.centavos]), [[1, 'Correios PAC', 2372], [2, 'Correios SEDEX', 3990]]);
  assert.equal(opcoes[0].prazoTexto, 'até 8 dias úteis após a postagem');
  assert.match(opcoes[0].totalTexto, /283,52/);

  const [{ caminho, cabecalhos, corpo }] = recebidas;
  assert.equal(caminho, '/api/v2/me/shipment/calculate');
  assert.equal(cabecalhos.authorization, `Bearer ${TOKEN}`);
  assert.equal(cabecalhos['user-agent'], 'Oppe Clothing (loja@exemplo.com)');
  assert.deepEqual(corpo, {
    from: { postal_code: '37500000' },
    to: { postal_code: cep },
    products: [{ id: 'drip-M', width: 25, height: 4, length: 30, weight: 0.3, insurance_value: 129.9, quantity: 2 }],
    options: { receipt: false, own_hand: false }
  });
});

test('frete: a mesma consulta é reaproveitada, e uma falha não fica guardada', async () => {
  const cep = novoCep();
  await Promise.all([1, 2, 3].map(() => postar(srv.base, '/api/frete', { cep, itens: ITENS })));
  assert.equal(recebidas.length, 1);

  const outro = novoCep();
  responder = () => ({ status: 500, corpo: {} });
  const falha = await (await postar(srv.base, '/api/frete', { cep: outro, itens: ITENS })).json();
  assert.deepEqual(falha.opcoes, []);
  assert.match(falha.aviso, /combinar o frete/);
  responder = () => ({ status: 200, corpo: RESPOSTA });
  assert.equal((await (await postar(srv.base, '/api/frete', { cep: outro, itens: ITENS })).json()).opcoes.length, 2);
});

test('frete: recusa outra origem, CEP inválido e sacola vazia', async () => {
  assert.equal((await postar(srv.base, '/api/frete', { cep: novoCep(), itens: ITENS }, 'https://outro.exemplo')).status, 403);
  assert.equal((await postar(srv.base, '/api/frete', { cep: '123', itens: ITENS })).status, 400);
  assert.equal((await postar(srv.base, '/api/frete', { cep: novoCep(), itens: [] })).status, 400);
  assert.equal(recebidas.length, 0);
});

test('pedido com frete: o servidor confere o preço, soma ao total e guarda a escolha', async () => {
  const res = await pedir(novoCep(), { id: 1, centavos: 2372 });
  assert.equal(res.status, 201);
  const { codigo, whatsappUrl } = await res.json();
  const { rows: [p] } = await pool.query('SELECT * FROM pedidos WHERE codigo = $1', [codigo.replace('-', '')]);
  assert.equal(Number(p.total_centavos), 25980 + 2372);
  assert.deepEqual([p.frete_centavos, p.frete_servico_id, p.frete_servico, p.frete_prazo_dias], [2372, 1, 'Correios PAC', 8]);
  const mensagem = new URL(whatsappUrl).searchParams.get('text');
  assert.match(mensagem, /Frete — Correios PAC, até 8 dias úteis após a postagem: R\$\s23,72/);
  assert.match(mensagem, /Total \(2 peças\): R\$\s283,52/);
  const publico = await (await consultarPedido(srv.base, codigo)).json();
  assert.match(publico.freteTexto, /Correios PAC/);
});

test('pedido com frete: preço adulterado, opção inexistente ou falta de escolha não passam', async () => {
  const antes = await contar();
  const casos = [[{ id: 1, centavos: 1 }, 409], [{ id: 99, centavos: 2372 }, 409], [{ id: 3, centavos: 0 }, 409], [null, 400], [undefined, 400]];
  for (const [frete, status] of casos) {
    const res = await pedir(novoCep(), frete);
    assert.equal(res.status, status);
    assert.ok((await res.json()).campos.frete);
  }
  assert.equal(await contar(), antes);
});

test('pedido: se o cálculo estiver fora do ar, a venda continua com o frete a combinar', async () => {
  responder = () => ({ status: 401, corpo: { message: 'Unauthenticated.' } });
  const semEscolha = await pedir(novoCep(), null);
  assert.equal(semEscolha.status, 201);
  const codigo = (await semEscolha.json()).codigo.replace('-', '');
  const { rows: [p] } = await pool.query('SELECT total_centavos, frete_centavos FROM pedidos WHERE codigo = $1', [codigo]);
  assert.deepEqual([Number(p.total_centavos), p.frete_centavos], [25980, null]);
  assert.equal((await pedir(novoCep(), { id: 1, centavos: 2372 })).status, 503, 'quem já escolheu um preço não é surpreendido');
});

test('sem chave ou sem medidas: tudo continua como antes, sem consultar ninguém', async () => {
  const previa = async (base) => (await postar(base, '/api/pedidos/previa', { itens: ITENS })).json();
  assert.equal((await previa(srv.base)).calculaFrete, true);
  assert.equal((await previa(desligado.base)).calculaFrete, false);
  assert.equal((await pedir(novoCep(), { id: 1, centavos: 1 }, desligado.base)).status, 201);
  await pool.query("UPDATE configuracoes_loja SET cep_origem = ''");
  assert.equal((await previa(srv.base)).calculaFrete, false);
  assert.equal((await pedir(novoCep())).status, 201);
  assert.equal(recebidas.length, 0);
});

test('painel: salva CEP e medidas, exige todos ou nenhum e não mostra a chave', async () => {
  await criarUsuario(pool, { nome: 'Admin Frete', email: 'frete@oppe.test', senha: SENHA_TESTE });
  const admin = clienteAdmin(srv.base);
  assert.equal((await admin.pedir('POST', '/login', { email: 'frete@oppe.test', senha: SENHA_TESTE })).status, 200);
  const { opcoes, ...atual } = (await admin.pedir('GET', '/loja')).corpo;
  assert.match(opcoes.freteSituacao, /Ligado em modo de teste/);
  assert.deepEqual(atual.frete, { cep: '37500-000', pesoGramas: '300', alturaCm: '4', larguraCm: '25', comprimentoCm: '30' });

  const salvo = await admin.pedir('PUT', '/loja', { ...atual, frete: { ...atual.frete, pesoGramas: '350' } });
  assert.equal(salvo.status, 200);
  assert.equal(salvo.corpo.frete.pesoGramas, '350');
  assert.ok(!JSON.stringify(salvo.corpo).includes(TOKEN));

  const faltando = await admin.pedir('PUT', '/loja', { ...atual, frete: { ...atual.frete, alturaCm: '' } });
  assert.equal(faltando.status, 400);
  assert.ok(faltando.corpo.campos['frete.alturaCm']);
  assert.equal((await admin.pedir('PUT', '/loja', { ...atual, frete: { ...atual.frete, pesoGramas: '99999' } })).status, 400);
  const vazio = { cep: '', pesoGramas: '', alturaCm: '', larguraCm: '', comprimentoCm: '' };
  assert.match((await admin.pedir('PUT', '/loja', { ...atual, frete: vazio })).corpo.opcoes.freteSituacao, /Desligado/);
});
