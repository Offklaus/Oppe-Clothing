const MADEIRA = 'M500 -20C513 -20 521 -15 527 -5C540 18 566 35 597 50L722 111C738 119 734 143 716 139L604 96C570 83 536 74 500 74C464 74 430 83 396 96L284 139C266 143 262 119 278 111L403 50C434 35 460 18 473 -5C479 -15 487 -20 500 -20Z';
const VEIOS = [
  'M412 62C446 46 470 28 484 4M588 62C554 46 530 28 516 4',
  'M404 82C440 66 470 58 500 58C530 58 560 66 596 82'
];
const GOLAS = {
  preta: 'L596 60L592 88L580 117L560 141L540 155L520 161L500 163L480 161L460 154L440 141L420 120L409 100L403 80L401 60L404 42',
  cru: 'L598 50L590 79L570 109L547 131L523 139L500 142L477 138L453 127L427 106L415 85L408 68L405 42'
};

const fotoDaColecao = (face) => face.img.includes('/camisetas/');
const golaAberta = (face) => face.lado === 'Frente' || face.img.endsWith('/base-preta-costas.webp');

export function modeloDaFoto(face, cor) {
  if (!fotoDaColecao(face)) return { tecido: 'outro', aberta: false };
  return { tecido: /^cru/i.test(cor) ? 'cru' : 'preta', aberta: golaAberta(face) };
}

export function DefinicoesDoCabide() {
  return (
    <svg className="varal__definicoes" width="0" height="0" aria-hidden="true">
      <defs>
        <linearGradient id="cabide-madeira" gradientUnits="userSpaceOnUse" x1="0" y1="-20" x2="0" y2="140">
          <stop offset="0" stopColor="#e6c698" />
          <stop offset="0.45" stopColor="#c99a62" />
          <stop offset="1" stopColor="#8f6236" />
        </linearGradient>
        <linearGradient id="cabide-metal" gradientUnits="userSpaceOnUse" x1="4" y1="0" x2="21" y2="0">
          <stop offset="0" stopColor="#6d6d6b" />
          <stop offset="0.45" stopColor="#f4f4f2" />
          <stop offset="1" stopColor="#5c5c5a" />
        </linearGradient>
        <linearGradient id="cabide-anel" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#6d6d6b" />
          <stop offset="0.4" stopColor="#f4f4f2" />
          <stop offset="1" stopColor="#5c5c5a" />
        </linearGradient>
        <filter id="cabide-sombra" x="-20%" y="-60%" width="140%" height="260%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <clipPath id="cabide-corpo"><path d={MADEIRA} /></clipPath>
        {Object.entries(GOLAS).map(([tecido, borda]) => (
          <clipPath key={tecido} id={`gola-${tecido}`}>
            <path d={`M300 -120H700V42H592${borda}H300Z`} />
          </clipPath>
        ))}
      </defs>
    </svg>
  );
}

export function Gancho() {
  return (
    <svg className="varal__gancho" viewBox="0 0 24 60" aria-hidden="true">
      <path d="M12 60V46C12 36 18 35 18 24V9C18 2 10 1 8 6" fill="none" stroke="#4d4d4b" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M12 60V46C12 36 18 35 18 24V9C18 2 10 1 8 6" fill="none" stroke="url(#cabide-metal)" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="7.4" y="46" width="9.2" height="8" rx="1.6" fill="url(#cabide-anel)" stroke="#4d4d4b" strokeWidth="0.7" />
    </svg>
  );
}

export default function Cabide({ modelo, lado }) {
  const { tecido, aberta } = modelo;
  return (
    <svg className={`cabide cabide--${lado}${aberta ? ' cabide--dentro' : ''}`} viewBox="0 0 1000 1000" aria-hidden="true">
      <g clipPath={aberta ? `url(#gola-${tecido})` : undefined}>
        {aberta && <path d={MADEIRA} transform="translate(5 16)" fill="#000" opacity="0.42" filter="url(#cabide-sombra)" />}
        <path d={MADEIRA} fill="url(#cabide-madeira)" stroke="#6f4a26" strokeWidth="2" />
        {VEIOS.map((d) => <path key={d} d={d} fill="none" stroke="#7d5530" strokeWidth="2" opacity="0.35" />)}
        <path d="M404 52C436 37 462 20 476 -3C482 -13 490 -17 500 -17" fill="none" stroke="#fff3dc" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
        {aberta && (
          <g clipPath="url(#cabide-corpo)">
            <path d={`M592 42${GOLAS[tecido]}`} fill="none" stroke="#000" strokeWidth="16" opacity="0.4" filter="url(#cabide-sombra)" />
          </g>
        )}
      </g>
    </svg>
  );
}
