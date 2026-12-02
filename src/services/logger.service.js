const pino = require('pino');

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: {
    paths: ['senha', 'password', 'senha_hash', 'token', 'req.headers.authorization'],
    censor: '[OCULTO]'
  },
  timestamp: pino.stdTimeFunctions.isoTime
});

module.exports = logger;