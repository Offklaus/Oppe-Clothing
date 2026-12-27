import { useState } from 'react';
import { useCarregar } from '../api.js';
import Campo, { Alerta, Cabecalho } from '../componentes/Campo.jsx';

const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });

const FILTROS = [
  { valor: 'tudo', rotulo: 'Tudo' },
  { valor: 'acessos', rotulo: 'Quem abriu dados de clientes' },
  { valor: 'mudancas', rotulo: 'Mudanças e logins' }
];

export default function Atividade() {
  const [tipo, setTipo] = useState('tudo');
  const { dados, erro, carregando } = useCarregar(`/auditoria?tipo=${tipo}`);

  return (
    <>
      <Cabecalho sobre="SEGURANÇA" titulo="Atividade" />
      <p className="adm-texto" style={{ marginBottom: 20 }}>As últimas ações feitas no painel, inclusive quem abriu pedidos e tentativas de login que falharam.</p>
      <Campo rotulo="Mostrar" className="adm-atividade-filtro" opcoes={FILTROS} value={tipo} onChange={(e) => setTipo(e.target.value)} />
      <Alerta>{erro?.message}</Alerta>
      {carregando && !dados && <p className="adm-texto">Carregando…</p>}
      {dados?.length === 0 && <p className="adm-texto">Nada por aqui ainda.</p>}
      {dados?.length > 0 && (
        <div className="adm-tabela-wrap">
          <table className="adm-tabela">
            <thead>
              <tr>
                <th scope="col">Quando</th>
                <th scope="col">Quem</th>
                <th scope="col">O quê</th>
                <th scope="col" className="adm-ocultar-celular">IP</th>
              </tr>
            </thead>
            <tbody>
              {dados.map((a) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{dataHora(a.quando)}</td>
                  <td>{a.usuario}</td>
                  <td>{a.descricao}</td>
                  <td className="adm-ocultar-celular">{a.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
