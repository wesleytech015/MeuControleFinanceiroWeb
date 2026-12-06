const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const test = require('node:test');
const express = require('express');
const { reportHandler } = require('../services/financialReport');

test('MCP consulta o relatório da conta autenticada e rejeita a troca de conta', async t => {
  const app = express();
  let queries = 0;
  const db = {
    async query(sql, params) {
      queries++;
      assert.match(sql, /WHERE usuario_id=\$1 AND data >= \$2::date AND data < \$3::date/);
      assert.deepEqual(params, [7, '2025-12-01', '2026-01-01']);
      return { rows: [{ receitas: '10.10', despesas: '20.25', saldo: '-10.15' }] };
    },
  };
  app.get('/api/relatorios/financeiro', (req, res, next) => {
    if (req.headers.authorization !== 'Bearer teste-local') return res.sendStatus(401);
    req.usuario = { id: 7 };
    next();
  }, reportHandler(db, () => new Date('2026-01-01T01:30:00Z')));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const endpoint = baseUrl + '/api/relatorios/financeiro?periodo=mensal';
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint + '&usuario_id=8', {
    headers: { Authorization: 'Bearer teste-local' },
  })).status, 400);

  const child = spawn(process.execPath, [path.join(__dirname, '../mcp/server.js')], {
    env: { ...process.env, MCP_API_URL: baseUrl, MCP_API_TOKEN: 'teste-local' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  const message = (method, id, params) => ({ jsonrpc: '2.0', method, id, params });
  const name = 'consultar_relatorio_financeiro';
  child.stdin.end([
    message('initialize', 1, { protocolVersion: '2025-11-25', clientInfo: { name: 'teste', version: '1' }, capabilities: {} }),
    message('notifications/initialized'),
    message('tools/list', 2),
    message('tools/call', 3, { name, arguments: { periodo: 'mensal', usuario_id: 8 } }),
    message('tools/call', 4, { name, arguments: { periodo: 'mensal' } }),
  ].map(value => JSON.stringify(value) + '\n').join(''));
  assert.deepEqual(await once(child, 'close'), [0, null]);
  const replies = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(reply => reply.id), [1, 2, 3, 4]);
  assert.equal(replies[0].result.protocolVersion, '2025-11-25');
  assert.equal(replies[1].result.tools[0].annotations.readOnlyHint, true);
  assert.equal(replies[2].error.code, -32602);
  assert.deepEqual(replies[3].result.structuredContent, {
    periodo: 'mensal', inicio: '2025-12-01', fim: '2025-12-31',
    fuso: 'America/Sao_Paulo', moeda: 'BRL', receitas: '10.10', despesas: '20.25', saldo: '-10.15',
  });
  assert.equal(queries, 1);
});
