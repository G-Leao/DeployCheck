#!/usr/bin/env node
import { existsSync, statSync } from "fs";
import { resolve } from "path";
import { analyzeProject, exitCodeFor } from "./rules";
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

  for (const arg of args) {
    if (arg === "--strict") {
      strict = true;
    } else if (arg === "--json") {
      json = true;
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

  const result = analyzeProject(scanProject(root));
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
        },
        null,
        2
      )
    );
  } else {
    const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
    console.log(formatReport(result, { projectPath: root, strict, useColor }));
  }

  return code;
}

process.exitCode = main(process.argv);
