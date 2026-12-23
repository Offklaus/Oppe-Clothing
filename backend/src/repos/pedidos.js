export async function buscarPorChave(db, chave) {
  const { rows } = await db.query(
    'SELECT id, codigo, mensagem, cliente_email, cliente_telefone FROM pedidos WHERE chave = $1', [chave]
  );
  return rows[0] ?? null;
}

const COLUNAS_ITEM = 10;

export async function criar(db, { codigo, chave, pecas, totalCentavos, mensagem, cliente, itens, frete = null }) {
  const { rows: [pedido] } = await db.query(
    `INSERT INTO pedidos (codigo, chave, pecas, total_centavos, mensagem,
                          cliente_nome, cliente_email, cliente_telefone,
                          entrega_cep, entrega_logradouro, entrega_numero, entrega_complemento,
                          entrega_bairro, entrega_cidade, entrega_uf,
                          frete_centavos, frete_servico_id, frete_servico, frete_prazo_dias)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
     RETURNING id, codigo`,
    [codigo, chave, pecas, totalCentavos, mensagem,
      cliente.nome, cliente.email, cliente.telefone,
      cliente.cep, cliente.logradouro, cliente.numero, cliente.complemento,
      cliente.bairro, cliente.cidade, cliente.uf,
      frete?.centavos ?? null, frete?.id ?? null, frete?.nome ?? '', frete?.prazoDias ?? null]
  );
  const valores = itens.flatMap((item, posicao) => [
    pedido.id, posicao, item.produtoId, item.slug, item.nome, item.cor, item.tamanho, item.qtd, item.precoCentavos,
    Boolean(item.reservado)
  ]);
  const linhas = itens.map((_, i) =>
    `(${Array.from({ length: COLUNAS_ITEM }, (__, c) => `$${i * COLUNAS_ITEM + c + 1}`).join(', ')})`);
  await db.query(
    `INSERT INTO pedido_itens (pedido_id, posicao, produto_id, slug, nome, cor, tamanho, qtd, preco_centavos, reservado)
     VALUES ${linhas.join(', ')}`,
    valores
  );
  await db.query("INSERT INTO pedido_eventos (pedido_id, status) VALUES ($1, 'novo')", [pedido.id]);
  return pedido;
}

const escaparLike = (texto) => texto.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listar(db, { status = null, busca = null, limite = 300 } = {}) {
  const termo = busca ? `%${escaparLike(busca)}%` : null;
  const codigo = busca ? busca.toUpperCase().replace(/[^0-9A-Z]/g, '') : '';
  const digitos = busca ? busca.replace(/\D/g, '') : '';
  const { rows } = await db.query(
    `SELECT p.id, p.codigo, p.status, p.pecas, p.total_centavos, p.cliente_nome, p.dados_apagados_em, p.criado_em,
            COALESCE((SELECT json_agg(json_build_object('nome', i.nome, 'tamanho', i.tamanho, 'qtd', i.qtd) ORDER BY i.posicao)
                        FROM pedido_itens i WHERE i.pedido_id = p.id), '[]') AS itens
       FROM pedidos p
      WHERE ($1::text IS NULL OR p.status = $1)
        AND ($2::text IS NULL
             OR (length($3::text) >= 3 AND strpos(p.codigo, $3::text) > 0)
             OR p.cliente_nome ILIKE $2 OR p.cliente_email ILIKE $2
             OR (length($4::text) >= 4 AND strpos(p.cliente_telefone, $4::text) > 0))
      ORDER BY p.criado_em DESC, p.id DESC
      LIMIT $5`,
    [status, termo, codigo, digitos, limite]
  );
  return rows;
}

export async function contarPorStatus(db) {
  const { rows } = await db.query('SELECT status, count(*)::int AS total FROM pedidos GROUP BY status');
  return Object.fromEntries(rows.map((r) => [r.status, r.total]));
}

