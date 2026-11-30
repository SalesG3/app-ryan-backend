const express = require('express');
const { queryOne, runSql, withTransaction } = require('../config/database');
const { registrarAuditoria } = require('../services/auditoria.service');
const { authRequired } = require('../middlewares/auth.middleware');
const { AppError, asyncHandler } = require('../middlewares/error.middleware');

const router = express.Router();

router.post('/api/plano-contas', authRequired, asyncHandler(async (req, res) => {
  const { codigo, nome, tipo, natureza } = req.body || {};
  const id = await runSql(
    'INSERT INTO plano_contas (codigo, nome, tipo, natureza) VALUES (?, ?, ?, ?)',
    [codigo.trim(), nome.trim(), tipo, natureza]
  );
  await registrarAuditoria(req.user.username, 'INCLUIR', 'Plano de Contas', `${codigo} - ${nome}`);
  res.json({ id, ok: true });
}));

router.put('/api/plano-contas/:id', authRequired, asyncHandler(async (req, res) => {
  const { codigo, nome, tipo, natureza } = req.body || {};
  await runSql(
    'UPDATE plano_contas SET codigo=?, nome=?, tipo=?, natureza=? WHERE id=?',
    [codigo.trim(), nome.trim(), tipo, natureza, req.params.id]
  );
  await registrarAuditoria(req.user.username, 'ALTERAR', 'Plano de Contas', `ID ${req.params.id} - ${codigo}`);
  res.json({ ok: true });
}));

router.delete('/api/plano-contas/:id', authRequired, asyncHandler(async (req, res) => {
  const conta = await queryOne('SELECT codigo FROM plano_contas WHERE id = ?', [req.params.id]);
  if (conta) {
    const usada = await queryOne('SELECT COUNT(*) AS total FROM diario WHERE conta_debito = ? OR conta_credito = ?', [conta.codigo, conta.codigo]);
    if (usada && Number(usada.total) > 0) {
      throw new AppError('Conta já possui movimentações no Livro Diário.', 400);
    }
  }
  await runSql('DELETE FROM plano_contas WHERE id = ?', [req.params.id]);
  await registrarAuditoria(req.user.username, 'EXCLUIR', 'Plano de Contas', `ID ${req.params.id}`);
  res.json({ ok: true });
}));

router.post('/api/plano-contas/carregar-padrao', authRequired, asyncHandler(async (req, res) => {
  const contasPadrao = [
    ['1.1.1.01', 'Caixa Geral', 'Ativo', 'Devedora'],
    ['1.1.1.02', 'Bancos Conta Movimento (Consolidado)', 'Ativo', 'Devedora'],
    ['1.1.1.03', 'Aplicações Financeiras de Liquidez Imediata', 'Ativo', 'Devedora'],
    ['1.1.2.01', 'Clientes a Receber', 'Ativo', 'Devedora'],
    ['1.1.3.01', 'Estoques', 'Ativo', 'Devedora'],
    ['1.1.4.01', 'Impostos a Recuperar', 'Ativo', 'Devedora'],
    ['1.2.1.01', 'Imobilizado - Equipamentos, Móveis e Veículos', 'Ativo', 'Devedora'],
    ['1.2.1.99', '(-) Depreciação Acumulada', 'Ativo', 'Credora'],
    ['2.1.1.01', 'Fornecedores a Pagar', 'Passivo', 'Credora'],
    ['2.1.2.01', 'Salários a Pagar', 'Passivo', 'Credora'],
    ['2.1.2.02', 'INSS e FGTS a Recolher', 'Passivo', 'Credora'],
    ['2.1.3.01', 'Impostos e Contribuições a Recolher', 'Passivo', 'Credora'],
    ['2.1.4.01', 'Empréstimos e Financiamentos CP', 'Passivo', 'Credora'],
    ['2.2.1.01', 'Empréstimos e Financiamentos LP', 'Passivo', 'Credora'],
    ['2.3.1.01', 'Capital Social', 'Patrimônio Líquido', 'Credora'],
    ['2.3.2.01', 'Lucros ou Prejuízos Acumulados', 'Patrimônio Líquido', 'Credora'],
    ['3.1.1.01', 'Receita de Prestação de Serviços', 'Receita', 'Credora'],
    ['3.1.1.02', 'Receita de Venda de Mercadorias', 'Receita', 'Credora'],
    ['3.1.1.03', 'Receita de Contratos Recorrentes', 'Receita', 'Credora'],
    ['3.2.1.01', '(-) Impostos sobre Vendas e Serviços', 'Receita', 'Devedora'],
    ['3.2.1.02', '(-) Cancelamentos e Descontos', 'Receita', 'Devedora'],
    ['3.3.1.01', 'Receitas Financeiras (Juros/Rendimentos)', 'Receita', 'Credora'],
    ['4.1.1.01', 'Custos dos Serviços Prestados / Mercadorias', 'Despesa', 'Devedora'],
    ['4.2.1.01', 'Salários e Ordenados', 'Despesa', 'Devedora'],
    ['4.2.1.02', 'Encargos Sociais (INSS / FGTS)', 'Despesa', 'Devedora'],
    ['4.2.2.01', 'Aluguel, Energia, Água e Internet', 'Despesa', 'Devedora'],
    ['4.2.2.02', 'Despesas Administrativas e Materiais', 'Despesa', 'Devedora'],
    ['4.2.2.03', 'Serviços de Terceiros e Contabilidade', 'Despesa', 'Devedora'],
    ['4.2.2.04', 'Despesa de Depreciação', 'Despesa', 'Devedora'],
    ['4.3.1.01', 'Tarifas Bancárias e Despesas Financeiras', 'Despesa', 'Devedora']
  ];

  const inseridas = await withTransaction(async (tx) => {
    let count = 0;
    for (const c of contasPadrao) {
      const existe = await tx.queryOne('SELECT id FROM plano_contas WHERE codigo = ?', [c[0]]);
      if (!existe) {
        await tx.runSql('INSERT INTO plano_contas (codigo, nome, tipo, natureza) VALUES (?, ?, ?, ?)', c);
        count++;
      }
    }
    await registrarAuditoria(req.user.username, 'CARREGAR_PLANO_ITG1000', 'Plano de Contas', `Carregou ${count} contas ITG 1000`, tx);
    return count;
  });

  res.json({ ok: true, inseridas });
}));

module.exports = router;