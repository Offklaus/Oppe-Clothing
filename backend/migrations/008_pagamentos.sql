CREATE TABLE pagamentos (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id      integer NOT NULL REFERENCES pedidos (id) ON DELETE RESTRICT,
  situacao       text NOT NULL DEFAULT 'pendente'
                 CHECK (situacao IN ('pendente', 'aprovado', 'recusado', 'cancelado', 'devolvido')),
  valor_centavos integer NOT NULL CHECK (valor_centavos > 0),
  ambiente       text NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  codigo_externo text UNIQUE,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX pagamentos_pedido_idx ON pagamentos (pedido_id);

ALTER TABLE pagamentos ENABLE ROW LEVEL SECURITY;
