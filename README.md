# Sistema da Empresa — Backend (API REST)

Repositório exclusivo do **Backend / API** do Sistema da Empresa.

## Estrutura
- `index.js`: Servidor Express, rotas REST (`/api/*`), autenticação HMAC e CORS.
- `src/db.js`: Persistência SQLite (`sql.js`) com inicialização automática a partir de `src/dados_iniciais/empresa.db`.
- `src/business.js`: Regras de negócio, cálculos de INSS/Folha, modelos de e-mail e geração de SPED.
- `src/auth.js`: Criptografia de senhas (`scrypt`) e tokens de sessão (`HMAC-SHA256`).

## Deploy no Railway
1. Crie um repositório no GitHub e envie os arquivos desta pasta.
2. No Railway, clique em **New Project → Deploy from GitHub Repo** e selecione este repositório.
3. Adicione um **Volume** em **Volumes → Add Volume** com **Mount Path**: `/app/dados`
4. Em **Variables**, configure:
   - `DATA_DIR` = `/app/dados`
   - `JWT_SECRET` = *(uma chave secreta longa e aleatória)*
   - `ALLOWED_ORIGIN` = `https://seu-frontend.up.railway.app` *(ou `*` durante testes)*
5. Em **Settings → Networking**, clique em **Generate Domain** e copie a URL gerada para configurar no Frontend.
