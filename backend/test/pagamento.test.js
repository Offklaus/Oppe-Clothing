import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarConfig } from '../src/config.js';
import { prepararBanco } from './ajuda.js';
import * as repoPagamentos from '../src/repos/pagamentos.js';

test('pagamento: desligado sem chave, em teste por padrão', () => {
    assert.equal(montarConfig({}).pagamento, null);
    const comChave =  montarConfig({MERCADO_PAGO_ACCESS_TOKEN: 'chave-falsa' });
    assert.equal(comChave.pagamento.ambiente, 'teste');
    assert.throws(
        () => montarConfig ({ MERCADO_PAGO_ACCESS_TOKEN: 'chave-falsa', MERCADO_PAGO_AMBIENTE: 'outro'}),
        /teste ou producao/
    );
});

test('pagamento: guarda cada tentativa do pedido', async () => {
  const pool = await prepararBanco();
  try {
    const { rows: [pedido] } = await pool.query(
      `INSERT INTO pedidos (codigo, chave, pecas, mensagem)
       VALUES ('TESTE234', gen_random_uuid(), 1, 'teste') RETURNING id`
    );
    const dados = { pedidoId: pedido.id, valorCentavos: 12990, ambiente: 'teste' };
    const primeira = await repoPagamentos.criar(pool, dados);
    await repoPagamentos.criar(pool, dados);
    const lista = await repoPagamentos.listarDoPedido(pool, pedido.id);
    assert.equal(primeira.situacao, 'pendente');
    assert.equal(lista.length, 2);
    await assert.rejects(repoPagamentos.criar(pool, { ...dados, valorCentavos: 0 }));
  } finally {
    await pool.end();
  }
});
