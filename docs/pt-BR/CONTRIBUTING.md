# Como contribuir com o CrewCode

[Read in English](../../CONTRIBUTING.md)

Use Node.js 22.22.1 ou posterior, Git, Bash e a versão do pnpm indicada no `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm check
```

Os testes padrão usam repositórios temporários e simulam OpenCode e Herdr,
sem exigir contas ou credenciais. Para rodar apenas uma suíte, use, por
exemplo, `node --test tests/tooling/harness-core.test.mjs`.

Para mudanças de empacotamento ou carregamento, rode `npm publish --dry-run`
para verificar o processo e o conteúdo do pacote. Depois, gere um artefato com
`pnpm pack` e instale-o em um projeto novo. Para testar uma versão ainda não
publicada, aponte o OpenCode para `./node_modules/@carlosmms1/crewcode` a
partir do arquivo de configuração na raiz. Para um teste global, use o
caminho absoluto do pacote, um prefixo npm temporário e um `XDG_CONFIG_HOME`
isolado. Confira se as definições locais prevalecem e se `provision` e
`status` permanecem no repositório atual. Mudanças na inicialização de workers
ou nas versões suportadas exigem um smoke com Herdr real. Informe as versões
exatas e os resultados no PR.

Use nomes, IDs e worktrees sintéticos nos exemplos e fixtures e adote
`example.invalid` para domínios fictícios. Não inclua histórico de repositórios
privados, credenciais, transcrições de sessões ou registros operacionais reais.

O inglês é o idioma principal dos perfis de agentes, skills e referências.
Mantenha a documentação de uso em inglês e português do Brasil sincronizada.
Preserve IDs de agentes e skills, chaves de configuração e opções da CLI
entre os idiomas.
