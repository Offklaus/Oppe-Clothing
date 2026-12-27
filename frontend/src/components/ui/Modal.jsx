import { useEffect, useRef } from 'react';

export default function Modal({ aberto, onFechar, className, rotuloId, children }) {
  const ref = useRef(null);
  const apertouFora = useRef(false);

  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (aberto && !dialogo.open) {
      if (typeof dialogo.showModal === 'function') dialogo.showModal();
      else dialogo.setAttribute('open', '');
    }
    if (!aberto && dialogo.open) dialogo.close();
  }, [aberto]);

  function noFundo(e) {
    if (e.target !== ref.current) return false;
    const { left, right, top, bottom } = ref.current.getBoundingClientRect();
    return e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom;
  }

  function aoClicar(e) {
    const fechar = apertouFora.current && noFundo(e);
    apertouFora.current = false;
    if (fechar) onFechar();
  }

  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={rotuloId}
      onClose={onFechar}
      onPointerDown={(e) => { apertouFora.current = noFundo(e); }}
      onClick={aoClicar}
    >
      {children}
    </dialog>
  );
}
