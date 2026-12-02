# CrewCode

[Read in English](README.md)

CrewCode é um orquestrador de agentes para o OpenCode V2. Ele coordena
implementação e revisão em worktrees Git isoladas, com o Herdr gerenciando
os processos dos workers e o OpenCode gerenciando as sessões.

## Instalação pelo npm

Os comandos abaixo instalam a versão `0.1.0`. Fixe a mesma versão em `plugins`
e no `npx` para tornar atualizações e rollback explícitos.

### Por projeto

Adicione a entrada `plugins` do [exemplo de projeto](examples/project/opencode.jsonc)
ao `opencode.json(c)` do projeto, preservando as entradas existentes. Na raiz
do projeto, execute:

```sh
npx @carlosmms1/crewcode@0.1.0 install-assets
```

### Global

```sh
opencode plugin add @carlosmms1/crewcode@0.1.0
npx @carlosmms1/crewcode@0.1.0 install-assets --global
```

Para configurar o OpenCode manualmente, adicione a entrada do
[exemplo global](examples/global/opencode.jsonc) a
`${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json(c)`.

`install-assets` preserva perfis, skills e referências existentes. O OpenCode
dá precedência às definições do projeto sobre as globais. Executar a CLI com
`npx` não registra o plugin no OpenCode. Para ter o comando `crewcode` no
`PATH`, instale com `npm install --global @carlosmms1/crewcode@0.1.0`.

Consulte [Atualização e rollback](docs/pt-BR/updating.md) antes de trocar de
versão.

O plugin não configura servidores MCP. A reconciliação de panes do Herdr
vem desabilitada. Para ativá-la, configure a entrada do plugin com
`"options": { "herdrReconcile": true }` no escopo desejado. O processo do
servidor OpenCode também precisa de `HERDR_ENV=1` e `HERDR_SOCKET_PATH`.

## Escopo e compatibilidade

Execute `crewcode provision` e `crewcode status` a partir do repositório
orquestrador, ou indique-o com `HARNESS_REPO_DIR`. As ferramentas do OpenCode
usam a localização do plugin. O alvo deve compartilhar o diretório Git comum
desse repositório. Assim, worktrees vinculadas podem ficar em outros caminhos
e repositórios distintos podem reutilizar um `taskId` sem compartilhar estado.

A instalação por projeto e global foi validada com a CLI **OpenCode 2.4.3**,
o SDK **`@opencode/plugin` 2.0.25** e **Node.js 24.22.2**. O smoke com
**Herdr 0.9.5** iniciou um worker real, reutilizou a sessão em um retry e
confirmou o vínculo com OpenCode e Herdr via `status`. Nenhuma outra versão
da CLI do OpenCode é declarada como suportada. A versão `0.1.0` também foi
instalada pelo registro npm nos dois escopos.

## Desenvolvimento

Use Node.js 22.22.1 ou posterior, Git, Bash e a versão do pnpm indicada no
`package.json`. Os testes padrão não exigem conta de provedor nem OpenCode
ou Herdr em execução.

```sh
pnpm install --frozen-lockfile
pnpm check
```

O [guia de contribuição](docs/pt-BR/CONTRIBUTING.md) explica como verificar o
pacote antes da publicação e como preparar fixtures.

## Licença

O CrewCode usa a [licença MIT](LICENSE).
