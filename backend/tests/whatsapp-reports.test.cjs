const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCommand } = require('../whatsapp/commands');
const { processMessage } = require('../whatsapp/processor');

const now = new Date('2026-01-01T01:30:00Z');
const timeZone = 'America/Sao_Paulo';

test('relatórios usam a data local, inclusive na virada de mês e ano', () => {
  const starts = { diário: '2025-12-31', semanal: '2025-12-29', mensal: '2025-12-01', anual: '2025-01-01' };
  for (const [frequency, start] of Object.entries(starts)) {
    const command = parseCommand(`Relatório ${frequency}?`, now, timeZone);
    assert.equal(command.kind, 'report');
    assert.deepEqual(command.period, { start, through: '2025-12-31', endExclusive: '2026-01-01' });
  }
});

test('relatório consulta a conta vinculada e devolve totais sem usar IA', async () => {
  const store = {
    account: async number => number === '5511999990000' ? { usuario_id: 7 } : null,
    totals: async (id, period) => {
      assert.equal(id, 7);
      assert.equal(period.start, '2025-12-01');
      return { receitas: '10.00', despesas: '20.00', saldo: '-10.00' };
    },
  };
  const message = { text: 'relatorio mensal', timestamp: now.getTime() / 1000 };
  const options = { now, timeZone };
  assert.equal(await processMessage(store, { ...message, from: '5521999990000' }, options), null);
  assert.equal(await processMessage(store, { ...message, from: '5511999990000' }, options),
    'Relatório mensal · 01/12/2025 a 31/12/2025\nReceitas: R$ 10,00\nDespesas: R$ 20,00\nSaldo das movimentações: -R$ 10,00');
});
