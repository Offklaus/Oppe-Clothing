import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { consultarPedido, LINK_CONTATO_WHATSAPP } from '../api/client.js';
import BotaoPagar from '../components/pagamento/BotaoPagar.jsx';
import '../components/acompanhar/Acompanhar.css';

const diaMes = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const dataCompleta = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
const ESPERA_CONFIRMACAO_MS = 5000;
const MAXIMO_CONFERENCIAS = 12;
const ESPERA_DO_PIX_MS = 15000;
const MAXIMO_CONFERENCIAS_DO_PIX = 120;
const CONFERENCIAS_SEM_BOTAO = 3;
const LEITOR = { feita: 'concluída', atual: 'etapa atual', pendente: 'ainda não começou' };

function tituloDoPedido({ codigo, cancelado }) {
  if (codigo) return `#${codigo}`;
  return cancelado ? 'Pedido cancelado' : 'Falta o pagamento';
}

export default function AcompanharPage() {
  const [params, setParams] = useSearchParams();
  const codigoNaUrl = params.get('codigo') ?? '';
  const chaveNaUrl = params.get('pedido') ?? '';
  const [voltouDoPagamento] = useState(() => params.has('order_id') || params.has('payment_id'));
  const [conferencias, setConferencias] = useState(0);
  const [texto, setTexto] = useState(codigoNaUrl);
  const [estado, setEstado] = useState({ carregando: false, pedido: null, erro: '' });
  const refResultado = useRef(null);
  const ultimaConsulta = useRef(0);

  useEffect(() => { document.title = 'Acompanhar pedido — Oppe Clothing'; }, []);

  const consultar = useCallback(async (qual) => {
    const esta = ++ultimaConsulta.current;
    setEstado({ carregando: true, pedido: null, erro: '' });
    try {
      const pedido = await consultarPedido(qual);
      if (esta === ultimaConsulta.current) setEstado({ carregando: false, pedido, erro: '' });
    } catch (falha) {
      if (esta === ultimaConsulta.current) setEstado({ carregando: false, pedido: null, erro: falha.message });
    }
  }, []);

  useEffect(() => {
    setTexto(codigoNaUrl);
    if (chaveNaUrl) consultar({ chave: chaveNaUrl });
    else if (codigoNaUrl) consultar({ codigo: codigoNaUrl });
    else {
      ultimaConsulta.current += 1;
      setEstado({ carregando: false, pedido: null, erro: '' });
    }
  }, [chaveNaUrl, codigoNaUrl, consultar]);

  const feitoEm = estado.pedido?.feitoEm;
  useEffect(() => { if (feitoEm) refResultado.current?.focus(); }, [feitoEm]);

  const esperandoPix = Boolean(estado.pedido?.pagamento?.esperando);
  const aguardando = Boolean(estado.pedido?.pagamento) && (voltouDoPagamento || esperandoPix || !estado.pedido.pagamento.podePagar);

  useEffect(() => {
    if (!aguardando || conferencias >= (esperandoPix ? MAXIMO_CONFERENCIAS_DO_PIX : MAXIMO_CONFERENCIAS)) return undefined;
    const esta = ultimaConsulta.current;
    const espera = setTimeout(async () => {
      try {
        const pedido = await consultarPedido(chaveNaUrl ? { chave: chaveNaUrl } : { codigo: codigoNaUrl });
        if (esta === ultimaConsulta.current) setEstado((atual) => ({ ...atual, pedido }));
      } catch { }
      setConferencias((n) => n + 1);
    }, conferencias < MAXIMO_CONFERENCIAS ? ESPERA_CONFIRMACAO_MS : ESPERA_DO_PIX_MS);
    return () => clearTimeout(espera);
  }, [aguardando, esperandoPix, conferencias, chaveNaUrl, codigoNaUrl]);

  function enviar(e) {
    e.preventDefault();
    const codigo = texto.trim();
    if (!codigo) {
      ultimaConsulta.current += 1;
      setEstado({ carregando: false, pedido: null, erro: 'Digite o código do pedido.' });
      return;
    }
    if (codigo === codigoNaUrl && !chaveNaUrl) consultar({ codigo });
    else setParams({ codigo }, { replace: true });
  }

  const { carregando, pedido, erro } = estado;
  const conferindo = voltouDoPagamento && pedido?.pagamento?.podePagar && !pedido.pagamento.aviso && conferencias < CONFERENCIAS_SEM_BOTAO;

  return (
    <div className="container acompanhar">
      <div className="acompanhar__topo">
        <span className="eyebrow">PEDIDOS ✦ ACOMPANHAR</span>
        <h1 className="display acompanhar__titulo">Acompanhar pedido</h1>
        {!chaveNaUrl && (
          <p className="acompanhar__intro">
            Digite o código que você recebeu depois do pagamento (ex.: K7Q2-MX9P).
          </p>
        )}
      </div>

      {!chaveNaUrl && <form className="acompanhar__form" onSubmit={enviar} noValidate>
        <label className="visually-hidden" htmlFor="codigo-pedido">Código do pedido</label>
        <input
          id="codigo-pedido"
          className="acompanhar__campo"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="CÓDIGO DO PEDIDO"
          maxLength={20}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? 'codigo-erro' : undefined}
        />
        <button type="submit" className="btn btn--dark btn--lg" disabled={carregando}>
          {carregando ? 'Consultando…' : 'Consultar'}
        </button>
      </form>}
      {chaveNaUrl && carregando && <p role="status">Consultando…</p>}
      {erro && <p className="acompanhar__erro" id="codigo-erro" role="alert">{erro}</p>}

      {pedido && (
        <section className="acompanhar__resultado" aria-labelledby="pedido-titulo" ref={refResultado} tabIndex={-1}>
          <div className="acompanhar__cabeca">
            <div>
              <span className="acompanhar__rotulo">Pedido</span>
              <h2 className="acompanhar__codigo" id="pedido-titulo">{tituloDoPedido(pedido)}</h2>
              <span className="acompanhar__data">Feito em {dataCompleta(pedido.feitoEm)}</span>
            </div>
            <span className={`acompanhar__status acompanhar__status--${pedido.status}`}>{pedido.statusRotulo}</span>
          </div>
          <p className="acompanhar__resumo">{pedido.resumo}</p>
          {chaveNaUrl && pedido.codigo && (
            <p className="acompanhar__aviso" role="status">
              Guarde o código <strong>#{pedido.codigo}</strong>. É com ele que você acompanha o pedido.
            </p>
          )}

          {pedido.pagamento && (
            <div className="acompanhar__pagamento">
              {pedido.pagamento.aviso && <p className="acompanhar__aviso" role="status">{pedido.pagamento.aviso}</p>}
              {conferindo && <p className="acompanhar__aviso" role="status">Estamos conferindo seu pagamento. Se você já pagou, aguarde um instante.</p>}
              {pedido.pagamento.podePagar && !conferindo && <BotaoPagar pedido={chaveNaUrl ? { chave: chaveNaUrl } : { codigo: codigoNaUrl }} venceEm={pedido.venceEm} />}
            </div>
          )}

          {pedido.etapas.length > 0 && (
            <ol className="etapas">
              {pedido.etapas.map((e) => (
                <li key={e.chave} className={`etapa etapa--${e.estado}`} aria-current={e.estado === 'atual' ? 'step' : undefined}>
                  <span className="etapa__marca" aria-hidden="true">{e.estado === 'feita' ? '✓' : ''}</span>
                  <span className="etapa__rotulo">{e.rotulo}<span className="visually-hidden"> ({LEITOR[e.estado]})</span></span>
                  {e.texto && <span className="etapa__texto">{e.texto}</span>}
                  {e.data && <span className="etapa__data">{diaMes(e.data)}</span>}
                </li>
              ))}
            </ol>
          )}

          {pedido.rastreio && (
            <p className="acompanhar__rastreio">Código de rastreio: <strong>{pedido.rastreio}</strong></p>
          )}

          <div className="acompanhar__pecas">
            <h3 className="acompanhar__subtitulo">Peças</h3>
            <ul>
              {pedido.itens.map((i, n) => (
                <li key={n} className="acompanhar__peca">
                  <div className="acompanhar__foto">{i.imagem && <img src={i.imagem} alt="" loading="lazy" />}</div>
                  <div>
                    <strong>{i.qtd}x {i.nome}</strong>
                    <span>{i.cor} · Tam. {i.tamanho}</span>
                  </div>
                </li>
              ))}
            </ul>
            {pedido.freteTexto && <p className="acompanhar__frete">Frete — {pedido.freteTexto}</p>}
            <div className="acompanhar__total">
              <span>{pedido.rotuloPecas.toUpperCase()}</span>
              <strong>{pedido.totalTexto}</strong>
            </div>
          </div>

          <a className="btn btn--lg" href={LINK_CONTATO_WHATSAPP} target="_blank" rel="noopener">Falar com a loja no WhatsApp</a>
        </section>
      )}
    </div>
  );
}
