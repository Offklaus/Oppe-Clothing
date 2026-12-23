export async function criar(db, { pedidoId, valorCentavos, ambiente }) {
  const { rows } = await db.query(
    `INSERT INTO pagamentos (pedido_id, valor_centavos, ambiente)
     VALUES ($1, $2, $3)
     RETURNING id, situacao`,
    [pedidoId, valorCentavos, ambiente]
  );
  return rows[0];
}

export async function listarDoPedido(db, pedidoId) {
  const { rows } = await db.query(
    `SELECT id, situacao, valor_centavos, ambiente, criado_em
       FROM pagamentos WHERE pedido_id = $1 ORDER BY id`,
    [pedidoId]
  );
  return rows;
}
