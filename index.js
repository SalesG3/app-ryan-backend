const { initDatabase } = require('./src/database/schema');
const { createApp } = require('./src/app');

const PORT = process.env.PORT || 3000;

async function startServer() {
  await initDatabase();
  const app = createApp();

  app.listen(PORT, '0.0.0.0', () => {
    console.log('=======================================================');
    console.log('   SISTEMA DA EMPRESA v5.0.0 - ARQUITETURA MODULAR');
    console.log('=======================================================');
    console.log(`   Porta:          ${PORT}`);
    console.log(`   Banco de dados: MySQL (Railway)`);
    console.log('=======================================================');
  });
}

startServer().catch(err => {
  console.error('Falha crítica ao iniciar o servidor:', err);
  process.exit(1);
});