ALTER TABLE pedidos ADD COLUMN vence_em timestamptz;

CREATE INDEX pedidos_vencimento_idx ON pedidos (vence_em) WHERE status = 'novo' AND vence_em IS NOT NULL;
