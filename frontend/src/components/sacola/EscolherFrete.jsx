import { useId } from 'react';

export default function EscolherFrete({ frete, escolhido, onEscolher, onTentar, erro }) {
  const id = useId();
  const { situacao, opcoes, aviso } = frete;

  return (
    <fieldset className="bag__grupo" aria-describedby={erro ? `${id}-erro` : undefined}>
      <legend>Forma de entrega</legend>
      <div className="frete" aria-live="polite">
        {situacao === 'sem-cep' && <p className="bag__note">Preencha o CEP para ver as opções e os preços.</p>}
        {situacao === 'calculando' && <p className="bag__note">Calculando o frete…</p>}
        {aviso && <p className="bag__note">{aviso}</p>}
        {situacao === 'falhou' && (
          <button type="button" className="btn" onClick={onTentar}>Tentar de novo</button>
        )}
        {opcoes.map((o) => (
          <label key={o.id} className="frete__opcao">
            <input type="radio" name="frete" value={o.id} checked={escolhido === o.id} onChange={() => onEscolher(o.id)} />
            <span className="frete__nome">
              <strong>{o.nome}</strong>
              {o.prazoTexto && <span>{o.prazoTexto}</span>}
            </span>
            <span className="frete__preco">{o.precoTexto}</span>
          </label>
        ))}
      </div>
      {erro && <span className="campo__erro" id={`${id}-erro`} role="alert">{erro}</span>}
    </fieldset>
  );
}
