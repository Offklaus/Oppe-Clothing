import { emTransacao } from '../db/pool.js';
import * as repoAuditoria from '../repos/auditoria.js';
import * as repoLoja from '../repos/loja.js';
import * as repoPedidos from '../repos/pedidos.js';
import { formatarCodigo } from './formatos.js';

const INTERVALO_MS = 6 * 60 * 60_000;

export const PRAZOS_PARA_APAGAR = Object.freeze({ 3: '3 meses', 6: '6 meses', 12: '1 ano', 24: '2 anos', 60: '5 anos' });

export async function apagarDadosAntigos(pool) {
  const { apagar_dados_meses: meses } = await repoLoja.obter(pool);
  if (!meses) return 0;
  let apagados = 0;
  for (const id of await repoPedidos.listarDadosAntigos(pool, meses)) {
    try {
      if (await apagarSeAindaAntigo(pool, id)) apagados += 1;
    } catch (erro) {
      console.error(`Limpeza: o pedido ${id} falhou (${erro.message}).`);
    }
  }
  return apagados;
}

function apagarSeAindaAntigo(pool, id) {
  return emTransacao(pool, async (db) => {
    const { codigo } = await repoPedidos.travar(db, id);
    const { apagar_dados_meses: meses } = await repoLoja.obter(db);
    if (!meses || !(await repoPedidos.listarDadosAntigos(db, meses, { id })).length) return false;
    await repoPedidos.apagarDadosDoCliente(db, id);
    await repoAuditoria.registrar(db, {
      acao: 'dados_antigos_apagados', entidade: 'pedido', entidadeId: id,
      detalhes: { codigo: formatarCodigo(codigo), prazo: PRAZOS_PARA_APAGAR[meses] }
    });
    return true;
  });
}

export async function opcoesDeLimpeza(db) {
  const prazos = await Promise.all(Object.entries(PRAZOS_PARA_APAGAR).map(async ([valor, rotulo]) => ({
    valor, rotulo: `${rotulo} depois do fim do pedido`, atingidos: await repoPedidos.contarDadosAntigos(db, Number(valor))
  })));
  return [{ valor: '', rotulo: 'Não apagar sozinho', atingidos: 0 }, ...prazos];
}

export function agendarLimpeza(pool) {
  const rodar = async () => {
    try {
      const apagados = await apagarDadosAntigos(pool);
      if (apagados) console.log(`Limpeza: dados do cliente apagados em ${apagados} pedido(s).`);
    } catch (erro) {
      console.error(`Limpeza: a conferência falhou (${erro.message}).`);
    }
  };
  rodar();
  const relogio = setInterval(rodar, INTERVALO_MS);
  relogio.unref();
  return () => clearInterval(relogio);
}
