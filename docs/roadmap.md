# Roadmap para o primeiro release OSS

## 1. Preparar o pacote npm — concluído

- Nome no npm: `@carlosmms1/crewcode`. Executável: `crewcode`. O nome do
  futuro repositório público no GitHub continua `carlosmms1/crewcode`.
- Usar instalação pelo npm como fluxo principal, com versões fixas no
  OpenCode e no `npx`. Usar `pnpm pack` para testar builds ainda não publicados.
- Manter documentação de uso, contribuição, atualização e rollback em inglês
  e pt-BR. Preservar os exemplos mínimos nos dois escopos.

## 2. Traduzir e revisar os assets — concluído

- Os seis perfis, as três skills e os dois templates em `src/` foram
  traduzidos para inglês. Há um único conjunto de prompts canônicos. Manter pt-BR na
  documentação para pessoas, sem registrar cópias dos prompts no OpenCode.
- Preservar IDs dos agentes e skills, modelos, permissões, opções de CLI,
  caminhos, links relativos e valores de contratos consumidos por outras
  instruções. Revisar especialmente as referências entre perfis, skills e
  templates, as fronteiras de aprovação e o comportamento sem integrações.
- Revisar os arquivos a distribuir para excluir histórico privado, credenciais,
  transcrições e dados operacionais. Usar nomes e IDs sintéticos nos exemplos.

## 3. Validar a versão candidata — concluído

- `@carlosmms1/crewcode@0.1.0`: `pnpm check` passou com 103 testes, e o
  `npm publish --dry-run --tag next` produziu a mesma integridade de `npm pack`.
  O bin via `npm exec`, o plugin e os assets em inglês foram verificados em
  um projeto limpo e em dois repositórios com uma instalação global isolada.
- As definições locais prevaleceram. Com adaptadores simulados, o mesmo
  `taskId` gerou registros independentes, e CLI e plugin recusaram alvos
  externos. Nenhum MCP foi ativado, e a reconciliação de panes só observou
  eventos quando habilitada.
- O smoke com Herdr real confirmou `active_validated`, retry com a mesma
  sessão e `status` consistente. Versões verificadas: Node.js `24.22.2`,
  npm `11.19.1`, pnpm `10.30.0`, CLI OpenCode `2.4.3`, SDK
  `@opencode/plugin` `2.0.25` e Herdr `0.9.5`.

## 4. Publicar — concluído

- O repositório privado foi renomeado para `carlosmms1/crewcode-private`. O
  público `carlosmms1/crewcode` foi criado a partir de um snapshot com um único
  commit, sem histórico privado.
- `@carlosmms1/crewcode@0.1.0` foi enviado ao npm por staged publishing e
  aprovado com 2FA. A instalação pelo registro foi validada com `npx`, por
  projeto e com `opencode plugin add`, preservando definições locais.
- `next` e `latest` apontam para `0.1.0`; a tag e o release `v0.1.0` estão no
  GitHub.
- Para releases seguintes, configurar o Trusted Publishing do npm com
  identidade do GitHub Actions, revogar o token de bypass e manter a versão
  anterior disponível para rollback.
