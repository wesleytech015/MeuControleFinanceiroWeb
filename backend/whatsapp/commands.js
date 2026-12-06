const { validateTransaction } = require('../validation/transacao');

const HELP = 'Posso registrar receitas e despesas. Experimente: Receita Serviço R$ 210 ou Despesa Mercado R$ 35. Para consultar, envie Resumo.';
function today(now = new Date(), timeZone = 'America/Sao_Paulo') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = key => parts.find(item => item.type === key).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
// Os cálculos de calendário usam UTC somente após determinar a data local do usuário.
// A semana começa na segunda-feira. O intervalo termina antes de amanhã, excluindo lançamentos futuros.
function currentPeriod(period, now = new Date(), timeZone = 'America/Sao_Paulo') {
  const date = today(now, timeZone);
  const start = new Date(date + 'T00:00:00Z');
  const end = new Date(start);
  if (period === 'semanal') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (period === 'mensal') start.setUTCDate(1);
  if (period === 'anual') start.setUTCMonth(0, 1);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start: start.toISOString().slice(0, 10), endExclusive: end.toISOString().slice(0, 10), through: date };
}
function currentWeek(now, timeZone) {
  return currentPeriod('semanal', now, timeZone);
}
function parseCommand(text, now = new Date(), timeZone = 'America/Sao_Paulo') {
  if (typeof text !== 'string' || !text.trim() || text.length > 600) throw new Error(HELP);
  const input = text.trim();
  const question = input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[?!.,]+$/g, '').replace(/\s+/g, ' ').trim();
  if (/^(?:quanto (?:eu )?gastei (?:essa|esta|nesta) semana|(?:meus )?gastos (?:dessa|desta|da) semana)$/.test(question)) {
    return { kind: 'weekly_expenses', period: currentWeek(now, timeZone) };
  }
  const report = /^relatorio (diario|semanal|mensal|anual)$/.exec(question);
  if (report) return { kind: 'report', frequency: report[1], period: currentPeriod(report[1], now, timeZone) };
  if (/^(ajuda|resumo|cancelar)$/i.test(input)) return { kind: input.toLowerCase() };
  const link = /^vincular ([a-f0-9]{32})$/i.exec(input);
  if (link) return { kind: 'link', code: link[1].toLowerCase() };
  const confirmation = /^(?:confirmar|sim) ([a-f0-9]{6}(?:[a-f0-9]{6})?)$/i.exec(input);
  if (confirmation) return { kind: 'confirm', code: confirmation[1].toLowerCase() };
  const [main, ...options] = input.replace(/[;.!?]+$/, '').split('|').map(part => part.trim());
  const entry = /^(despesa|compra|gastei|paguei|receita|recebi)\s*[:–—]?\s+(.+)$/i.exec(main);
  if (!entry) throw new Error(HELP);
  const [, kind, details] = entry;

  const currencyAmount = String.raw`(?:[0-9]{1,3}(?:\.[0-9]{3}){1,4}(?:,[0-9]{1,2})?|[0-9]{1,13}(?:[,.][0-9]{1,2})?)`;
  const leading = new RegExp(String.raw`^(?:R\$\s*)?(${currencyAmount})\s+(?:reais\s+)?(?:(?:com|de|por)\s+)?(.+)$`, 'i').exec(details);
  const trailing = new RegExp(String.raw`^(.+?)\s+(?:(R\$)\s*)?(${currencyAmount})(?:\s+reais)?$`, 'i').exec(details);
  if (leading && trailing?.[2]) throw new Error('Encontrei dois valores. Qual deles devo usar? Reenvie a descrição com um único valor.');
  const useTrailing = trailing && (trailing[2] || !/^(?:R\$\s*)?[-+]?\d/i.test(details));
  if (!useTrailing && !leading) {
    if (/^(?:R\$\s*)?\d+(?:[.,]\d+)*$/i.test(details)) {
      throw new Error('Qual é a descrição do lançamento? Exemplo: Receita 100 de um serviço.');
    }
    if (!/\d/.test(details)) throw new Error('Qual foi o valor? Exemplo: Despesa Mercado R$ 35.');
    throw new Error('Para montar o lançamento, me diga a descrição e o valor. Exemplo: Receita Implantação R$ 2.000,00.');
  }
  const amount = useTrailing ? trailing[3] : leading[1];
  const description = (useTrailing ? trailing[1] : leading[2]).replace(/\s*[;.!?]+$/, '').trim();
  const normalizedAmount = /^\d{1,3}(?:\.\d{3})+(?:,|$)/.test(amount) ? amount.replace(/\./g, '') : amount;
  let data = today(now, timeZone);
  let categoria = null;
  const seen = new Set();
  for (const option of options) {
    const pair = /^(categoria|data)(?:\s*[:=]\s*|\s+)(.+)$/i.exec(option);
    if (!pair || seen.has(pair[1].toLowerCase())) throw new Error('Use cada opção uma vez. Exemplo: | categoria Alimentação | data=03/12/2026.');
    const key = pair[1].toLowerCase();
    seen.add(key);
    if (key === 'categoria') categoria = pair[2].trim();
    else {
      const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(pair[2].trim());
      if (!date) throw new Error('Informe a data completa: DD/MM/AAAA.');
      data = `${date[3]}-${date[2]}-${date[1]}`;
    }
  }
  if (!categoria && /\b(combust[ií]vel|gasolina|uber|ped[aá]gio)\b/i.test(description)) categoria = 'Transporte';
  if (!categoria && /\b(frutas?|almo[çc]o|jantar|mercado|lanche)\b/i.test(description)) categoria = 'Alimentação';
  return { kind: 'draft', transaction: validateTransaction({
    tipo: /^(receita|recebi)$/i.test(kind) ? 'receita' : 'despesa',
    valor: normalizedAmount.replace(',', '.'), descricao: description, data, categoria, forma_pagamento: null,
  }) };
}
function money(decimal) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(decimal));
  if (!match) throw new Error('Valor financeiro inválido.');
  return `${match[1]}R$ ${BigInt(match[2]).toLocaleString('pt-BR')},${(match[3] || '').padEnd(2, '0')}`;
}
const DRAFT_TTL_MS = 10 * 60_000;
const DRAFT_MENU = '1 Confirmar · 2 Alterar · 0 Cancelar';
function localTime(now, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
}
function draftReply(draft, now, timeZone) {
  const [year, month, day] = draft.data.split('-');
  return `Confirme esta ${draft.tipo}: ${draft.descricao} · ${money(draft.valor)}\nData do lançamento: ${day}/${month}/${year} · Proposta às ${localTime(now, timeZone)}${draft.categoria ? ' · ' + draft.categoria : ''}\n\nToque em Confirmar ou Cancelar. Para alterar, digite 2. Válido por 10 min.`;
}
module.exports = { HELP, parseCommand, today, currentPeriod, currentWeek, money, draftReply, localTime, DRAFT_TTL_MS, DRAFT_MENU };
