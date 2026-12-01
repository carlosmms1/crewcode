# Atualização e rollback do CrewCode

[Read in English](../updating.md)

Anote as versões atuais do CrewCode e do OpenCode e aguarde o fim dos
provisionamentos em andamento. Guarde uma cópia do `opencode.json(c)` e das
customizações dos agentes e das skills. Se precisar de um backup do estado,
copie o diretório `harness/` sem gravações em andamento, abaixo do caminho
retornado por `git rev-parse --path-format=absolute --git-common-dir`.

## Atualizar

No mesmo escopo, ajuste a entrada existente em `plugins` para
`@carlosmms1/crewcode@<nova-versão>`. Defina `NEW_VERSION` com essa mesma
versão e atualize os assets:

```sh
# A partir da raiz do projeto
npx --yes "@carlosmms1/crewcode@$NEW_VERSION" install-assets

# Ou para instalação global
npx --yes "@carlosmms1/crewcode@$NEW_VERSION" install-assets --global
```

`install-assets` só adiciona arquivos ausentes. Para atualizar um agente, uma
skill ou uma referência já instalada, compare com a cópia em `src/agents/`
ou `src/skills/` no pacote e incorpore as mudanças desejadas. Se a CLI estiver
instalada separadamente, use `npm install --global "@carlosmms1/crewcode@$NEW_VERSION"`.

Execute `/reload` no OpenCode e, a partir do repositório orquestrador,
consulte um `taskId` conhecido com
`npx "@carlosmms1/crewcode@$NEW_VERSION" status --task-id <id-existente>`.
Essa consulta é somente leitura. Se não houver registros ativos, confira o
carregamento do plugin e faça um smoke em uma worktree descartável.

## Reverter

1. Aguarde o fim dos provisionamentos em andamento e restaure a versão anterior
   na entrada `plugins`. Se a CLI tiver sido instalada separadamente, reinstale
   a versão anterior com o mesmo comando `npm install --global`, usando `"$OLD_VERSION"`.
2. Reverta as mudanças de configuração e de assets feitas durante a atualização,
   preservando as customizações locais. Trocar a versão do pacote não desfaz
   arquivos copiados por `install-assets`.
3. Execute `/reload` e confira um `taskId` conhecido com a CLI da versão anterior.
   Preserve o diretório `harness/` atual. Restaurar um backup antigo pode ocultar
   sessões criadas depois dele; use o backup para recuperação somente após
   reconciliá-lo com as sessões existentes.
