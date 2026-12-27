import { config } from './config.js';
import { criarPool } from './db/pool.js';
import { migrar } from './db/migrar.js';
import { semearSeVazio } from './db/semear.js';
import { armazenamento } from './servicos/armazenamento.js';
import { agendarVencimento } from './servicos/vencimento.js';
import { agendarLimpeza } from './servicos/limpeza.js';
import { criarApp } from './app.js';

const pool = criarPool(config.databaseUrl, { caCert: config.databaseCaCert });

const aplicadas = await migrar(pool);
if (aplicadas.length) console.log(`Migrações aplicadas: ${aplicadas.join(', ')}`);
if (await semearSeVazio(pool, { whatsapp: process.env.WHATSAPP_NUMERO })) console.log('Catálogo inicial importado para o banco.');
console.log(`Fotos: ${await armazenamento().verificar()}`);
console.log(`Pagamento: ${config.pagamento ? `Mercado Pago em ${config.pagamento.ambiente}` : 'desligado'}`);
if (config.pagamentoDeTesteBloqueado) console.warn('Pagamento: a chave é de teste e o site está publicado, por isso o pagamento ficou desligado.');
if (config.pagamento && !config.pagamento.segredo) console.log('Avisos de pagamento: desligados (falta MERCADO_PAGO_ASSINATURA)');
console.log(`Frete: ${config.frete ? `Melhor Envio em ${config.frete.ambiente}` : 'desligado'}`);
const { rows: [{ admins }] } = await pool.query('SELECT count(*)::int AS admins FROM usuarios_admin WHERE ativo');

const argPorta = process.argv.find((a) => a.startsWith('--porta='))?.split('=')[1];
const porta = Number(argPorta) || Number(process.env.PORT) || 3001;

const app = criarApp({ pool, config });
const servidor = app.listen(porta, () => {
  console.log(`API Oppe Clothing em http://localhost:${porta}`);
  if (!admins) console.warn('Nenhum admin cadastrado. Rode "npm run admin:criar" para acessar o painel.');
});

const pararVencimento = agendarVencimento(pool, config);
const pararLimpeza = agendarLimpeza(pool);

function desligar() {
  pararVencimento();
  pararLimpeza();
  servidor.close(() => pool.end().finally(() => process.exit(0)));
}
process.on('SIGINT', desligar);
process.on('SIGTERM', desligar);
