#!/usr/bin/env node
import { existsSync, statSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { analyzeProject, buildEnvExample, exitCodeFor, extractEnvUsed } from "./rules";
import { formatReport } from "./report";
import { scanProject } from "./scan";

const HELP = `DeployCheck: análise do projeto antes do deploy

Uso:
  deploycheck [caminho] [opções]

Argumentos:
  caminho          Pasta do projeto a analisar. O padrão é a pasta atual.

Opções:
  --strict         Trata aviso como falha no código de saída.
  --json           Imprime o resultado em JSON, para usar em script ou CI.
  --write-env-example
                   Cria ou completa o .env.example só com os nomes das
                   variáveis usadas e ainda não documentadas, sem valores.
  --help, -h       Mostra esta ajuda.
  --version, -v    Mostra a versão.

Códigos de saída:
  0  Nenhum erro encontrado.
  1  Erro encontrado, ou aviso encontrado com --strict.
  2  Uso incorreto, como caminho inexistente ou opção desconhecida.`;

function main(argv: string[]): number {
  const args = argv.slice(2);
  let projectPath = ".";
  let strict = false;
  let json = false;
  let writeEnvExample = false;

  for (const arg of args) {
    if (arg === "--strict") {
      strict = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--write-env-example") {
      writeEnvExample = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(HELP);
      return 0;
    } else if (arg === "--version" || arg === "-v") {
      console.log("deploycheck 0.1.0");
      return 0;
    } else if (arg.startsWith("-")) {
      console.error(`Opção desconhecida: ${arg}`);
      console.error("Rode deploycheck --help para ver as opções.");
      return 2;
    } else {
      projectPath = arg;
    }
  }

  const root = resolve(projectPath);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`Caminho não encontrado ou não é uma pasta: ${projectPath}`);
    return 2;
  }

  let snapshot = scanProject(root);
  let envExampleAdded: string[] = [];
  if (writeEnvExample) {
    const update = buildEnvExample(snapshot.envExampleContent, extractEnvUsed(snapshot.sourceFiles));
    envExampleAdded = update.added;
    if (update.added.length > 0) {
      writeFileSync(join(root, ".env.example"), update.content, "utf8");
      snapshot = scanProject(root);
    }
  }
  const result = analyzeProject(snapshot);
  const code = exitCodeFor(result, strict);

  if (json) {
    console.log(
      JSON.stringify(
        {
          projectPath: root,
          strict,
          exitCode: code,
          summary: { errors: result.errors, warnings: result.warnings, infos: result.infos },
          findings: result.findings,
          envExampleAdded,
        },
        null,
        2
      )
    );
  } else {
    const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
    if (writeEnvExample) {
      console.log(
        envExampleAdded.length > 0
          ? `.env.example atualizado com: ${envExampleAdded.join(", ")}`
          : ".env.example já documentava todas as variáveis usadas."
      );
      console.log("");
    }
    console.log(formatReport(result, { projectPath: root, strict, useColor }));
  }

  return code;
}

process.exitCode = main(process.argv);
