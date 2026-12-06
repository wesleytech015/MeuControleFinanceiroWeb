# Proposta: vínculo de WhatsApp por código recebido

## Fluxo desejado

1. A pessoa autenticada informa o número com DDI e DDD no aplicativo.
2. A API cria uma solicitação temporária e envia um código de quatro dígitos ao número informado, usando um modelo de autenticação da conta WhatsApp Business.
3. A pessoa digita o código no aplicativo. A API valida a solicitação associada à sua conta e ao telefone e, somente em caso de sucesso, confirma o vínculo.
4. O aplicativo consulta o estado do vínculo. Os lançamentos enviados depois pelo WhatsApp continuam exigindo confirmação antes da gravação.

## Dependências e implantação

- Confirmar na Meta um modelo de autenticação aprovado, seu nome, idioma e formato de parâmetros; utilizar o número, Phone Number ID e token da mesma conta.
- A API precisa de um emissor de mensagens de modelo. O emissor de texto existente não comprova que um código possa ser enviado em uma conversa ainda não iniciada.
- Criar migração PostgreSQL revisada para solicitações e limites persistentes; aplicá-la explicitamente no banco correto antes de ativar a função. Não executar migrações automaticamente no deploy.
- Implantar a API compatível antes de habilitar a nova tela. Preservar o vínculo atual durante a transição para não interromper versões existentes do app.
- Validar entrega em conta e número de teste autorizados; o aceite da Graph API não é prova de entrega.

## Contrato proposto para revisão

- `POST /api/whatsapp/vinculo/codigo`: autenticado; recebe `{ numero }` e retorna somente duração e orientação genérica. Não retornar o código ao aplicativo nem registrá-lo em logs.
- `POST /api/whatsapp/vinculo/confirmar`: autenticado; recebe `{ codigo }` como string de quatro dígitos, incluindo zeros iniciais. Só confirma a solicitação pendente da conta autenticada.
- `GET /api/whatsapp/vinculo` e a desvinculação mantêm os contratos existentes.
- Mensagens de falha não revelam se um telefone já pertence a outra conta; indisponibilidade de envio deve ser tratada sem expor detalhes ou credenciais da Meta.

## Requisitos de segurança

- Gerar códigos com aleatoriedade criptográfica; armazenar somente um verificador resistente a enumeração offline, protegido por segredo exclusivo do servidor, com separação por solicitação.
- Limitar tentativas de confirmação e geração de códigos por conta e por número, com limites persistentes entre instâncias e reinícios. Reenvio não pode renovar indefinidamente o orçamento de tentativas.
- Limitar a validade; invalidar o código após uso, bloqueio, expiração ou substituição. Validar e consumir atomicamente sob concorrência.
- Garantir que um número não seja vinculado a duas contas e não substituir ou remover um vínculo existente sem confirmação explícita e regras de propriedade.
- Tratar falha, atraso e repetição de envio de forma que um código inválido não seja aceito nem uma repetição cause vínculo duplicado.
- Não expor códigos, tokens, números completos ou payloads em logs; não colocar segredos nas variáveis públicas do Expo.

## Validação necessária

Cobrir confirmação correta e incorreta, zeros iniciais, expiração, uso único, limite de tentativas, reenvio, concorrência, duplicidade de número, isolamento entre contas e falhas da Meta e do banco. Executar testes com PostgreSQL real em ambiente descartável e, depois da configuração autorizada, homologar a entrega e confirmação no WhatsApp com dados de teste.
