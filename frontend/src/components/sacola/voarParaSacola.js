import './Voo.css';

const TEMPO = {
  aparecer: [0, 120],
  mangaEsquerda: [100, 380],
  mangaDireita: [260, 380],
  barra: [540, 400],
  virar: [900, 480],
  voar: [880, 660]
};
const DURACAO_MS = 1540;
const FOLGA_MS = 400;
const TAMANHO_MAXIMO = 320;
const TAMANHO_NO_BOTAO = 190;
const TAMANHO_FINAL = 64;
const MEIO_DO_PACOTE = 0.33;
const DOBRA = 'cubic-bezier(0.45, 0, 0.25, 1)';

const COLUNA = { esquerda: [0, 0.29], meio: [0.29, 0.42], direita: [0.71, 0.29] };
const LINHA = { cima: [0, 0.55], baixo: [0.55, 0.45] };
const TECIDO_LISO = [0.8, 0.13];
const TOM_DO_AVESSO = 'rgba(128, 128, 128, 0.22)';

const esperar = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

const centro = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

function partida(foto, botao) {
  const f = foto.getBoundingClientRect();
  const visivel = Math.min(f.bottom, window.innerHeight) - Math.max(f.top, 0);
  if (visivel >= f.height / 2) return { ...centro(f), tamanho: Math.min(f.width * 0.65, TAMANHO_MAXIMO), daFoto: true };
  const b = botao.getBoundingClientRect();
  return { x: centro(b).x, y: b.top - TAMANHO_NO_BOTAO * 0.35, tamanho: TAMANHO_NO_BOTAO, daFoto: false };
}

function criar(classe, pai) {
  const el = document.createElement('div');
  el.className = classe;
  pai.append(el);
  return el;
}

function pintor(foto, tamanho) {
  const lado = Math.max(foto.naturalWidth, foto.naturalHeight);
  const sobraX = (lado - foto.naturalWidth) / 2;
  const sobraY = (lado - foto.naturalHeight) / 2;
  const nitidez = Math.min(window.devicePixelRatio || 1, 2);

  return (pai, coluna, linha, { atras = false, espelhar = false, avesso = false, tecido = linha } = {}) => {
    const [x, largura] = coluna;
    const [y, altura] = linha;
    const tela = document.createElement('canvas');
    tela.className = `voo__pedaco${atras ? ' voo__pedaco--atras' : ''}`;
    tela.width = Math.ceil(largura * tamanho * nitidez);
    tela.height = Math.ceil(altura * tamanho * nitidez);
    tela.style.left = `${x * 100}%`;
    tela.style.top = `${y * 100}%`;
    tela.style.width = `${largura * 100}%`;
    tela.style.height = `${altura * 100}%`;

    const pincel = tela.getContext('2d');
    if (espelhar) { pincel.translate(tela.width, 0); pincel.scale(-1, 1); }
    pincel.drawImage(
      foto,
      x * lado - sobraX, tecido[0] * lado - sobraY, largura * lado, tecido[1] * lado,
      0, 0, tela.width, tela.height
    );
    if (avesso) {
      pincel.globalCompositeOperation = 'source-atop';
      pincel.fillStyle = TOM_DO_AVESSO;
      pincel.fillRect(0, 0, tela.width, tela.height);
    }
    pai.append(tela);
  };
}

function montar(foto, inicio) {
  const voo = document.createElement('div');
  voo.className = 'voo';
  voo.setAttribute('aria-hidden', 'true');
  voo.style.left = `${inicio.x - inicio.tamanho / 2}px`;
  voo.style.top = `${inicio.y - inicio.tamanho / 2}px`;
  voo.style.width = `${inicio.tamanho}px`;
  voo.style.height = `${inicio.tamanho}px`;

  const pintar = pintor(foto, inicio.tamanho);
  const subida = criar('voo__subida', voo);
  subida.style.perspective = `${inicio.tamanho * 3.5}px`;
  criar('voo__sombra', subida);
  const camiseta = criar('voo__camiseta', subida);
  const barra = criar('voo__barra', camiseta);

  const manga = (pai, lado, linha) => {
    const el = criar(`voo__manga voo__manga--${lado}`, pai);
    pintar(el, COLUNA[lado], linha);
    pintar(el, COLUNA[lado], linha, { atras: true, espelhar: true, avesso: true });
    return el;
  };

  pintar(camiseta, COLUNA.meio, LINHA.cima);
  pintar(camiseta, COLUNA.meio, LINHA.cima, { atras: true });
  pintar(barra, COLUNA.meio, LINHA.baixo);
  pintar(barra, COLUNA.meio, LINHA.baixo, { atras: true, avesso: true, tecido: TECIDO_LISO });

  return {
    voo,
    subida,
    camiseta,
    barra,
    esquerdas: [manga(camiseta, 'esquerda', LINHA.cima), manga(barra, 'esquerda', LINHA.baixo)],
    direitas: [manga(camiseta, 'direita', LINHA.cima), manga(barra, 'direita', LINHA.baixo)]
  };
}

export async function voarParaSacola(foto, botao) {
  const destino = document.querySelector('[data-sacola]');
  if (!foto?.naturalWidth || !destino || typeof foto.animate !== 'function') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const inicio = partida(foto, botao);
  const fim = centro(destino.getBoundingClientRect());
  const pecas = montar(foto, inicio);
  document.body.append(pecas.voo);

  const animar = (el, quadros, [delay, duration], easing = DOBRA) => (
    el.animate(quadros, { delay, duration, easing, fill: 'both' })
  );
  const dobrar = (el, graus, tempo) => animar(el, [
    { transform: 'rotateY(0deg)' },
    { transform: `rotateY(${graus}deg)` }
  ], tempo);

  if (inicio.daFoto) {
    foto.animate([
      { opacity: 1 },
      { opacity: 0.08, offset: 0.1 },
      { opacity: 0.08, offset: 0.68 },
      { opacity: 1 }
    ], DURACAO_MS);
  }

  const alturaDoPacote = inicio.y + (MEIO_DO_PACOTE - 0.5) * inicio.tamanho;
  const escala = TAMANHO_FINAL / inicio.tamanho;

  const animacoes = [
    animar(pecas.subida, [{ opacity: 0 }, { opacity: 1 }], TEMPO.aparecer, 'linear'),
    ...pecas.esquerdas.map((el) => dobrar(el, 179, TEMPO.mangaEsquerda)),
    ...pecas.direitas.map((el) => dobrar(el, -178, TEMPO.mangaDireita)),
    animar(pecas.barra, [
      { transform: 'translateZ(0) rotateX(0deg)' },
      { transform: `translateZ(${inicio.tamanho * 0.025}px) rotateX(179deg)` }
    ], TEMPO.barra),
    animar(pecas.camiseta, [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }], TEMPO.virar),
    animar(pecas.voo, [
      { transform: 'translateX(0)' },
      { transform: `translateX(${fim.x - inicio.x}px)` }
    ], TEMPO.voar, 'cubic-bezier(0.45, 0, 0.7, 1)'),
    animar(pecas.subida, [
      { transform: 'translateY(0) scale(1)' },
      { transform: `translateY(${fim.y - alturaDoPacote}px) scale(${escala}) rotate(8deg)` }
    ], TEMPO.voar, 'cubic-bezier(0.4, -0.3, 0.6, 1)')
  ];

  await Promise.race([Promise.allSettled(animacoes.map((a) => a.finished)), esperar(DURACAO_MS + FOLGA_MS)]);
  pecas.voo.remove();
}
