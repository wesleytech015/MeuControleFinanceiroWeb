# MCP do Meu Controle Financeiro

O servidor MCP oferece a ferramenta de leitura `consultar_relatorio_financeiro`. Ela retorna receitas, despesas e saldo das movimentações em BRL para o período diário, semanal, mensal ou anual até a data atual em `America/Sao_Paulo`. A semana começa na segunda-feira. Os valores são devolvidos como texto decimal para preservar os centavos.

## Configuração

1. Inicie o backend e obtenha o JWT da sua conta pelo fluxo normal de login.
2. No cliente MCP, configure um servidor local do tipo `stdio` com o comando `node` e o caminho absoluto de `backend/mcp/server.js` como argumento.
3. Configure `MCP_API_URL` com o endereço base do backend e `MCP_API_TOKEN` com o JWT, sem o prefixo `Bearer`. Use HTTPS para servidores remotos. HTTP é aceito em localhost.
4. Use o armazenamento de segredos do seu cliente para o token e atualize-o após a expiração da sessão.

Exemplo de chamada da ferramenta para “quanto gastei este mês?”

```json
{ "name": "consultar_relatorio_financeiro", "arguments": { "periodo": "mensal" } }
```

O processo MCP chama `GET /api/relatorios/financeiro?periodo=mensal`. O backend valida o JWT e a versão da sessão, extrai o ID da conta autenticada e filtra a consulta por esse ID. O bot do WhatsApp e a rota de relatórios usam a mesma consulta de totais. O bot continua recebendo mensagens pelo webhook da Meta.
