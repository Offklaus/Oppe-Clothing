CREATE INDEX auditoria_acessos_idx ON auditoria (entidade_id, criado_em DESC) WHERE acao = 'pedido_visto';
