const { randomBytes } = require('node:crypto');
const { HELP, parseCommand, money, draftReply, localTime, DRAFT_TTL_MS, DRAFT_MENU } = require('./commands');
const { continuation } = require('../assistant/context');

// O repositório executa este manipulador na mesma transação que registra a mensagem recebida.
// A instância da função não armazena tokens de login nem o estado da conversa.
async function processMessage(store, message, { now = new Date(), timeZone = 'America/Sao_Paulo', assistant = null, aiProvider = 'gemini', confirmationCode = () => randomBytes(6).toString('hex') } = {}) {
  const providerName = aiProvider === 'qwen' ? 'Alibaba Cloud Qwen' : 'Google Gemini';
  const timestamp = Number(message.timestamp) * 1000;
  if (!Number.isFinite(timestamp) || timestamp > now.getTime() + 60000 || timestamp < now.getTime() - 15 * 60000) {
    return await store.account(message.from) ? 'Esta mensagem é antiga. Envie o comando novamente.' : null;
  }
  let command;
  let account;
  const menuOption = typeof message.text === 'string' && /^[012]$/.test(message.text.trim()) ? message.text.trim() : null;
  try { command = message.action ?? (menuOption === null ? parseCommand(message.text, now, timeZone) : { kind: 'menu' }); }
  catch (error) {
    account = await store.account(message.from);
    if (!account) return null;
    if (typeof message.text === 'string' && /^(confirmar|sim)$/i.test(message.text.trim())) {
      return `Digite: ${DRAFT_MENU}.`;
    }
    if (typeof message.text !== 'string' || message.text.length > 600) return HELP;
    if (error.message !== HELP && /^(receita|despesa)\b/i.test(message.text.trim())) return error.message;
    if (/^ia (ativar|desativar)$/i.test(message.text.trim())) command = { kind: message.text.trim().toLowerCase() };
    else if (assistant && !/^(vincular|confirmar|sim)\b/i.test(message.text.trim()) && !/^(despesa|receita|compra|gastei|recebi)\s+(?:R\$\s*)?[-\d]/i.test(message.text.trim())) command = { kind: 'free' };
    else return error.message;
  }
  if (command.kind === 'link') {
    const linked = await store.link(message.from, command.code);
    if (linked && assistant) {
      const account = await store.account(message.from);
      if (account) await store.setAiConsent(account.usuario_id, false);
    }
    if (linked) return 'Pronto! Seu WhatsApp está vinculado. Envie Ajuda para ver o que posso fazer.';
    return await store.account(message.from) ? 'Esse código não está válido. Gere outro no aplicativo.' : null;
  }
  account ??= await store.account(message.from);
  if (!account) return null;
  if (command.kind === 'ia ativar' || command.kind === 'ia desativar') {
    if (!assistant && command.kind !== 'ia desativar') return 'A IA não está habilitada neste ambiente. Os comandos de receita e despesa continuam disponíveis.';
    const enabled = command.kind === 'ia ativar';
    await store.setAiConsent(account.usuario_id, enabled);
    return enabled ? `IA ativada. Mensagens livres serão enviadas ao ${providerName}. Não envie dados sensíveis. Use ia desativar para interromper. Toda gravação ainda exige confirmação.` : `IA desativada. Mensagens livres não serão enviadas ao ${providerName}.`;
  }
  if (command.kind === 'ajuda') return HELP + ' Para consultar um período, envie relatório diário, semanal, mensal ou anual.' + ` IA opcional: ia ativar autoriza enviar mensagens livres ao ${providerName}; ia desativar interrompe.`;
  if (command.kind === 'cancelar') {
    await store.clearDraft(account.usuario_id);
    if (store.clearConversation) await store.clearConversation(account.usuario_id);
    return 'Tudo certo, o lançamento foi cancelado.';
  }
  if (command.kind === 'resumo') {
    const totals = await store.totals(account.usuario_id);
    return `Todo o período: receitas ${money(totals.receitas)}; despesas ${money(totals.despesas)}; saldo das movimentações ${money(totals.saldo)}. Não representa saldo bancário.`;
  }
  if (command.kind === 'report') {
    const { period, frequency } = command;
    const labels = { diario: 'diário', semanal: 'semanal', mensal: 'mensal', anual: 'anual' };
    const totals = await store.totals(account.usuario_id, period);
    const displayDate = date => date.split('-').reverse().join('/');
    const range = period.start === period.through ? displayDate(period.start)
      : `${displayDate(period.start)} a ${displayDate(period.through)}`;
    return `Relatório ${labels[frequency]} · ${range}\nReceitas: ${money(totals.receitas)}\nDespesas: ${money(totals.despesas)}\nSaldo das movimentações: ${money(totals.saldo)}`;
  }
  if (command.kind === 'weekly_expenses') {
    const total = await store.weeklyExpenses(account.usuario_id, command.period);
    const displayDate = date => date.split('-').reverse().join('/');
    return `Você gastou ${money(total)} em despesas cadastradas nesta semana, de ${displayDate(command.period.start)} a ${displayDate(command.period.through)} (segunda-feira até hoje, fuso ${timeZone}). Somente lançamentos confirmados; receitas e datas futuras não entram no total.`;
  }
  const pending = await store.draft(account.usuario_id);
  const activePending = pending && new Date(pending.expires_at) > now ? pending : null;
  if (command.kind === 'menu') {
    if (!activePending) return 'Não há lançamento pendente. Envie uma receita ou despesa para começar.';
    const proposedAt = new Date(activePending.expires_at).getTime() - DRAFT_TTL_MS;
    if (timestamp < Math.floor(proposedAt / 1000) * 1000) return 'Esta resposta é anterior à proposta atual. Use o menu da última proposta.';
    if (menuOption !== '1') {
      await store.clearDraft(account.usuario_id);
      if (store.clearConversation) await store.clearConversation(account.usuario_id);
      return menuOption === '2'
        ? 'Envie o lançamento completo com a correção. Criarei uma nova proposta para você conferir.'
        : 'Tudo certo, o lançamento foi cancelado.';
    }
  }
  if (command.kind === 'cancel') {
    if (!activePending || pending.code !== command.code) return 'Esta proposta já foi resolvida ou expirou.';
    await store.clearDraft(account.usuario_id);
    if (store.clearConversation) await store.clearConversation(account.usuario_id);
    return 'Tudo certo, o lançamento foi cancelado.';
  }
  if (command.kind === 'confirm' || menuOption === '1') {
    if (!activePending || (command.kind === 'confirm' && pending.code !== command.code)) return 'Confirmação inválida ou expirada. Envie o lançamento novamente.';
    await store.save(account.usuario_id, pending.transaction);
    await store.clearDraft(account.usuario_id);
    if (store.clearConversation) await store.clearConversation(account.usuario_id);
    const date = pending.transaction.data.split('-').reverse().join('/');
    const registeredDate = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'short' }).format(now);
    return `✅ ${pending.transaction.tipo === 'receita' ? 'Receita' : 'Despesa'} cadastrada: ${pending.transaction.descricao} · ${money(pending.transaction.valor)}.\nData do lançamento: ${date} · Registro em ${registeredDate} às ${localTime(now, timeZone)}.`;
  }
  const correcting = !!activePending && command.kind === 'free' && continuation(message.text);
  let remember = false;
  if (activePending && !correcting) return 'Já existe um lançamento pendente. Use os botões da última proposta ou digite 2 para alterar.';
  if (command.kind === 'free') {
    if (!await store.aiConsent(account.usuario_id)) return `A IA é opcional. ia ativar autoriza enviar mensagens livres ao ${providerName}. Não envie dados sensíveis. Comandos estruturados continuam disponíveis.`;
    if (!await store.consumeAiBudget(account.usuario_id)) return 'Limite da IA atingido nesta hora. Use receita, despesa ou resumo; tente a IA mais tarde.';
    try {
      const history = store.recentConversation ? await store.recentConversation(account.usuario_id) : [];
      const result = await assistant(message.text, { now, timeZone, history, pending: correcting ? activePending.transaction : null });
      if (result.kind === 'reply') {
        if (result.remember !== false && store.appendConversation) await store.appendConversation(account.usuario_id, message.text, result.text);
        return result.text;
      }
      if (result.kind !== 'draft') return HELP;
      // O provedor não pode criar comandos de confirmação nem salvar dados diretamente.
      command = result;
      remember = true;
    } catch { return 'Assistente indisponível. Nada foi gravado. Use os comandos de receita/despesa ou tente mais tarde.'; }
  }
  const code = confirmationCode();
  await store.setDraft(account.usuario_id, command.transaction, code, new Date(now.getTime() + DRAFT_TTL_MS));
  const reply = (correcting ? 'Proposta atualizada. Confira os novos dados.\n' : '') + draftReply(command.transaction, now, timeZone);
  if (remember && store.appendConversation) await store.appendConversation(account.usuario_id, message.text, reply);
  return { text: reply, code };
}
module.exports = { processMessage };
