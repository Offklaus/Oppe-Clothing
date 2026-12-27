import { useEffect, useState } from 'react';
import { pagarPedido } from '../../api/client.js';
import Estrela from '../ui/Estrela.jsx';
import './BotaoPagar.css';

const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  .replace(', ', ' às ');

export default function BotaoPagar({ pedido, venceEm = null }) {
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    const aoVoltar = (e) => { if (e.persisted) setAbrindo(false); };
    window.addEventListener('pageshow', aoVoltar);
    return () => window.removeEventListener('pageshow', aoVoltar);
  }, []);

  async function pagar() {
    setAbrindo(true);
    setErro('');
    try {
      const { url } = await pagarPedido(pedido);
      window.location.assign(url);
    } catch (falha) {
      setErro(falha.message);
      setAbrindo(false);
    }
  }

  return (
    <div className="pagar">
      <button type="button" className="btn btn--dark btn--xl btn--block" onClick={pagar} disabled={abrindo}>
        <Estrela tamanho={16} cor="#E01E14" />
        {abrindo ? 'Abrindo o Mercado Pago…' : 'Pagar agora'}
      </button>
      {venceEm && <p className="pagar__prazo">Pague até <strong>{dataHora(venceEm)}</strong>. Depois disso, o pedido é cancelado.</p>}
      <p className="pagar__nota">Você paga na página do Mercado Pago e volta para cá.</p>
      {erro && <p className="pagar__erro" role="alert">{erro}</p>}
    </div>
  );
}
