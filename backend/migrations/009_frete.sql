ALTER TABLE configuracoes_loja
  ADD COLUMN cep_origem            text NOT NULL DEFAULT '' CHECK (cep_origem ~ '^([0-9]{8})?$'),
  ADD COLUMN pacote_peso_gramas    integer CHECK (pacote_peso_gramas BETWEEN 1 AND 30000),
  ADD COLUMN pacote_altura_cm      integer CHECK (pacote_altura_cm BETWEEN 1 AND 100),
  ADD COLUMN pacote_largura_cm     integer CHECK (pacote_largura_cm BETWEEN 1 AND 100),
  ADD COLUMN pacote_comprimento_cm integer CHECK (pacote_comprimento_cm BETWEEN 1 AND 100);

ALTER TABLE pedidos
  ADD COLUMN frete_centavos   integer CHECK (frete_centavos >= 0),
  ADD COLUMN frete_servico_id integer,
  ADD COLUMN frete_servico    text NOT NULL DEFAULT '' CHECK (char_length(frete_servico) <= 120),
  ADD COLUMN frete_prazo_dias integer CHECK (frete_prazo_dias >= 0);
