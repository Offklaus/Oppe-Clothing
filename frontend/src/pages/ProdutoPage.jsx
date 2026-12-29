import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useSacola } from '../context/SacolaContext.jsx';
import { buscarProduto, LINK_CONTATO_WHATSAPP } from '../api/client.js';
import { useDados } from '../hooks/useDados.js';
import Estrela from '../components/ui/Estrela.jsx';
import Galeria from '../components/produto/Galeria.jsx';
import SeletorTamanho from '../components/produto/SeletorTamanho.jsx';
import FichaTecnica from '../components/produto/FichaTecnica.jsx';
import TabelaMedidas from '../components/produto/TabelaMedidas.jsx';
import Relacionados from '../components/produto/Relacionados.jsx';
import NaoEncontrado from './NaoEncontrado.jsx';
import { voarParaSacola } from '../components/sacola/voarParaSacola.js';
import '../components/produto/Produto.css';

const AVISO_NA_SACOLA_MS = 2000;

export default function ProdutoPage() {
  const { id } = useParams();
  const { status, dados: produto, erro, recarregar } = useDados((sinal) => buscarProduto(id, sinal), [id]);

  if (status === 'erro') {
    if (erro?.status === 404) return <NaoEncontrado titulo="Peça não encontrada." />;
    return (
      <div className="container produto">
        <div className="aviso" role="alert">
          <span>Não deu para carregar a peça agora.</span>
          <button type="button" className="btn" onClick={recarregar}>Tentar de novo</button>
        </div>
      </div>
    );
  }
  if (!produto) return <div className="container produto"><p className="aviso">Carregando a peça…</p></div>;

  return <DetalheProduto key={produto.id} produto={produto} />;
}

function DetalheProduto({ produto }) {
  const { adicionar, garantir, abrir, aguardarVoo } = useSacola();
  const [tamanho, setTamanho] = useState('');
  const [erroTamanho, setErroTamanho] = useState(false);
  const [medidasAbertas, setMedidasAbertas] = useState(false);
  const [naSacola, setNaSacola] = useState(0);
  const refPrimeiroTamanho = useRef(null);
  const refFoto = useRef(null);

  useEffect(() => {
    document.title = `${produto.nome} (${produto.cor}) — Oppe Clothing`;
  }, [produto]);

  useEffect(() => {
    if (!naSacola) return undefined;
    const espera = setTimeout(() => setNaSacola(0), AVISO_NA_SACOLA_MS);
    return () => clearTimeout(espera);
  }, [naSacola]);

  const escolher = (t) => { setTamanho(t); setErroTamanho(false); setNaSacola(0); };
  const exigirTamanho = () => {
    if (tamanho) return true;
    setErroTamanho(true);
    refPrimeiroTamanho.current?.focus();
    return false;
  };
  const colocarNaSacola = (e) => {
    if (!exigirTamanho()) return;
    adicionar(produto.id, tamanho);
    setNaSacola((n) => n + 1);
    aguardarVoo(voarParaSacola(refFoto.current, e.currentTarget));
  };

  return (
    <div className="container produto">
      <nav className="crumbs" aria-label="Caminho">
        <Link to="/#catalogo">Catálogo</Link>
        {' ✦ '}
        <Link to={{ pathname: '/', search: `?colecao=${encodeURIComponent(produto.colecaoSlug)}`, hash: '#catalogo' }}>{produto.colecao}</Link>
        {' ✦ '}
        <span aria-current="page">{produto.nome}</span>
      </nav>

      <div className="produto__grid">
        <Galeria produto={produto} refFoto={refFoto} />

        <div className="produto__info">
          <span className="eyebrow">{produto.chamada}</span>
          <h1 className="display produto__title">{produto.nome}</h1>
          <div className="produto__price-row">
            <span className="produto__price">{produto.precoTexto}</span>
            <span className="produto__cor">{produto.descricaoCor}</span>
          </div>
          {produto.frase && <p className="serif produto__quote">{produto.frase}</p>}
          {produto.referencia && <span className="produto__ref">{produto.referencia}</span>}

          <SeletorTamanho
            tamanhos={produto.tamanhos}
            esgotados={produto.tamanhosEsgotados}
            valor={tamanho}
            onEscolher={escolher}
            erro={erroTamanho}
            refPrimeiro={refPrimeiroTamanho}
            onVerMedidas={produto.medidas ? () => setMedidasAbertas(true) : undefined}
          />

          {produto.esgotado ? (
            <div className="produto__esgotado" role="status">
              <strong>Esgotado</strong>
              <span>Todos os tamanhos acabaram. Fale com a gente para saber da reposição.</span>
              <a className="btn btn--lg btn--block" href={LINK_CONTATO_WHATSAPP} target="_blank" rel="noopener">Avisar pelo WhatsApp</a>
            </div>
          ) : (
            <div className="produto__acoes">
              <button
                type="button"
                className="btn btn--dark btn--xl btn--block"
                onClick={() => { if (exigirTamanho()) { garantir(produto.id, tamanho); abrir('dados'); } }}
              >
                <Estrela tamanho={16} cor="#E01E14" />
                Comprar agora
              </button>
              <button
                type="button"
                className={`btn btn--lg btn--block${naSacola ? ' produto__na-sacola' : ''}`}
                onClick={colocarNaSacola}
              >
                {naSacola ? '✓ Na sacola' : 'Adicionar à sacola'}
              </button>
              <span className="visually-hidden" role="status">
                {naSacola ? `${produto.nome}, tamanho ${tamanho}, está na sacola. Abra em Pedidos.` : ''}
              </span>
            </div>
          )}

          <FichaTecnica ficha={produto.ficha} />
        </div>
      </div>

      <Relacionados produtos={produto.relacionados} />

      {produto.medidas && (
        <TabelaMedidas aberto={medidasAbertas} onFechar={() => setMedidasAbertas(false)} medidas={produto.medidas} />
      )}
    </div>
  );
}
