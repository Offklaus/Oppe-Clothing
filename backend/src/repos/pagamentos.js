export async function criar(db, { pedidoId, valorCentavos, ambiente }) {
  const { rows } = await db.query(
    `INSERT INTO pagamentos (pedido_id, valor_centavos, ambiente)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [pedidoId, valorCentavos, ambiente]
  );
  return rows[0];
}

export async function listarDoPedido(db, pedidoId) {
  const { rows } = await db.query(
    'SELECT * FROM pagamentos WHERE pedido_id = $1 ORDER BY id',
    [pedidoId]
  );
  return rows;
}

export async function listarAbertos(db, ambiente, limite = 300) {
  const { rows } = await db.query(
    `SELECT g.*, p.status AS pedido_status
       FROM pagamentos g JOIN pedidos p ON p.id = g.pedido_id
      WHERE g.ambiente = $1 AND g.codigo_externo IS NOT NULL
        AND (g.situacao = 'pendente' OR (g.situacao = 'recusado' AND g.criado_em > now() - interval '2 days'))
      ORDER BY g.id DESC LIMIT $2`,
    [ambiente, limite]
  );
  return rows;
}

export async function buscarPorId(db, id) {
  const { rows } = await db.query('SELECT * FROM pagamentos WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function buscarPorCodigoExterno(db, codigoExterno) {
  const { rows } = await db.query('SELECT * FROM pagamentos WHERE codigo_externo = $1', [codigoExterno]);
  return rows[0] ?? null;
}

export async function travar(db, id) {
  const { rows } = await db.query('SELECT * FROM pagamentos WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function guardarCobranca(db, id, { codigoExterno, link }) {
  await db.query(
    `UPDATE pagamentos SET codigo_externo = $2, link = $3, situacao = 'pendente', detalhe = '', atualizado_em = now()
      WHERE id = $1 AND codigo_externo IS NULL`,
    [id, codigoExterno, link]
  );
}

export async function descartarSemCobranca(db, id) {
  await db.query(
    `UPDATE pagamentos SET situacao = 'cancelado', detalhe = 'nao_criada', atualizado_em = now()
      WHERE id = $1 AND codigo_externo IS NULL`,
    [id]
  );
}

export async function mudarSituacao(db, id, { situacao, detalhe, emDobro = false }) {
  await db.query(
    'UPDATE pagamentos SET situacao = $2, detalhe = $3, em_dobro = em_dobro OR $4, atualizado_em = now() WHERE id = $1',
    [id, situacao, detalhe, emDobro]
  );
}
