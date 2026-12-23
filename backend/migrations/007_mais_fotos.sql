ALTER TABLE produto_imagens DROP CONSTRAINT produto_imagens_posicao_check;
ALTER TABLE produto_imagens ADD CONSTRAINT produto_imagens_posicao_check CHECK (posicao BETWEEN 0 AND 7);

ALTER TABLE produto_imagens DROP CONSTRAINT produto_imagens_lado_check;
ALTER TABLE produto_imagens ADD CONSTRAINT produto_imagens_lado_check
  CHECK (lado IN ('Frente', 'Costas') OR (lado = 'Detalhe' AND posicao >= 2));
