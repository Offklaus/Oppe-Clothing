import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, useCarregar } from '../api.js';
import Campo, { Alerta, Cabecalho } from '../componentes/Campo.jsx';

const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export default function PedidoDetalhe() {
  const { id } = useParams();
  const { dados, erro, carregando } = useCarregar(`/pedidos/${encodeURIComponent(id)}`);
  const [salvo, setSalvo] = useState(null);
  const pedido = salvo ?? dados;

  return (
    <>
      <Cabecalho sobre="PEDIDO" titulo={pedido ? `#${pedido.codigo}` : 'Pedido'}>
        {pedido && <a className="btn" href={pedido.acompanharUrl} target="_blank" rel="noopener">Ver como o cliente ↗</a>}
        <Link className="btn" to="/admin/pedidos">Todos os pedidos</Link>
      </Cabecalho>
      <Alerta>{erro?.message}</Alerta>
      {carregando && !pedido && <p className="adm-texto">Carregando…</p>}
      {pedido && (
        <div className="adm-pedido">
          <div className="adm-pedido__principal">
            <Cliente pedido={pedido} onSalvo={setSalvo} />

            <section className="adm-bloco" aria-labelledby="pecas-titulo">
              <div className="adm-bloco__titulo">
                <h2 className="adm-subtitulo" id="pecas-titulo">Peças</h2>
                <span className="adm-texto">Feito em {dataHora(pedido.quando)}</span>
              </div>
              <ul className="adm-itens">
                {pedido.itens.map((i, n) => (
                  <li key={n} className="adm-item">
                    <div className="adm-miniatura">
                      {i.imagem ? <img src={i.imagem} alt="" loading="lazy" /> : <span>SEM FOTO</span>}
                    </div>
                    <div className="adm-item__info">
                      <strong>{i.qtd}x {i.nome}</strong>
                      <span className="adm-texto">{i.cor} · Tam. {i.tamanho} · {i.precoTexto} cada</span>
                      <span className="adm-item__links">
                        {i.linkPeca && <a href={i.linkPeca} target="_blank" rel="noopener">Ver no site ↗</a>}
                        {i.linkEditar && <Link to={i.linkEditar}>Editar peça</Link>}
                      </span>
                    </div>
                    <span className="adm-item__subtotal">{i.subtotalTexto}</span>
                  </li>
                ))}
              </ul>
              <p className="adm-texto">Frete — {pedido.freteTexto}</p>
              <div className="adm-total">
                <span>{pedido.rotuloPecas.toUpperCase()}</span>
                <strong>{pedido.totalTexto}</strong>
              </div>
            </section>

            {pedido.mensagem && <Mensagem texto={pedido.mensagem} />}
          </div>

          <div className="adm-pedido__lateral">
            <FormPedido key={`${pedido.id}-${pedido.dadosApagadosEm ?? ''}`} pedido={pedido} onSalvo={setSalvo} />
            <Pagamentos pedido={pedido} />
            <section className="adm-bloco" aria-labelledby="historico-titulo">
              <h2 className="adm-subtitulo" id="historico-titulo">Histórico</h2>
              <ol className="adm-historico">
                {pedido.historico.map((h, n) => (
                  <li key={n}><strong>{h.statusRotulo}</strong><span>{dataHora(h.quando)}</span></li>
                ))}
              </ol>
            </section>
            <Acessos lista={pedido.acessos} />
            {pedido.apagarDados && <ApagarDados pedido={pedido} onSalvo={setSalvo} />}
          </div>
        </div>
      )}
    </>
  );
}

function Acessos({ lista }) {
  if (lista.length === 0) return null;
  return (
    <section className="adm-bloco" aria-labelledby="acessos-titulo">
      <h2 className="adm-subtitulo" id="acessos-titulo">Quem abriu este pedido</h2>
      <ul className="adm-historico adm-historico--acessos">
        {lista.map((a) => <li key={a.id}><strong>{a.usuario}</strong><span>{dataHora(a.quando)}</span></li>)}
      </ul>
      <p className="adm-texto">Quem abre de novo em menos de 30 minutos conta uma vez só.</p>
    </section>
  );
}

