import * as repoPedidos from '../repos/pedidos.js';
import { PagamentoIndisponivel, conferirAbertos } from './pagamento.js';
import { vencerPedido } from './pedido.js';

const INTERVALO_MS = 5 * 60_000;

export async function vencerPedidos(pool, config) {
  let vencidos = 0;
  for (const id of await repoPedidos.listarVencidos(pool)) {
    try {
      if (await vencerPedido(pool, config, id)) vencidos += 1;
    } catch (erro) {
      if (erro instanceof PagamentoIndisponivel) {
        console.error(`Vencimento: o pedido ${id} espera o Mercado Pago (${erro.status || 'sem resposta'}).`);
        continue;
      }
      console.error(`Vencimento: o pedido ${id} falhou (${erro.message}).`);
    }
  }
  return vencidos;
}

export async function conferirCobrancas(pool, config) {
  try {
    await conferirAbertos(pool, config);
  } catch (erro) {
    console.error(`Pagamento: a conferência falhou (${erro.message}).`);
  }
}

export function agendarVencimento(pool, config) {
  let rodando = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      await conferirCobrancas(pool, config);
      const vencidos = await vencerPedidos(pool, config);
      if (vencidos) console.log(`Vencimento: ${vencidos} pedido(s) sem pagamento cancelado(s).`);
    } catch (erro) {
      console.error(`Vencimento: a conferência falhou (${erro.message}).`);
    } finally {
      rodando = false;
    }
  };
  rodar();
  const relogio = setInterval(rodar, INTERVALO_MS);
  relogio.unref();
  return () => clearInterval(relogio);
}
