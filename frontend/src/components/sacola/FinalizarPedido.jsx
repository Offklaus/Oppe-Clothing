import { cloneElement, useEffect, useId, useRef, useState } from 'react';
import { criarPedido, novaChavePedido } from '../../api/client.js';
import { useLoja } from '../../context/LojaContext.jsx';
import { useSacola } from '../../context/SacolaContext.jsx';
import { useFrete } from '../../hooks/useFrete.js';
import Estrela from '../ui/Estrela.jsx';
import EscolherFrete from './EscolherFrete.jsx';

const VAZIO = { nome: '', email: '', telefone: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' };
const ORDEM_CAMPOS = [...Object.keys(VAZIO), 'frete'];

export default function FinalizarPedido({ itens, previa, onVoltar, onCriado }) {
  const id = useId();
  const { loja } = useLoja();
  const { rascunho, setRascunho } = useSacola();
  const [form, setForm] = useState(() => ({ ...VAZIO, ...(rascunho ?? {}) }));
  const [erros, setErros] = useState({});
  const [mensagem, setMensagem] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [chave] = useState(novaChavePedido);
  const refForm = useRef(null);
  const calculaFrete = Boolean(previa?.calculaFrete);
  const { frete, opcao, escolher, recalcular } = useFrete({ ligado: calculaFrete, cep: form.cep, itens });

  useEffect(() => { setRascunho(form); }, [form, setRascunho]);

  const mudar = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }));

  useEffect(() => {
    const primeiro = ORDEM_CAMPOS.find((c) => erros[c]);
    if (primeiro) refForm.current?.querySelector(`[name="${primeiro}"]`)?.focus();
  }, [erros]);

  async function enviar(e) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setErros({});
    setMensagem('');
    try {
      onCriado(await criarPedido({
        chave, itens, cliente: form, frete: opcao ? { id: opcao.id, centavos: opcao.centavos } : null
      }));
    } catch (falha) {
      const doFormulario = {};
      const outros = [];
      for (const [campo, texto] of Object.entries(falha.campos ?? {})) {
        const nome = campo.startsWith('cliente.') ? campo.slice('cliente.'.length) : campo;
        if (nome && ORDEM_CAMPOS.includes(nome)) doFormulario[nome] = texto;
        else outros.push(texto);
      }
      setErros(doFormulario);
      const semOpcoes = frete.opcoes.length === 0 && frete.situacao !== 'calculando';
      if (doFormulario.frete && (falha.status === 409 || semOpcoes)) recalcular();
      if (outros.length) setMensagem(outros.join(' '));
      else setMensagem(Object.keys(doFormulario).length ? 'Confira os campos destacados.' : falha.message);
    } finally {
      setEnviando(false);
    }
  }

  const campo = (nome, rotulo, props = {}) => (
    <Campo id={`${id}-${nome}`} name={nome} rotulo={rotulo} value={form[nome]} onChange={mudar(nome)} erro={erros[nome]} {...props} />
  );

  return (
    <form ref={refForm} className="bag__form" onSubmit={enviar} noValidate>
      <div className="bag__body">
        <p className="bag__note bag__intro">
          Preencha para a gente separar e entregar seu pedido. No próximo passo você acerta o pagamento.
        </p>
        {mensagem && <p className="bag__alerta" role="alert">{mensagem}</p>}

        {previa?.itens.length > 0 && (
          <section className="bag__resumo" aria-labelledby={`${id}-resumo`}>
            <div className="bag__resumo-topo">
              <h3 id={`${id}-resumo`}>Seu pedido</h3>
              <button type="button" className="bag__clear" onClick={onVoltar}>Alterar</button>
            </div>
            <ul>
              {previa.itens.map((i) => (
                <li key={`${i.id}-${i.tamanho}`}>
                  <span>{i.qtd}x {i.nome} ({i.cor}) · Tam. {i.tamanho}</span>
                  <span>{i.precoTexto}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <fieldset className="bag__grupo">
          <legend>Seus dados</legend>
          {campo('nome', 'Nome completo', { autoComplete: 'name', maxLength: 80, required: true })}
          {campo('email', 'E-mail', { type: 'email', autoComplete: 'email', maxLength: 254, required: true })}
          {campo('telefone', 'WhatsApp', {
            type: 'tel', inputMode: 'tel', autoComplete: 'tel', maxLength: 20, placeholder: '(35) 99999-9999', required: true
          })}
        </fieldset>

        <fieldset className="bag__grupo">
          <legend>Entrega</legend>
          {campo('cep', 'CEP', { inputMode: 'numeric', autoComplete: 'postal-code', maxLength: 9, placeholder: '00000-000', className: 'campo--curto', required: true })}
          <div className="bag__linha">
            {campo('logradouro', 'Rua', { autoComplete: 'address-line1', maxLength: 120, required: true })}
            {campo('numero', 'Número', { maxLength: 20, className: 'campo--curto', required: true })}
          </div>
          {campo('complemento', 'Complemento', { autoComplete: 'address-line2', maxLength: 80, opcional: true })}
          {campo('bairro', 'Bairro', { autoComplete: 'address-level3', maxLength: 80, required: true })}
          <div className="bag__linha">
            {campo('cidade', 'Cidade', { autoComplete: 'address-level2', maxLength: 80, required: true })}
            <Campo id={`${id}-uf`} name="uf" rotulo="Estado" erro={erros.uf} className="campo--curto">
              <select value={form.uf} onChange={mudar('uf')} autoComplete="address-level1" required>
                <option value="">UF</option>
                {(loja?.ufs ?? []).map((uf) => <option key={uf} value={uf}>{uf}</option>)}
              </select>
            </Campo>
          </div>
        </fieldset>

        {calculaFrete && (
          <EscolherFrete
            frete={frete}
            escolhido={opcao?.id ?? null}
            onEscolher={(escolha) => { escolher(escolha); setErros(({ frete: _, ...resto }) => resto); }}
            onTentar={recalcular}
            erro={erros.frete}
          />
        )}

        <p className="bag__note">
          Seus dados ficam só com a Oppe Clothing e servem para cobrar e entregar o pedido.{' '}
          <a href="/privacidade" target="_blank" rel="noopener">Política de privacidade</a>
        </p>
      </div>

      <div className="bag__foot">
        {previa && (
          <div className="bag__total">
            <span className="bag__total-label">{opcao ? `${previa.rotuloPecas} + FRETE` : previa.rotuloPecas}</span>
            <span className="bag__total-value">{opcao ? opcao.totalTexto : previa.totalTexto}</span>
          </div>
        )}
        <button type="submit" className="btn btn--dark btn--xl btn--block" disabled={enviando}>
          <Estrela tamanho={16} cor="#E01E14" />
          {enviando ? 'Confirmando…' : 'Confirmar pedido'}
        </button>
        <button type="button" className="bag__clear" onClick={onVoltar}>← Voltar à sacola</button>
      </div>
    </form>
  );
}

function Campo({ id, name, rotulo, erro, opcional = false, className = '', children, ...props }) {
  const idErro = `${id}-erro`;
  const ligacao = { id, name, 'aria-invalid': erro ? true : undefined, 'aria-describedby': erro ? idErro : undefined };
  return (
    <div className={`campo${erro ? ' campo--erro' : ''} ${className}`.trim()}>
      <label htmlFor={id}>{rotulo}{opcional && <span className="campo__opcional"> (opcional)</span>}</label>
      {children ? cloneElement(children, ligacao) : <input type="text" {...props} {...ligacao} />}
      {erro && <span className="campo__erro" id={idErro}>{erro}</span>}
    </div>
  );
}
