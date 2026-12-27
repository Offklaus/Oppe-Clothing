export async function registrar(db, { usuario = null, acao, entidade, entidadeId = null, detalhes = null, ip = null }) {
  await db.query(
    `INSERT INTO auditoria (usuario_id, usuario_email, acao, entidade, entidade_id, detalhes, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [usuario?.id ?? null, usuario?.email ?? null, acao, entidade, entidadeId == null ? null : String(entidadeId),
      detalhes ? JSON.stringify(detalhes) : null, ip || null]
  );
}

export async function viuHaPouco(db, { usuarioId, pedidoId, minutos }) {
  const { rows } = await db.query(
    `SELECT 1 FROM auditoria
      WHERE acao = 'pedido_visto' AND entidade_id = $1 AND usuario_id = $2
        AND criado_em > now() - make_interval(mins => $3::int) LIMIT 1`,
    [String(pedidoId), usuarioId, minutos]
  );
  return rows.length > 0;
}

export async function listarAcessos(db, pedidoId, limite = 20) {
  const { rows } = await db.query(
    `SELECT a.id, a.criado_em, COALESCE(u.nome, a.usuario_email) AS usuario
       FROM auditoria a LEFT JOIN usuarios_admin u ON u.id = a.usuario_id
      WHERE a.acao = 'pedido_visto' AND a.entidade_id = $1
      ORDER BY a.criado_em DESC, a.id DESC LIMIT $2`,
    [String(pedidoId), limite]
  );
  return rows;
}

export async function listar(db, { limite = 100, tipo = 'tudo' } = {}) {
  const { rows } = await db.query(
    `SELECT a.id, a.acao, a.entidade, a.entidade_id, a.detalhes, a.criado_em, host(a.ip) AS ip,
            COALESCE(u.nome, a.usuario_email) AS usuario
       FROM auditoria a LEFT JOIN usuarios_admin u ON u.id = a.usuario_id
      WHERE $2 = 'tudo' OR (a.acao = 'pedido_visto') = ($2 = 'acessos')
      ORDER BY a.criado_em DESC, a.id DESC LIMIT $1`,
    [limite, tipo]
  );
  return rows;
}
