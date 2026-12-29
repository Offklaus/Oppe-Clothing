import { Fragment, useRef, useState } from 'react';
import { Link } from 'react-router';
import { doisDigitos } from '../../lib/formato.js';
import Cabide, { DefinicoesDoCabide, Gancho, modeloDaFoto } from './Cabide.jsx';
import './Varal.css';

const DE_LADO = -60;
const encaixar = (a) => Math.round(a / 180) * 180;
const voltaInteira = (a) => Math.round(a / 360) * 360;

const PECAS_PARA_DAR_A_VOLTA = 5;
function distanciaNoTrilho(i, centro, n) {
  const d = i - centro;
  if (n < PECAS_PARA_DAR_A_VOLTA) return d;
  if (d > n / 2) return d - n;
  return d < -n / 2 ? d + n : d;
}

const TRANSICAO = {
  parado: undefined,
  arrastando: 'none',
  girando: 'transform 1.4s cubic-bezier(0.45, 0, 0.2, 1)'
};

export default function Varal({ produtos, destaqueId }) {
  const n = produtos.length;
  const [idx, setIdx] = useState(() => Math.max(0, produtos.findIndex((p) => p.id === destaqueId)));
  const [anterior, setAnterior] = useState(idx);
  const [angulo, setAngulo] = useState(0);
  const [voltas, setVoltas] = useState({});
  const [modo, setModo] = useState('parado');
  const [anuncio, setAnuncio] = useState('');
  const arraste = useRef(null);

  const ir = (i) => {
    const novo = (i + n) % n;
    arraste.current = null;
    setVoltas((v) => ({ ...v, [idx]: voltaInteira(angulo) }));
    setAnterior(idx);
    setIdx(novo);
    setAngulo(novo === idx ? voltaInteira(angulo) : voltas[novo] ?? 0);
    setModo('parado');
    const p = produtos[novo];
    setAnuncio(`${p.nome}, ${p.cor}${p.esgotado ? ', esgotada' : ''}. Peça ${novo + 1} de ${n}.`);
  };
  const virar = () => { setModo('parado'); setAngulo((a) => encaixar(a) + 180); };
  const girar = () => { setModo('girando'); setAngulo((a) => encaixar(a) + 360); };

  const aoPressionar = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    arraste.current = { x: e.clientX, a: angulo };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { }
    setModo('arrastando');
  };
  const aoMover = (e) => {
    const inicio = arraste.current;
    if (!inicio) return;
    const fator = window.matchMedia('(max-width: 759px)').matches ? 1.1 : 0.9;
    setAngulo(inicio.a + (e.clientX - inicio.x) * fator);
  };
  const aoSoltar = () => {
    if (!arraste.current) return;
    arraste.current = null;
    setModo('parado');
    setAngulo((a) => encaixar(a));
  };

  const atual = produtos[idx];
  const normal = ((angulo % 360) + 360) % 360;
  const lado = normal < 90 || normal > 270 ? 0 : 1;

  return (
    <div className="varal" style={{ '--vaos': Math.max(1, Math.floor(n / 2) - 1) }} role="region" aria-roledescription="carrossel" aria-label="Arara de camisetas">
      <div className="varal__stage">
        <div className="varal__top">
          <span>A ARARA ✦ {doisDigitos(idx + 1)} / {n}</span>
          <span className="varal__hint">
            <span className="varal__hint-longa">ARRASTE A PEÇA PARA GIRAR</span>
            <span className="varal__hint-curta">ARRASTE PARA GIRAR</span>
          </span>
        </div>
        <div className="varal__trilho" aria-hidden="true" />
        <DefinicoesDoCabide />

        <ul className="varal__track" aria-hidden="true">
          {produtos.map((p, i) => {
            const ativo = i === idx;
            const distancia = distanciaNoTrilho(i, idx, n);
            const trocouDePonta = Math.abs(distancia - distanciaNoTrilho(i, anterior, n)) > n / 2;
            const eventos = {
              onPointerDown: aoPressionar,
              onPointerMove: aoMover,
              onPointerUp: aoSoltar,
              onPointerCancel: aoSoltar,
              onLostPointerCapture: aoSoltar
            };
            return (
              <li
                key={p.id}
                className={`varal__item${ativo ? ' is-active' : ''}${trocouDePonta ? ' is-ponta' : ''}`}
                style={{
                  '--s': Math.sign(distancia),
                  '--m': Math.max(0, Math.abs(distancia) - 1),
                  '--d': `${((i * 0.37) % 1.6).toFixed(2)}s`,
                  zIndex: ativo ? 2 * n + 1 : n - distancia
                }}
              >
                <div className="varal__balanco">
                  <Gancho />
                  <div className="varal__card3d">
                    <div
                      className="varal__rot"
                      style={{
                        transform: `rotateY(${ativo ? angulo : (voltas[i] ?? 0) + DE_LADO}deg)`,
                        transition: ativo ? TRANSICAO[modo] : undefined
                      }}
                    >
                      {['a', 'b'].map((letra, f) => {
                        const modelo = modeloDaFoto(p.faces[f], p.cor);
                        return (
                          <Fragment key={letra}>
                            <Cabide modelo={modelo} lado={letra} />
                            <img className={`face face--${letra} face--${modelo.tecido}`} src={p.faces[f].img} alt="" draggable={false} width="1000" height="1000" />
                          </Fragment>
                        );
                      })}
                      {!ativo && (
                        <button
                          type="button"
                          className="varal__pick"
                          tabIndex={-1}
                          onClick={(e) => { if (e.detail < 2) ir(i); }}
                          aria-label={`Ver ${p.nome} (${p.cor}) na arara`}
                        />
                      )}
                    </div>
                    {ativo && <div className={`varal__pega${modo === 'arrastando' ? ' is-dragging' : ''}`} {...eventos} />}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="varal__panel">
        <div className="varal__info">
          <span className="varal__meta">{atual.colecao.toUpperCase()} ✦ VENDO: {atual.faces[lado].lado.toUpperCase()}</span>
          <span className="varal__name">{atual.nome}</span>
          {atual.esgotado && <span className="varal__esgotado">ESGOTADO</span>}
          <div className="varal__row">
            <span className="varal__color">{atual.cor} · {atual.precoTexto}</span>
            <Link className="varal__link" to={`/produto/${atual.id}`} aria-label={`Ver a peça ${atual.nome}, ${atual.cor}`}>
              VER PEÇA ✦
            </Link>
          </div>
        </div>
        <div className="varal__controls">
          <button type="button" className="vbtn vbtn--icon" onClick={() => ir(idx - 1)} aria-label="Camiseta anterior">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5L8 12L15 19" stroke="#F2EEE3" strokeWidth="2.2" fill="none" /></svg>
          </button>
          <button type="button" className="vbtn" onClick={virar}>VER {atual.faces[1 - lado].lado.toUpperCase()}</button>
          <button type="button" className="vbtn" onClick={girar}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12A8 8 0 1 1 17.7 6.3M20 4V9H15" stroke="currentColor" strokeWidth="2" fill="none" /></svg>
            GIRAR 360°
          </button>
          <button type="button" className="vbtn vbtn--icon" onClick={() => ir(idx + 1)} aria-label="Próxima camiseta">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5L16 12L9 19" stroke="#F2EEE3" strokeWidth="2.2" fill="none" /></svg>
          </button>
        </div>
      </div>

      <p className="visually-hidden" aria-live="polite">{anuncio}</p>
    </div>
  );
}