async function completar(db, pedido) {
  if (!pedido) return null;
  const [{ rows: itens }, { rows: eventos }] = await Promise.all([
    db.query(
      `SELECT i.*, pr.slug AS slug_atual, pr.ativo AS produto_ativo, img.arquivo
         FROM pedido_itens i
         LEFT JOIN produtos pr ON pr.id = i.produto_id
         LEFT JOIN produto_imagens img ON img.produto_id = i.produto_id AND img.posicao = 0
        WHERE i.pedido_id = $1
        ORDER BY i.posicao`,
      [pedido.id]
    ),
    db.query('SELECT status, criado_em FROM pedido_eventos WHERE pedido_id = $1 ORDER BY criado_em, id', [pedido.id])
  ]);
  return { ...pedido, itens, eventos };
}

export async function obter(db, id) {
  const { rows: [pedido] } = await db.query('SELECT * FROM pedidos WHERE id = $1', [id]);
  return completar(db, pedido);
}

export async function obterPorCodigo(db, codigo) {
  const { rows: [pedido] } = await db.query('SELECT * FROM pedidos WHERE codigo = $1', [codigo]);
  return completar(db, pedido);
}

export async function travar(db, id) {
  const { rows: [atual] } = await db.query('SELECT status, dados_apagados_em FROM pedidos WHERE id = $1 FOR UPDATE', [id]);
  return atual ?? null;
}

export async function atualizar(db, id, { status, rastreio, observacao, cliente }, statusAnterior) {
  const c = cliente ?? {};
  await db.query(
    `UPDATE pedidos
        SET status              = COALESCE($2, status),
            codigo_rastreio     = COALESCE($3, codigo_rastreio),
            observacao          = COALESCE($4, observacao),
            cliente_nome        = COALESCE($5, cliente_nome),
            cliente_email       = COALESCE($6, cliente_email),
            cliente_telefone    = COALESCE($7, cliente_telefone),
            entrega_cep         = COALESCE($8, entrega_cep),
            entrega_logradouro  = COALESCE($9, entrega_logradouro),
            entrega_numero      = COALESCE($10, entrega_numero),
            entrega_complemento = COALESCE($11, entrega_complemento),
            entrega_bairro      = COALESCE($12, entrega_bairro),
            entrega_cidade      = COALESCE($13, entrega_cidade),
            entrega_uf          = COALESCE($14, entrega_uf),
            atualizado_em       = now()
      WHERE id = $1`,
    [id, status ?? null, rastreio ?? null, observacao ?? null,
      c.nome ?? null, c.email ?? null, c.telefone ?? null, c.cep ?? null, c.logradouro ?? null, c.numero ?? null,
      c.complemento ?? null, c.bairro ?? null, c.cidade ?? null, c.uf ?? null]
  );
  const mudou = Boolean(status) && status !== statusAnterior;
  if (mudou) await db.query('INSERT INTO pedido_eventos (pedido_id, status) VALUES ($1, $2)', [id, status]);
  return mudou;
}

export async function apagarDadosDoCliente(db, id) {
  await db.query(
    `UPDATE pedidos
        SET cliente_nome = '', cliente_email = '', cliente_telefone = '',
            entrega_cep = '', entrega_logradouro = '', entrega_numero = '', entrega_complemento = '',
            entrega_bairro = '', entrega_cidade = '', entrega_uf = '',
            mensagem = '', observacao = '', codigo_rastreio = '',
            dados_apagados_em = now(), atualizado_em = now()
      WHERE id = $1`,
    [id]
  );
}

export async function itensParaEstoque(db, pedidoId) {
  const { rows } = await db.query(
    `SELECT i.posicao, i.produto_id, i.nome, i.tamanho, i.qtd, i.reservado,
            COALESCE(pr.controla_estoque, false) AS controla_estoque
       FROM pedido_itens i
       LEFT JOIN produtos pr ON pr.id = i.produto_id
      WHERE i.pedido_id = $1
      ORDER BY i.posicao
        FOR UPDATE OF i`,
    [pedidoId]
  );
  return rows;
}

export async function marcarReservado(db, pedidoId, posicao, reservado) {
  await db.query('UPDATE pedido_itens SET reservado = $3 WHERE pedido_id = $1 AND posicao = $2', [pedidoId, posicao, reservado]);
}
