import { Link } from 'react-router';
import { useLoja } from '../../context/LojaContext.jsx';
import Varal from './Varal.jsx';
import './Hero.css';

export default function Hero() {
  const { status, produtos, loja } = useLoja();

  return (
    <section id="topo" className="container hero" aria-labelledby="hero-titulo">
      <h1 className="visually-hidden" id="hero-titulo">Oppe Clothing, streetwear com fé</h1>

      {status === 'pronto' && produtos.length > 0
        ? <Varal produtos={produtos} destaqueId={loja?.destaqueId} />
        : <div className="varal varal--vazio" aria-hidden="true" />}

      {loja?.colecaoDestaque && (
        <div className="hero__cta">
          <Link className="btn btn--lg" to="/#colecoes">{loja.colecaoDestaque.nome}</Link>
        </div>
      )}
    </section>
  );
}
