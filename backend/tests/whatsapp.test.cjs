const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { parseCommand, today, money } = require('../whatsapp/commands');
const { processMessage } = require('../whatsapp/processor');
const { configuration, validSignature, messages, createSender } = require('../whatsapp/transport');
const { phone } = require('../whatsapp/repository');
const now = new Date('2026-11-08T01:00:00Z');
const message = text => ({ id: 'test-message', from: '5511999990000', timestamp: String(now.getTime() / 1000), text });
function store() {
  let draft;
  const writes = [];
  return {
    writes, account: async () => ({ usuario_id: 7 }),
    draft: async () => draft,
    setDraft: async (id, transaction, code, expires_at) => { assert.equal(id, 7); draft = { transaction, code, expires_at }; },
    clearDraft: async id => { assert.equal(id, 7); draft = undefined; },
    save: async (id, transaction) => { writes.push({ id, transaction }); return 12; },
    totals: async id => { assert.equal(id, 7); return { receitas: '100.00', despesas: '25.90', saldo: '74.10' }; },
    link: async () => false,
  };
}
const options = { now, confirmationCode: () => 'abcdef123456' };

test('parses structured and simple Portuguese commands without an AI provider', () => {
  const draft = parseCommand('compra 15 reais frutas', now);
  assert.deepEqual(draft.transaction, { tipo: 'despesa', valor: '15.00', descricao: 'frutas', data: '2026-11-07', categoria: 'Alimentação', forma_pagamento: null });
  assert.equal(parseCommand('recebi R$ 500,50 trabalho | data=29/02/2024 | categoria=Freelance', now).transaction.tipo, 'receita');
  assert.equal(parseCommand('gastei 35,90 com almoço', now).transaction.descricao, 'almoço');
  const trailing = parseCommand('Receita Implantação TEF R$ 210', now).transaction;
  assert.equal(trailing.descricao, 'Implantação TEF');
  assert.equal(trailing.valor, '210.00');
  assert.equal(trailing.tipo, 'receita');
  for (const text of [
    'Receita Implantação de Sistema 2000;',
    'Receita 2.000,00 Implantação de Sistema;',
    'Recebi Implantação de Sistema R$ 2.000,00.',
  ]) {
    const transaction = parseCommand(text, now).transaction;
    assert.equal(transaction.descricao, 'Implantação de Sistema');
    assert.equal(transaction.valor, '2000.00');
    assert.equal(transaction.tipo, 'receita');
  }
  assert.equal(parseCommand('Paguei mercado 35,90 reais', now).transaction.valor, '35.90');
  assert.equal(parseCommand('recebi 100 de um serviço', now).transaction.descricao, 'um serviço');
  assert.equal(parseCommand('gastei 20 com frutas', now).transaction.categoria, 'Alimentação');
  assert.equal(parseCommand('despesa gasolina R$ 60', now).transaction.categoria, 'Transporte');
  assert.equal(parseCommand('gastei 20 com frutas | categoria Feira', now).transaction.categoria, 'Feira');
  assert.throws(() => parseCommand('Receita 100', now), /descrição/);
  assert.throws(() => parseCommand('Despesa mercado', now), /Qual foi o valor/);
  assert.throws(() => parseCommand('Receita 100 serviço R$ 200', now), /dois valores/);
  assert.equal(today(now), '2026-11-07');
  assert.equal(money('-9999999999999.99'), '-R$ 9.999.999.999.999,99');
});
test('rejects ambiguous amounts, bad dates, duplicate fields and oversized messages', () => {
  for (const text of ['despesa 1.25.0,50 mercado', 'despesa 0 frutas', 'despesa -15 frutas', 'despesa 1,234 frutas',
    'despesa 20 frutas | data=29/02/2026', 'despesa 20 frutas | data=07/11', 'receita 20 teste | categoria=A | categoria=B',
    'despesa 20 frutas | usuario_id=9', 'x'.repeat(601)]) assert.throws(() => parseCommand(text, now));
});
test('never writes before confirmation; confirms once and preserves exact amount', async () => {
  const db = store();
  assert.match((await processMessage(db, message('despesa 15 frutas'), options)).text, /Toque em Confirmar ou Cancelar/);
  assert.equal(db.writes.length, 0);
  assert.match(await processMessage(db, message('confirmar aaaaaaaaaaaa'), options), /inválida/);
  assert.equal(db.writes.length, 0);
  assert.match(await processMessage(db, message('confirmar abcdef123456'), options), /cadastrada/);
  assert.equal(db.writes[0].id, 7);
  assert.equal(db.writes[0].transaction.valor, '15.00');
  assert.match(await processMessage(db, message('confirmar abcdef123456'), options), /inválida/);
  assert.equal(db.writes.length, 1);
});
test('pending draft cannot be silently replaced; cancellation and expiry do not write', async () => {
  const db = store();
  await processMessage(db, message('despesa 15 frutas'), options);
  assert.match(await processMessage(db, message('despesa 500 teste'), options), /Já existe/);
  await processMessage(db, message('cancelar'), options);
  await processMessage(db, message('confirmar abcdef123456'), options);
  await processMessage(db, message('receita 30 teste'), options);
  const later = new Date(now.getTime() + 11 * 60000);
  await processMessage(db, { ...message('confirmar abcdef123456'), timestamp: String(later.getTime() / 1000) }, { now: later });
  assert.equal(db.writes.length, 0);
});
test('unlinked phone cannot read totals or save, and old messages cannot execute', async () => {
  const db = store(); db.account = async () => null;
  for (const text of ['Olá', 'resumo', 'Confirmar', 'Receita Implantação TEF R$ 210', 'vincular ' + 'a'.repeat(32)]) {
    assert.equal(await processMessage(db, message(text), options), null);
  }
  db.link = async () => true;
  assert.match(await processMessage(db, message('vincular ' + 'a'.repeat(32)), options), /está vinculado/);
  assert.equal(await processMessage(db, { ...message('resumo'), timestamp: '1' }, options), null);
  assert.equal(db.writes.length, 0);
});
test('summary states the all-time scope and supports negative balances', async () => {
  const db = store(); db.totals = async () => ({ receitas: '0.00', despesas: '25.90', saldo: '-25.90' });
  const reply = await processMessage(db, message('resumo'), options);
  assert.match(reply, /Todo o período/); assert.match(reply, /-R\$ 25,90/); assert.match(reply, /Não representa saldo bancário/);
});
test('webhook authenticates exact raw bytes with app secret, not the verification token', () => {
  const body = Buffer.from('{"text":"ação"}');
  const signature = 'sha256=' + createHmac('sha256', 'test-secret').update(body).digest('hex');
  assert.equal(validSignature(body, signature, 'test-secret'), true);
  assert.equal(validSignature(Buffer.from('{ "text":"ação"}'), signature, 'test-secret'), false);
  assert.equal(validSignature(body, signature, 'other'), false);
  assert.equal(validSignature(body, 'sha256=x', 'test-secret'), false);
});
test('WhatsApp is opt-in, validates configuration, and filters statuses and other numbers', () => {
  assert.equal(configuration({}), null);
  assert.throws(() => configuration({ WHATSAPP_ENABLED: 'true' }));
  assert.deepEqual(messages({ object: 'other' }, '123'), []);
  const value = { metadata: { phone_number_id: '123' }, messages: [{ ...message('resumo'), type: 'text', text: { body: 'resumo' } }] };
  const body = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] };
  assert.equal(messages(body, '123').length, 1);
  assert.equal(messages(body, '456').length, 0);
  assert.throws(() => phone('55 11 99999-0000'));
  assert.equal(phone('+5511999990000'), '5511999990000');
});
test('sender awaits a confirmed Graph response and never accepts HTTP success without a message ID', async () => {
  let call;
  const config = { version: 'v99.0', phoneNumberId: '123', accessToken: 'isolated-test' };
  const send = createSender(config, async (url, options) => { call = { url, options }; return new Response(JSON.stringify({ messages: [{ id: 'accepted' }] })); });
  await send('5511999990000', 'Teste');
  assert.equal(call.url, 'https://graph.facebook.com/v99.0/123/messages');
  assert.equal(JSON.parse(call.options.body).text.body, 'Teste');
  await send('5511999990000', { text: 'Proposta para conferir', code: 'abcdef123456' });
  const interactive = JSON.parse(call.options.body);
  assert.equal(interactive.type, 'interactive');
  assert.equal(interactive.interactive.body.text, 'Proposta para conferir');
  assert.deepEqual(interactive.interactive.action.buttons.map(button => button.reply), [
    { id: 'confirm:abcdef123456', title: 'Confirmar' },
    { id: 'cancel:abcdef123456', title: 'Cancelar' },
  ]);
  await assert.rejects(createSender(config, async () => new Response('{}'))('5511999990000', 'Teste'));
});

test('numbered menu displays local date and time and only saves after option 1', async () => {
  const db = store();
  const run = text => processMessage(db, message(text), options);
  const reply = await run('Receita Serviço R$ 210');
  assert.match(reply.text, /Data do lançamento: 07\/11\/2026 · Proposta às 22:00/);
  assert.match(reply.text, /Toque em Confirmar ou Cancelar/);
  assert.match(await run('2'), /Envie o lançamento completo/);
  assert.match(await run('1'), /Não há lançamento pendente/);
  await run('Receita Serviço R$ 211');
  assert.match(await run('0'), /cancelado/);
  assert.equal(db.writes.length, 0);
  await run('Receita Serviço R$ 212');
  const older = { ...message('1'), timestamp: String(now.getTime() / 1000 - 1) };
  assert.match(await processMessage(db, older, options), /anterior/);
  assert.equal(db.writes.length, 0);
  assert.match(await run('1'), /Registro em 07\/11\/2026 às 22:00/);
  assert.match(await run('1'), /Não há lançamento pendente/);
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].transaction.valor, '212.00');
});
