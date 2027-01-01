# DeployCheck

Eu criei o DeployCheck porque eu já subi projeto e só descobri no deploy que faltava uma variável de ambiente, um script start ou a versão do Node declarada. A ferramenta analisa a pasta do projeto antes do deploy e me entrega um relatório no terminal com a gravidade de cada problema, a causa e a correção sugerida.

Eu escrevi a ferramenta em TypeScript para Node, sem dependência de execução. As regras de análise são funções puras que recebem uma fotografia do projeto já lida do disco, e é isso que me permite testar cada regra isolada com o testador nativo do Node.

## O que eu verifico

| Verificação | Gravidade quando falha |
| --- | --- |
| package.json ausente ou inválido | erro |
| Script build ausente | erro |
| Script start ausente | erro |
| Variável usada no código e fora do .env.example | erro |
| Código usa variável de ambiente e não existe .env.example | erro |
| Segredo aparente escrito direto no código | erro |
| Arquivo .env presente e fora do .gitignore | erro |
| README ausente | erro |
| Variável documentada e não usada no código | aviso |
| Valor preenchido em variável sensível do .env.example | aviso |
| Nenhuma rota de health check encontrada | aviso |
| README sem instruções de como rodar | aviso |
| Nenhum CI encontrado | aviso |
| Versão do Node não declarada ou declarada como qualquer uma | aviso |
| Nenhum arquivo de trava de dependências | aviso |
| Script start apontando para arquivo que não existe | erro |
| Porta fixa no código, sem ler a variável PORT | aviso |
| Endereço local fixo no código | aviso |

Quando eu encontro um segredo aparente, eu mostro só o arquivo, a linha e o tipo. Eu nunca imprimo o valor encontrado, porque o relatório não pode virar uma nova cópia do segredo.

## Como eu rodo

Eu instalo as dependências de desenvolvimento, compilo o TypeScript e aponto a CLI para a pasta do projeto que eu quero analisar:

```bash
npm install
npm run build
node dist/cli.js caminho/do/projeto
```

Sem caminho, eu analiso a pasta atual:

```bash
node dist/cli.js
```

## Opções

Eu uso `--strict` quando quero que aviso também conte como falha, o que faz sentido dentro de um pipeline de CI:

```bash
node dist/cli.js caminho/do/projeto --strict
```

Eu uso `--json` quando quero o resultado estruturado para outro script consumir:

```bash
node dist/cli.js caminho/do/projeto --json
```

Quando a análise aponta variável usada e não documentada, eu corrijo só essa parte com `--write-env-example`. Ele cria ou completa o `.env.example` apenas com os nomes que faltam, sem nenhum valor, preservando comentários e linhas que já existiam, e depois analisa o projeto de novo para o relatório já refletir a correção:

```bash
node dist/cli.js caminho/do/projeto --write-env-example
```

Eu gero o relatório em Markdown com `--format markdown`, pronto para colar numa descrição de PR ou numa issue. Os formatos aceitos são `text`, `json` e `markdown`, e `--json` continua funcionando como atalho:

```bash
node dist/cli.js caminho/do/projeto --format markdown
```

Quando uma regra não faz sentido para um projeto específico, eu declaro isso num `deploycheck.config.json` na raiz, em vez de ignorar o relatório inteiro. Eu consigo ignorar regras pelo identificador, mudar a gravidade de uma regra ou desligar uma regra com `off`. Configuração inválida vira erro no relatório e nenhuma regra é aplicada, para eu nunca achar que desliguei algo que continua ativo:

```json
{
  "ignore": ["ci-ausente"],
  "severity": { "health-check-ausente": "erro", "lockfile-ausente": "off" }
}
```

Eu consulto `node dist/cli.js --help` para rever as opções e `node dist/cli.js --version` para ver a versão.

## Códigos de saída

| Código | Significado |
| --- | --- |
| 0 | Nenhum erro encontrado |
| 1 | Erro encontrado, ou aviso encontrado com `--strict` |
| 2 | Uso incorreto, como caminho inexistente ou opção desconhecida |

## Exemplos que eu incluí

Eu deixei dois projetos de exemplo na pasta `examples`. O primeiro tem problemas de propósito e o segundo passa limpo:

```bash
npm run example:problemas
npm run example:ok
```

O exemplo com problemas termina com código de saída 1 e mostra 3 erros e 6 avisos: falta script start, a variável API_KEY é usada e não está documentada, existe um segredo aparente no código, uma variável documentada não é usada, não há health check, o README não explica como rodar, não há CI, a versão do Node não está declarada e falta o arquivo de trava de dependências. O valor de segredo desse exemplo é fictício e existe só para disparar a regra. O exemplo correto termina com código de saída 0.

## Como eu testo

Eu rodo a suíte com um comando só. Ela compila o projeto e executa os testes com o `node:test`, sem framework externo:

```bash
npm test
```

Eu cubro cada regra com uma fotografia de projeto montada à mão, confiro os dois exemplos lendo do disco de verdade e ainda executo a CLI como processo para validar os códigos de saída e a saída em JSON.

## Estrutura que eu escolhi

```text
src/
  types.ts    tipos da fotografia do projeto e dos achados
  rules.ts    regras puras de análise e cálculo do código de saída
  scan.ts     leitura do projeto no disco
  report.ts   montagem dos relatórios de terminal e Markdown
  cli.ts      entrada de linha de comando
  index.ts    exportações públicas
test/
  rules.test.mjs
examples/
  projeto-com-problemas/
  projeto-ok/
```

Eu separei a leitura do disco das regras de propósito. O `scan.ts` é a única parte que toca o sistema de arquivos. O `rules.ts` só recebe dados e devolve achados, então eu consigo testar uma regra nova sem criar pasta temporária nenhuma.

## Limites que eu reconheço

Eu faço uma análise estática e simples. Eu reconheço os padrões mais comuns de leitura de variável de ambiente em JavaScript, TypeScript e Python, mas uma leitura montada de forma indireta pode passar despercebida. Eu procuro a rota de health check pelo caminho `/health`, `/healthz` ou `/healthcheck` no código, então um comentário citando esse caminho pode me enganar. Eu trato segredo aparente por padrão de texto, o que pode gerar falso positivo em valor de teste e falso negativo em formato que eu não conheço. Eu uso o DeployCheck como uma conferência rápida antes do deploy, e não como substituto de revisão de código nem de ferramenta dedicada de varredura de segredos.
