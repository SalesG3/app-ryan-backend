const express = require('express');
const { withTransaction, runSql } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/empresas', authRequired, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.razao_social || !b.cnpj) {
    throw new AppError('Informe Razão Social e CNPJ.', 400);
  }
  const principal = b.principal ? 1 : 0;

  const id = await withTransaction(async (tx) => {
    if (principal === 1) await tx.execRaw('UPDATE empresas SET principal = 0');
    const newId = await tx.runSql(
      `INSERT INTO empresas (
        razao_social, nome_fantasia, cnpj, ie, im, regime_tributario, cnae,
        endereco, cidade_uf, cep, telefone, email,
        resp_nome, resp_cpf, resp_cargo, resp_telefone, resp_email,
        cont_nome, cont_cpf, cont_crc, cont_escritorio, cont_telefone, cont_email, principal
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        b.razao_social, b.nome_fantasia || '', b.cnpj, b.ie || '', b.im || '',
        b.regime_tributario || '', b.cnae || '', b.endereco || '', b.cidade_uf || '',
        b.cep || '', b.telefone || '', b.email || '',
        b.resp_nome || '', b.resp_cpf || '', b.resp_cargo || '', b.resp_telefone || '', b.resp_email || '',
        b.cont_nome || '', b.cont_cpf || '', b.cont_crc || '', b.cont_escritorio || '', b.cont_telefone || '', b.cont_email || '',
        principal
      ]
    );
    await registrarAuditoria(req.user.username, 'INCLUIR', 'Empresa', `${b.razao_social} (${b.cnpj})`, tx);
    return newId;
  });

  res.json({ id, ok: true });
}));

router.put('/api/empresas/:id', authRequired, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const principal = b.principal ? 1 : 0;

  await withTransaction(async (tx) => {
    if (principal === 1) await tx.execRaw('UPDATE empresas SET principal = 0');
    await tx.runSql(
      `UPDATE empresas SET
        razao_social=?, nome_fantasia=?, cnpj=?, ie=?, im=?, regime_tributario=?, cnae=?,
        endereco=?, cidade_uf=?, cep=?, telefone=?, email=?,
        resp_nome=?, resp_cpf=?, resp_cargo=?, resp_telefone=?, resp_email=?,
        cont_nome=?, cont_cpf=?, cont_crc=?, cont_escritorio=?, cont_telefone=?, cont_email=?, principal=?
       WHERE id=?`,
      [
        b.razao_social, b.nome_fantasia || '', b.cnpj, b.ie || '', b.im || '',
        b.regime_tributario || '', b.cnae || '', b.endereco || '', b.cidade_uf || '',
        b.cep || '', b.telefone || '', b.email || '',
        b.resp_nome || '', b.resp_cpf || '', b.resp_cargo || '', b.resp_telefone || '', b.resp_email || '',
        b.cont_nome || '', b.cont_cpf || '', b.cont_crc || '', b.cont_escritorio || '', b.cont_telefone || '', b.cont_email || '',
        principal, req.params.id
      ]
    );
    await registrarAuditoria(req.user.username, 'ALTERAR', 'Empresa', `ID ${req.params.id} - ${b.razao_social}`, tx);
  });

  res.json({ ok: true });
}));

router.delete('/api/empresas/:id', authRequired, asyncHandler(async (req, res) => {
  await runSql('DELETE FROM empresas WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Empresa', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

module.exports = router;