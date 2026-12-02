# Sistema da Empresa - Backend API (v5.0.0)

API RESTful modular construída em Node.js, Express e MySQL (Railway).

## Estrutura do Projeto

- `index.js`: Ponto de entrada e inicialização do servidor.
- `src/app.js`: Configuração do Express, CORS, rotas e middleware global de erros.
- `src/config/database.js`: Pool de conexões MySQL e suporte a transações (`withTransaction`).
- `src/database/schema.js`: Criação automática de tabelas, colunas e dados iniciais.
- `src/middlewares/`: Autenticação stateless (`auth.middleware.js`) e tratamento centralizado de erros (`error.middleware.js`).
- `src/services/`: Regras de autenticação, auditoria e geração de arquivos SPED (ECD/EFD).
- `src/routes/`: Endpoints divididos por domínio de negócio.

## Como Rodar Localmente

1. Copie `.env.example` para `.env` e preencha `MYSQL_URL` e `JWT_SECRET`.
2. Instale as dependências: `npm install`
3. Inicie o servidor: `node index.js`