function Pagamentos({ pedido }) {
  if (pedido.pagamentos.length === 0 && !pedido.vencimento) return null;
  return (
    <section className="adm-bloco" aria-labelledby="pagamentos-titulo">
      <h2 className="adm-subtitulo" id="pagamentos-titulo">Pagamentos</h2>
      <Alerta>{pedido.avisoPagamento}</Alerta>
      {pedido.vencimento && (
        <p className="adm-texto">
          {pedido.status === 'cancelado'
            ? `Não foi pago. O prazo era ${dataHora(pedido.vencimento)}.`
            : `Se não for pago até ${dataHora(pedido.vencimento)}, o pedido é cancelado sozinho e as peças voltam ao estoque.`}
        </p>
      )}
      <ul className="adm-historico adm-historico--pagamentos">
        {pedido.pagamentos.map((p) => (
          <li key={p.id}>
            <div>
              <strong>{p.situacaoRotulo}{p.teste && ' (teste)'}</strong>
              <span>{p.valorTexto}</span>
              {p.codigo && <code>{p.codigo}</code>}
            </div>
            <span>{dataHora(p.quando)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Cliente({ pedido, onSalvo }) {
  const { cliente } = pedido;
  const [editando, setEditando] = useState(false);

  if (pedido.dadosApagadosEm) {
    return (
      <section className="adm-bloco" aria-labelledby="cliente-titulo">
        <h2 className="adm-subtitulo" id="cliente-titulo">Cliente e entrega</h2>
        <p className="adm-texto">Dados do cliente apagados em {dataHora(pedido.dadosApagadosEm)}.</p>
      </section>
    );
  }

  if (editando && pedido.clienteEdicao) {
    return (
      <EditarEntrega
        pedido={pedido}
        onCancelar={() => setEditando(false)}
        onSalvo={(atualizado) => { onSalvo(atualizado); setEditando(false); }}
      />
    );
  }

  return (
    <section className="adm-bloco" aria-labelledby="cliente-titulo">
      <div className="adm-bloco__titulo">
        <h2 className="adm-subtitulo" id="cliente-titulo">Cliente e entrega</h2>
        <button type="button" className="btn" onClick={() => setEditando(true)}>Corrigir dados</button>
      </div>
      <div className="adm-cliente">
        <div>
          <span className="adm-cliente__rotulo">Cliente</span>
          <strong>{cliente.nome || '—'}</strong>
          {cliente.email && <a href={`mailto:${cliente.email}`}>{cliente.email}</a>}
          {cliente.telefoneTexto && (
            cliente.linkWhatsapp
              ? <a href={cliente.linkWhatsapp} target="_blank" rel="noopener noreferrer">{cliente.telefoneTexto} · WhatsApp ↗</a>
              : <span>{cliente.telefoneTexto}</span>
          )}
        </div>
        <div>
          <span className="adm-cliente__rotulo">Endereço de entrega</span>
          {cliente.endereco.length
            ? <address>{cliente.endereco.map((linha, n) => <span key={n}>{linha}</span>)}</address>
            : <span className="adm-texto">Não informado.</span>}
        </div>
      </div>
    </section>
  );
}

function EditarEntrega({ pedido, onCancelar, onSalvo }) {
  const [form, setForm] = useState(pedido.clienteEdicao);
  const [erros, setErros] = useState({});
  const [mensagem, setMensagem] = useState('');
  const [salvando, setSalvando] = useState(false);

  const mudar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }));
  const campo = (nome, rotulo, props = {}) => (
    <Campo rotulo={rotulo} value={form[nome]} onChange={mudar(nome)} erro={erros[nome]} autoComplete="off" {...props} />
  );

  async function salvar(e) {
    e.preventDefault();
    setSalvando(true);
    setErros({});
    setMensagem('');
    try {
      onSalvo(await api.put(`/pedidos/${pedido.id}`, { cliente: form }));
    } catch (falha) {
      const campos = {};
      for (const [chave, texto] of Object.entries(falha.campos ?? {})) campos[chave.replace(/^cliente\./, '')] = texto;
      setErros(campos);
      setMensagem(falha.message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="adm-bloco" onSubmit={salvar} noValidate>
      <h2 className="adm-subtitulo">Corrigir dados de entrega</h2>
      <p className="adm-texto">Use quando o cliente avisar de um erro. O pedido continua com o mesmo código, a mesma situação e o mesmo frete.</p>
      <Alerta>{mensagem}</Alerta>
      <div className="adm-grade">
        {campo('nome', 'Nome completo', { maxLength: 80 })}
        {campo('email', 'E-mail', { tipo: 'email', maxLength: 254 })}
        {campo('telefone', 'WhatsApp', { tipo: 'tel', maxLength: 20 })}
        {campo('cep', 'CEP', { maxLength: 9 })}
        {campo('logradouro', 'Rua', { maxLength: 120 })}
        {campo('numero', 'Número', { maxLength: 20 })}
        {campo('complemento', 'Complemento', { maxLength: 80 })}
        {campo('bairro', 'Bairro', { maxLength: 80 })}
        {campo('cidade', 'Cidade', { maxLength: 80 })}
        <Campo
          rotulo="Estado"
          opcoes={[{ valor: '', rotulo: 'UF' }, ...pedido.ufs.map((uf) => ({ valor: uf, rotulo: uf }))]}
          value={form.uf}
          onChange={mudar('uf')}
          erro={erros.uf}
        />
      </div>
      <div className="adm-acoes">
        <button type="submit" className="btn btn--dark" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar dados'}</button>
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

const camposDoForm = (p) => ({ status: p.status, rastreio: p.rastreio, observacao: p.observacao });
const comecar = (p) => ({ form: camposDoForm(p), base: camposDoForm(p) });

function juntar({ form, base }, pedido) {
  const novo = camposDoForm(pedido);
  const mexidos = Object.keys(novo).filter((c) => form[c] !== base[c]);
  const guardar = (de) => Object.fromEntries(mexidos.map((c) => [c, de[c]]));
  return { form: { ...novo, ...guardar(form) }, base: { ...novo, ...guardar(base) } };
}

function FormPedido({ pedido, onSalvo }) {
  const [estado, setEstado] = useState(() => comecar(pedido));
  const [erros, setErros] = useState({});
  const [mensagem, setMensagem] = useState('');
  const [aviso, setAviso] = useState('');
  const [salvando, setSalvando] = useState(false);
  const { form, base } = estado;

  useEffect(() => { setEstado((atual) => juntar(atual, pedido)); }, [pedido]);

  const mudar = (campo) => (e) => {
    const { value } = e.target;
    setEstado((atual) => ({ ...atual, form: { ...atual.form, [campo]: value } }));
  };

  async function atualizarSituacao() {
    const recente = await api.get(`/pedidos/${pedido.id}`);
    if (recente.status === base.status) return;
    setEstado((atual) => ({
      form: { ...atual.form, status: recente.status }, base: { ...atual.base, status: recente.status }
    }));
    onSalvo(recente);
  }

  async function salvar(e) {
    e.preventDefault();
    setErros({});
    setMensagem('');
    setAviso('');
    const mudancas = Object.fromEntries(Object.entries(form).filter(([campo, valor]) => valor !== base[campo]));
    if (Object.keys(mudancas).length === 0) {
      setAviso('Nada mudou neste pedido.');
      return;
    }
    if (mudancas.status) mudancas.statusAnterior = base.status;
    setSalvando(true);
    try {
      const atualizado = await api.put(`/pedidos/${pedido.id}`, mudancas);
      setEstado(comecar(atualizado));
      onSalvo(atualizado);
      setAviso(mudancas.status ? 'Pedido atualizado. O cliente já vê a nova situação.' : 'Pedido atualizado.');
    } catch (falha) {
      setErros(falha.campos ?? {});
      setMensagem(falha.message);
      if (falha.status === 409) await atualizarSituacao().catch(() => {});
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="adm-bloco" onSubmit={salvar} noValidate>
      <h2 className="adm-subtitulo">Andamento</h2>
      <Alerta tipo="ok">{aviso}</Alerta>
      <Alerta>{mensagem}</Alerta>
      <Campo
        rotulo="Situação"
        opcoes={pedido.opcoesStatus}
        value={form.status}
        onChange={mudar('status')}
        erro={erros.status}
        ajuda="É o que o cliente vê em Acompanhar pedido: pagamento, preparação, envio e entrega."
      />
      <Campo
        rotulo="Código de rastreio"
        value={form.rastreio}
        onChange={mudar('rastreio')}
        erro={erros.rastreio}
        maxLength={60}
        autoComplete="off"
        ajuda="Aparece para o cliente quando o pedido estiver Enviado."
      />
      <Campo rotulo="Observações" multilinha value={form.observacao} onChange={mudar('observacao')} erro={erros.observacao} maxLength={1000} ajuda="Só a loja vê. Forma de pagamento, combinados…" />
      <button type="submit" className="btn btn--dark" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
    </form>
  );
}

function ApagarDados({ pedido, onSalvo }) {
  const [mensagem, setMensagem] = useState('');
  const [apagando, setApagando] = useState(false);
  const { pode, ajuda } = pedido.apagarDados;

  async function apagar() {
    if (!window.confirm(`Apagar os dados do cliente do pedido #${pedido.codigo}? Isso não pode ser desfeito.`)) return;
    setApagando(true);
    setMensagem('');
    try {
      onSalvo(await api.post(`/pedidos/${pedido.id}/apagar-dados`));
    } catch (falha) {
      setMensagem(falha.message);
      setApagando(false);
    }
  }

  return (
    <section className="adm-bloco" aria-labelledby="apagar-titulo">
      <h2 className="adm-subtitulo" id="apagar-titulo">Dados do cliente</h2>
      <Alerta>{mensagem}</Alerta>
      <p className="adm-texto">{ajuda}</p>
      <button type="button" className="btn btn--perigo" onClick={apagar} disabled={!pode || apagando}>
        {apagando ? 'Apagando…' : 'Apagar dados do cliente'}
      </button>
    </section>
  );
}

function Mensagem({ texto }) {
  const [copiado, setCopiado] = useState(false);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch { }
  }

  return (
    <section className="adm-bloco" aria-labelledby="mensagem-titulo">
      <div className="adm-bloco__titulo">
        <h2 className="adm-subtitulo" id="mensagem-titulo">Mensagem do WhatsApp</h2>
        <button type="button" className="btn" onClick={copiar}>{copiado ? 'Copiada ✓' : 'Copiar'}</button>
      </div>
      <pre className="adm-mensagem">{texto}</pre>
    </section>
  );
}
