import { useRef, useState } from 'react';
import { api } from '../api.js';

export default function AdicionarFotos({ produtoId, fotosExtras, onAtualizado }) {
  const { restantes, lados, ajuda } = fotosExtras;
  const [lado, setLado] = useState(lados[0]);
  const [progresso, setProgresso] = useState('');
  const [erros, setErros] = useState([]);
  const arquivoRef = useRef(null);
  const enviando = Boolean(progresso);

  async function enviar(escolhidos) {
    const falhas = [];
    setErros([]);
    for (const [i, arquivo] of escolhidos.entries()) {
      setProgresso(escolhidos.length > 1 ? `Enviando ${i + 1} de ${escolhidos.length}…` : 'Enviando…');
      try {
        onAtualizado(await api.adicionarFoto(produtoId, lado, arquivo));
      } catch (e) {
        falhas.push(`${arquivo.name}: ${e.message}`);
        if ([0, 401, 409].includes(e.status)) {
          const puladas = escolhidos.slice(i + 1).map((a) => a.name);
          if (puladas.length) falhas.push(`Também não foram enviadas: ${puladas.join(', ')}.`);
          break;
        }
      }
    }
    setErros(falhas);
    setProgresso('');
    if (arquivoRef.current) arquivoRef.current.value = '';
  }

  return (
    <div className="adm-foto adm-foto--nova" aria-busy={enviando}>
      <strong className="eyebrow">Adicionar mais fotos</strong>
      <div className="adm-campo">
        <label htmlFor="lado-nova">O que a foto mostra</label>
        <select id="lado-nova" value={lado} disabled={enviando || restantes === 0} onChange={(e) => setLado(e.target.value)}>
          {lados.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </div>
      <div className="adm-acoes">
        <label className="adm-arquivo">
          <span className={`btn btn--dark${restantes === 0 ? ' is-desativado' : ''}`} aria-hidden="true">{progresso || 'Escolher fotos'}</span>
          <input
            ref={arquivoRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            disabled={enviando || restantes === 0}
            aria-label="Escolher fotos extras"
            onChange={(e) => e.target.files?.length && enviar([...e.target.files])}
          />
        </label>
      </div>
      <span className="adm-campo__ajuda" role="status">{ajuda}</span>
      <span className="adm-campo__ajuda">Você pode escolher várias de uma vez. JPG, PNG ou WebP até 5 MB cada.</span>
      {erros.map((texto) => <span key={texto} className="adm-campo__erro" role="alert">{texto}</span>)}
    </div>
  );
}
