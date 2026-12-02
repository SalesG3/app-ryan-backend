const express = require('express');
const path = require('path');
const logger = require('./services/logger.service');
const { errorMiddleware } = require('./middlewares/error.middleware');

const healthRoutes = require('./routes/health.routes');
const authRoutes = require('./routes/auth.routes');
const bootstrapRoutes = require('./routes/bootstrap.routes');
const empresasRoutes = require('./routes/empresas.routes');
const usuariosRoutes = require('./routes/usuarios.routes');
const parceirosRoutes = require('./routes/parceiros.routes');
const contratosRoutes = require('./routes/contratos.routes');
const caixaRoutes = require('./routes/caixa.routes');
const notasFiscaisRoutes = require('./routes/notas-fiscais.routes');
const importacoesRoutes = require('./routes/importacoes.routes');
const planoContasRoutes = require('./routes/plano-contas.routes');
const diarioRoutes = require('./routes/diario.routes');
const tomboRoutes = require('./routes/tombo.routes');
const folhaRoutes = require('./routes/folha.routes');
const emailsRoutes = require('./routes/emails.routes');
const sistemaRoutes = require('./routes/sistema.routes');

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const SERVE_FRONTEND = process.env.SERVE_FRONTEND === 'true';

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20mb' }));

  app.use((req, res, next) => {
    const start = Date.now();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    res.on('finish', () => {
      if (process.env.NODE_ENV !== 'test') {
        logger.info({
          method: req.method,
          url: req.originalUrl,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
          user: req.user?.username || 'anonimo'
        }, 'HTTP Request');
      }
    });

    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.use(healthRoutes);
  app.use(authRoutes);
  app.use(bootstrapRoutes);
  app.use(empresasRoutes);
  app.use(usuariosRoutes);
  app.use(parceirosRoutes);
  app.use(contratosRoutes);
  app.use(caixaRoutes);
  app.use(notasFiscaisRoutes);
  app.use(importacoesRoutes);
  app.use(planoContasRoutes);
  app.use(diarioRoutes);
  app.use(tomboRoutes);
  app.use(folhaRoutes);
  app.use(emailsRoutes);
  app.use(sistemaRoutes);

  if (SERVE_FRONTEND) {
    const frontDir = path.join(__dirname, '..', 'frontend');
    app.get('/config.js', (req, res) => {
      res.type('application/javascript').send(`window.APP_CONFIG = { API_URL: "" };`);
    });
    app.use(express.static(frontDir));
  }

  app.use((req, res) => {
    res.status(404).json({ erro: `Rota não encontrada: ${req.method} ${req.originalUrl}` });
  });

  app.use(errorMiddleware);

  return app;
}

module.exports = { createApp };