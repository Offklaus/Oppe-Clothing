ALTER TABLE configuracoes_loja
  ADD COLUMN apagar_dados_meses integer CHECK (apagar_dados_meses IN (3, 6, 12, 24, 60));
