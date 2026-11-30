const express = require('express');
const { queryOne } = require('../config/database');
const { asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.get('/', (req, res) => {
  res.json({
    servico: 'Sistema da Empresa - API Backend',
    status: 'online',
    version: '5.0.0-modular',
    healthcheck: '/api/health'
  });
});

router.get('/api/health', asyncHandler(async (req, res) => {
  await queryOne('SELECT 1 AS ok');
  res.json({
    status: 'ok',
    version: '5.0.0-modular',
    db: 'mysql-railway-conectado',
    timestamp: new Date().toISOString()
  });
}));

module.exports = router;