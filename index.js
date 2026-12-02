require('dotenv').config();

const logger = require('./src/services/logger.service');
const { getPool } = require('./src/config/database');
const { initDatabase } = require('./src/database/schema');
const { createApp } = require('./src/app');

const PORT = process.env.PORT || 3000;

async function startServer() {
  await initDatabase();
  const app = createApp();

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info({ port: PORT, version: '5.0.0-modular' }, 'SISTEMA DA EMPRESA iniciado com sucesso');
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Encerrando servidor e conexões MySQL...');
    server.close(async () => {
      try {
        await getPool().end();
        logger.info('Pool MySQL encerrado com sucesso.');
        process.exit(0);
      } catch (err) {
        logger.error({ err }, 'Erro ao encerrar pool MySQL');
        process.exit(1);
      }
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch(err => {
  logger.fatal({ err }, 'Falha crítica ao iniciar o servidor');
  process.exit(1);
});