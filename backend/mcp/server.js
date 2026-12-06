const readline = require('node:readline');
const { periods } = require('../services/financialReport');

const version = '2025-11-25';
const tool = {
  name: 'consultar_relatorio_financeiro',
  description: 'Consulta receitas, despesas e saldo das movimentações da conta autenticada, até hoje.',
  inputSchema: {
    type: 'object',
    properties: { periodo: { type: 'string', enum: periods } },
    required: ['periodo'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

function createReportClient(baseUrl, token) {
  const url = new URL(baseUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
    || url.username || url.password || url.search || url.hash || !token?.trim()) {
    throw new Error('Configuração inválida.');
  }

  return async periodo => {
    const endpoint = new URL('/api/relatorios/financeiro', url);
    endpoint.searchParams.set('periodo', periodo);
    const response = await fetch(endpoint, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Consulta indisponível.');
    return response.json();
  };
}

async function serve(input, output, report) {
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let initialized = false;
  let ready = false;

  for await (const line of lines) {
    const send = (id, body) => output.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
    const error = (id, code, message) => send(id, { error: { code, message } });
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      error(null, -32700, 'JSON inválido.');
      continue;
    }

    const { id, method, params } = request ?? {};
    const validId = typeof id === 'string' || Number.isSafeInteger(id);
    if (request?.jsonrpc !== '2.0' || typeof method !== 'string' || (id !== undefined && !validId)) {
      error(validId ? id : null, -32600, 'Requisição inválida.');
      continue;
    }
    if (id === undefined) {
      if (method === 'notifications/initialized' && initialized) ready = true;
      continue;
    }

    if (method === 'initialize' && !initialized
      && typeof params?.protocolVersion === 'string' && params.clientInfo && params.capabilities) {
      initialized = true;
      const protocolVersion = params.protocolVersion === '2025-06-18' ? params.protocolVersion : version;
      send(id, { result: { protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'meu-controle-financeiro', version: '1.0.0' } } });
    } else if (method === 'ping') {
      send(id, { result: {} });
    } else if (!ready) {
      error(id, -32600, 'Inicialize a conexão MCP.');
    } else if (method === 'tools/list') {
      send(id, { result: { tools: [tool] } });
    } else if (method === 'tools/call') {
      const args = params?.arguments;
      if (params?.name !== tool.name || !periods.includes(args?.periodo) || Object.keys(args).length !== 1) {
        error(id, -32602, 'Ferramenta ou argumentos inválidos.');
        continue;
      }
      try {
        const result = await report(args.periodo);
        send(id, { result: { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] } });
      } catch {
        send(id, { result: { isError: true, content: [{ type: 'text',
          text: 'Não foi possível consultar o relatório. Verifique a sessão e a disponibilidade da API.' }] } });
      }
    } else {
      error(id, -32601, 'Método desconhecido.');
    }
  }
}

if (require.main === module) {
  Promise.resolve().then(() => {
    const report = createReportClient(process.env.MCP_API_URL, process.env.MCP_API_TOKEN);
    return serve(process.stdin, process.stdout, report);
  }).catch(() => {
    console.error('Falha no servidor MCP. Verifique MCP_API_URL e MCP_API_TOKEN.');
    process.exitCode = 1;
  });
}

module.exports = { serve, createReportClient };
