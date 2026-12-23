import { useCallback, useEffect, useState } from 'react';
import { calcularFrete } from '../api/client.js';

const VAZIO = { situacao: 'sem-cep', opcoes: [], aviso: '' };

export function useFrete({ ligado, cep, itens }) {
  const [frete, setFrete] = useState(VAZIO);
  const [escolhido, setEscolhido] = useState(null);
  const [tentativa, setTentativa] = useState(0);
  const digitos = cep.replace(/\D/g, '');
  const sacola = JSON.stringify(itens);

  useEffect(() => {
    setEscolhido(null);
    if (!ligado || digitos.length !== 8) { setFrete(VAZIO); return undefined; }
    const controle = new AbortController();
    setFrete({ ...VAZIO, situacao: 'calculando' });
    const espera = setTimeout(() => {
      calcularFrete({ cep: digitos, itens: JSON.parse(sacola) }, controle.signal)
        .then((r) => { if (!controle.signal.aborted) setFrete({ situacao: 'pronto', opcoes: r.opcoes, aviso: r.aviso ?? '' }); })
        .catch((e) => { if (!controle.signal.aborted) setFrete({ situacao: 'falhou', opcoes: [], aviso: e.message }); });
    }, 300);
    return () => { clearTimeout(espera); controle.abort(); };
  }, [ligado, digitos, sacola, tentativa]);

  const recalcular = useCallback(() => setTentativa((n) => n + 1), []);
  const opcao = frete.opcoes.find((o) => o.id === escolhido) ?? null;
  return { frete, opcao, escolher: setEscolhido, recalcular };
}
