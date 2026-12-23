import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarConfig } from '../src/config.js';

test('pagamento: desligado sem chave, em teste por padrão', () => {
    assert.equal(montarConfig({}).pagamento, null);
    const comChave =  montarConfig({MERCADO_PAGO_ACCESS_TOKEN: 'chave-falsa' });
    assert.equal(comChave.pagamento.ambiente, 'teste');
    assert.throws(
        () => montarConfig ({ MERCADO_PAGO_ACCESS_TOKEN: 'chave-falsa', MERCADO_PAGO_AMBIENTE: 'outro'}),
        /teste ou producao/
    );
});