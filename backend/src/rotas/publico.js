import { Router } from 'express';
import { validar } from '../erros.js';
import { exigirOrigem, limitador, semCache } from '../seguranca/middlewares.js';
import { esquemaConsulta, esquemaConsultaPorChave, esquemaFrete, esquemaNovoPedido } from '../validacao/esquemas.js';
import * as catalogo from '../servicos/catalogo.js';
import * as pagamento from '../servicos/pagamento.js';
import * as pedido from '../servicos/pedido.js';

export function rotasPublicas({ pool, config }) {
  const r = Router();
  const limitePedidos = limitador({ janelaMs: 60_000, limite: 60, mensagem: 'Muitas requisições. Aguarde um minuto.' });
  const limiteNovosPedidos = limitador({
    janelaMs: 10 * 60_000, limite: 30,
    mensagem: 'Muitos pedidos em pouco tempo. Aguarde alguns minutos ou fale com a gente direto no WhatsApp.'
  });
  const limiteConsultas = limitador({ janelaMs: 60_000, limite: 30, mensagem: 'Muitas consultas. Aguarde um minuto.' });
  const limiteFrete = limitador({ janelaMs: 60_000, limite: 20, mensagem: 'Muitos cálculos de frete. Aguarde um minuto.' });
  const limitePagamentos = limitador({ janelaMs: 60_000, limite: 10, mensagem: 'Muitas tentativas de pagamento. Aguarde um minuto.' });
  const texto = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

  const qualPedido = (corpo) => validar(corpo?.chave === undefined ? esquemaConsulta : esquemaConsultaPorChave, corpo);

  r.get('/saude', async (req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  r.get('/loja', async (req, res) => res.json(await catalogo.lojaPublica(pool)));

  r.get('/produtos', async (req, res) => {
    res.json(await catalogo.listarParaSite(pool, texto(req.query.colecao, 80)));
  });

  r.get('/produtos/:slug', async (req, res) => {
    res.json(await catalogo.detalheParaSite(pool, texto(req.params.slug, 80)));
  });

  r.post('/pedidos/previa', limitePedidos, async (req, res) => {
    res.json(await pedido.previa(pool, req.body?.itens, config));
  });

  r.post('/frete', semCache, exigirOrigem(config.origensPermitidas), limiteFrete, async (req, res) => {
    res.json(await pedido.opcoesDeFrete(pool, validar(esquemaFrete, req.body), config));
  });

  r.post('/pedidos', semCache, exigirOrigem(config.origensPermitidas), limitePedidos, limiteNovosPedidos, async (req, res) => {
    const dados = validar(esquemaNovoPedido, req.body);
    const criado = await pedido.criarPedido(pool, dados, config);
    res.status(criado.novo ? 201 : 200).json(criado);
  });

  r.post('/pedidos/consulta', semCache, limiteConsultas, async (req, res) => {
    res.json(await pedido.consultarPedido(pool, qualPedido(req.body), config));
  });

  r.post('/pagamentos', semCache, exigirOrigem(config.origensPermitidas), limitePagamentos, async (req, res) => {
    res.json(await pedido.pagarPedido(pool, qualPedido(req.body), config));
  });

  r.post('/pagamentos/aviso', semCache, async (req, res) => {
    await pagamento.receberAviso(pool, config, {
      codigoExterno: req.query['data.id'],
      tipo: req.query.type,
      assinatura: req.get('x-signature'),
      requisicao: req.get('x-request-id')
    });
    res.json({ ok: true });
  });

  r.get('/contato/whatsapp', async (req, res) => {
    res.redirect(302, await pedido.linkContato(pool));
  });

  return r;
}
