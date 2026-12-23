import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import * as repoProdutos from '../repos/produtos.js';
import { ErroHttp, naoEncontrado } from '../erros.js';
import { emTransacao } from '../db/pool.js';
import { armazenamento, ehArquivoDeEnvio, PREFIXO_ENVIOS } from './armazenamento.js';
import { FOTOS_EXTRAS, LADOS, PRIMEIRA_FOTO_EXTRA } from './formatos.js';

const LIMITE_PIXELS = 40_000_000;
const FORMATOS_ACEITOS = ['jpeg', 'png', 'webp'];

async function processarESalvar(buffer) {
  let formato;
  try {
    ({ format: formato } = await sharp(buffer, { limitInputPixels: LIMITE_PIXELS }).metadata());
  } catch {
    throw new ErroHttp(415, 'O arquivo enviado não é uma imagem válida.');
  }
  if (!FORMATOS_ACEITOS.includes(formato)) throw new ErroHttp(415, 'Envie uma imagem JPG, PNG ou WebP.');

  let saida;
  try {
    saida = await sharp(buffer, { limitInputPixels: LIMITE_PIXELS })
      .rotate()
      .resize(1000, 1000, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 86 })
      .toBuffer();
  } catch {
    throw new ErroHttp(415, 'Não foi possível processar a imagem. Tente outra, com até 40 megapixels.');
  }

  const arquivo = `${PREFIXO_ENVIOS}${randomUUID()}.webp`;
  await armazenamento().salvar(arquivo, saida);
  return arquivo;
}

export async function apagarSeSemUso(db, arquivo) {
  if (!ehArquivoDeEnvio(arquivo)) return;
  if (await repoProdutos.arquivoEmUso(db, arquivo)) return;
  await armazenamento().apagar(arquivo).catch((erro) => {
    console.warn(`Não foi possível apagar a foto ${arquivo}: ${erro.code ?? erro.message}`);
  });
}

const semEspaco = () => new ErroHttp(409, `Esta peça já tem ${FOTOS_EXTRAS} fotos extras. Remova uma para adicionar outra.`);

function exigirPrincipal(produto) {
  if (!produto.imagens.some((i) => i.posicao === 0)) throw new ErroHttp(400, 'Envie a foto principal primeiro.');
}

function conferirLado(posicao, lado) {
  if (posicao < PRIMEIRA_FOTO_EXTRA && !LADOS.includes(lado)) {
    throw new ErroHttp(400, 'Nesta foto, escolha frente ou costas: ela aparece na arara da página inicial.');
  }
}

export async function salvarFoto(db, produtoId, posicao, buffer, lado) {
  const produto = await repoProdutos.porId(db, produtoId);
  if (!produto) throw naoEncontrado('Peça');
  conferirLado(posicao, lado);
  if (posicao > 0) exigirPrincipal(produto);
  if (posicao >= PRIMEIRA_FOTO_EXTRA && !produto.imagens.some((i) => i.posicao === posicao)) throw naoEncontrado('Foto');
  const arquivo = await processarESalvar(buffer);
  let anterior;
  try {
    anterior = await repoProdutos.definirImagem(db, produtoId, posicao, arquivo, lado);
  } catch (erro) {
    await armazenamento().apagar(arquivo).catch(() => {});
    throw erro;
  }
  if (anterior && anterior !== arquivo) await apagarSeSemUso(db, anterior);
}

export async function adicionarFoto(pool, produtoId, buffer, lado) {
  const produto = await repoProdutos.porId(pool, produtoId);
  if (!produto) throw naoEncontrado('Peça');
  exigirPrincipal(produto);
  if (produto.imagens.filter((i) => i.posicao >= PRIMEIRA_FOTO_EXTRA).length >= FOTOS_EXTRAS) throw semEspaco();

  const arquivo = await processarESalvar(buffer);
  try {
    const posicao = await emTransacao(pool, (db) => repoProdutos.inserirFotoExtra(db, produtoId, arquivo, lado, {
      primeira: PRIMEIRA_FOTO_EXTRA, ultima: PRIMEIRA_FOTO_EXTRA + FOTOS_EXTRAS - 1
    }));
    if (posicao == null) throw semEspaco();
    return posicao;
  } catch (erro) {
    await armazenamento().apagar(arquivo).catch(() => {});
    throw erro;
  }
}

export async function alterarLado(db, produtoId, posicao, lado) {
  conferirLado(posicao, lado);
  if (!(await repoProdutos.alterarLado(db, produtoId, posicao, lado))) throw naoEncontrado('Foto');
}

export async function removerFoto(db, produtoId, posicao) {
  if (posicao === 0) throw new ErroHttp(400, 'A foto principal não pode ficar vazia. Envie outra para trocar.');
  const arquivo = await repoProdutos.removerImagem(db, produtoId, posicao);
  if (!arquivo) throw naoEncontrado('Foto');
  await apagarSeSemUso(db, arquivo);
}
