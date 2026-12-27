ALTER TABLE pagamentos
  ADD COLUMN chave   uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  ADD COLUMN link    text NOT NULL DEFAULT '' CHECK (char_length(link) <= 500),
  ADD COLUMN detalhe text NOT NULL DEFAULT '' CHECK (char_length(detalhe) <= 60);
