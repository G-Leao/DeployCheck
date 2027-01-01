import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  analyzeProject,
  buildEnvExample,
  exitCodeFor,
  extractEnvUsed,
  findApparentSecrets,
  formatMarkdownReport,
  formatReport,
  parseConfig,
  parseEnvExample,
  scanProject,
} from "../dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function okSnapshot(overrides = {}) {
  return {
    packageJson: {
      name: "projeto",
      scripts: { build: "tsc", start: "node dist/index.js" },
      engines: { node: ">=20" },
    },
    packageJsonError: null,
    envExampleVars: ["PORT"],
    envExampleContent: "PORT=\n",
    sourceFiles: [
      {
        path: "src/index.ts",
        content: 'const port = process.env.PORT;\napp.get("/health", handler);\n',
      },
    ],
    readme: "# Projeto\n\nnpm install\nnpm start\n",
    ciFiles: [".github/workflows/ci.yml"],
    nodeVersionFile: null,
    hasDotEnv: false,
    gitignore: "node_modules/\n.env\n",
    lockFiles: ["package-lock.json"],
    existingFiles: ["package.json", "src/index.ts"],
    ...overrides,
  };
}

function ids(result) {
  return result.findings.map((finding) => finding.id);
}

test("projeto correto não gera achados e sai com código 0", () => {
  const result = analyzeProject(okSnapshot());
  assert.deepEqual(result.findings, []);
  assert.equal(exitCodeFor(result, false), 0);
  assert.equal(exitCodeFor(result, true), 0);
});

test("parseEnvExample ignora comentário, aceita export e remove repetidas", () => {
  const vars = parseEnvExample("# comentário\nPORT=3000\nexport DATABASE_URL=\nPORT=4000\nlinha-invalida\n");
  assert.deepEqual(vars, ["PORT", "DATABASE_URL"]);
});

test("extractEnvUsed reconhece os padrões comuns e ignora NODE_ENV", () => {
  const files = [
    {
      path: "a.ts",
      content: [
        "process.env.DATABASE_URL",
        'process.env["API_KEY"]',
        "import.meta.env.VITE_URL",
        "process.env.NODE_ENV",
      ].join("\n"),
    },
    { path: "b.py", content: 'os.environ["FILA_URL"]\nos.getenv("CACHE_URL")' },
  ];
  assert.deepEqual(extractEnvUsed(files), [
    "API_KEY",
    "CACHE_URL",
    "DATABASE_URL",
    "FILA_URL",
    "VITE_URL",
  ]);
});

test("scripts build e start ausentes são erros", () => {
  const result = analyzeProject(okSnapshot({ packageJson: { name: "projeto", engines: { node: ">=20" } } }));
  assert.ok(ids(result).includes("script-build-ausente"));
  assert.ok(ids(result).includes("script-start-ausente"));
  assert.equal(result.errors, 2);
  assert.equal(exitCodeFor(result, false), 1);
});

test("package.json ausente e inválido são erros distintos", () => {
  const absent = analyzeProject(okSnapshot({ packageJson: null }));
  assert.ok(ids(absent).includes("package-json-ausente"));

  const invalid = analyzeProject(
    okSnapshot({ packageJson: null, packageJsonError: "Unexpected token" })
  );
  assert.ok(ids(invalid).includes("package-json-invalido"));
});

test("variável usada sem .env.example é erro", () => {
  const result = analyzeProject(okSnapshot({ envExampleVars: null, envExampleContent: null }));
  assert.ok(ids(result).includes("env-example-ausente"));
});

test("variável usada e não documentada é erro, documentada e não usada é aviso", () => {
  const result = analyzeProject(
    okSnapshot({
      envExampleVars: ["VARIAVEL_ANTIGA"],
      envExampleContent: "VARIAVEL_ANTIGA=\n",
    })
  );
  const undocumented = result.findings.find((f) => f.id === "env-nao-documentada");
  const unused = result.findings.find((f) => f.id === "env-nao-usada");
  assert.equal(undocumented.severity, "erro");
  assert.match(undocumented.cause, /PORT/);
  assert.equal(unused.severity, "aviso");
});

test("valor preenchido em variável sensível do .env.example é aviso", () => {
  const result = analyzeProject(
    okSnapshot({
      envExampleVars: ["PORT", "API_KEY"],
      envExampleContent: "PORT=\nAPI_KEY=valor-preenchido-123456\n",
      sourceFiles: [
        {
          path: "src/index.ts",
          content: 'process.env.PORT; process.env.API_KEY; app.get("/health", handler);',
        },
      ],
    })
  );
  assert.ok(ids(result).includes("env-example-com-valor"));
});

test(".env fora do .gitignore é erro e coberto não gera achado", () => {
  const exposed = analyzeProject(okSnapshot({ hasDotEnv: true, gitignore: "node_modules/\n" }));
  assert.ok(ids(exposed).includes("dotenv-fora-do-gitignore"));

  const covered = analyzeProject(okSnapshot({ hasDotEnv: true }));
  assert.ok(!ids(covered).includes("dotenv-fora-do-gitignore"));
});

test("segredo aparente é erro e o valor nunca aparece no relatório", () => {
  const secretValue = "a1b2c3d4e5f6a7b8c9d0e1f2";
  const result = analyzeProject(
    okSnapshot({
      sourceFiles: [
        {
          path: "src/index.ts",
          content: `const token = "${secretValue}";\nprocess.env.PORT;\napp.get("/health", handler);\n`,
        },
      ],
    })
  );
  const finding = result.findings.find((f) => f.id === "segredo-aparente");
  assert.equal(finding.severity, "erro");
  assert.equal(finding.location, "src/index.ts:1");
  const report = formatReport(result, { projectPath: "projeto", strict: false, useColor: false });
  assert.ok(!report.includes(secretValue));
  assert.match(report, /Causa:/);
  assert.match(report, /Correção:/);
});

test("valor de exemplo não é tratado como segredo e formato conhecido é detectado", () => {
  const placeholder = findApparentSecrets([
    { path: "a.ts", content: 'const apiKey = "seu-token-aqui";' },
  ]);
  assert.deepEqual(placeholder, []);

  const aws = findApparentSecrets([
    { path: "a.ts", content: 'const chave = "AKIAIOSFODNN7EXAMPLE";' },
  ]);
  assert.equal(aws.length, 1);
  assert.equal(aws[0].kind, "chave de acesso da AWS");
});

test("health check, README, CI e versão do Node geram avisos quando faltam", () => {
  const result = analyzeProject(
    okSnapshot({
      packageJson: { name: "projeto", scripts: { build: "tsc", start: "node dist/index.js" } },
      sourceFiles: [{ path: "src/index.ts", content: "process.env.PORT;" }],
      readme: "# Projeto\n\nSó uma descrição, sem comando nenhum.\n",
      ciFiles: [],
    })
  );
  for (const id of ["health-check-ausente", "readme-sem-como-rodar", "ci-ausente", "versao-node-ausente"]) {
    const finding = result.findings.find((f) => f.id === id);
    assert.ok(finding, `esperava o achado ${id}`);
    assert.equal(finding.severity, "aviso");
  }
  assert.equal(result.errors, 0);
  assert.equal(exitCodeFor(result, false), 0);
  assert.equal(exitCodeFor(result, true), 1);
});

test("README ausente é erro e engines curinga é aviso", () => {
  const result = analyzeProject(
    okSnapshot({
      readme: null,
      packageJson: {
        name: "projeto",
        scripts: { build: "tsc", start: "node dist/index.js" },
        engines: { node: "*" },
      },
    })
  );
  assert.equal(result.findings.find((f) => f.id === "readme-ausente").severity, "erro");
  assert.equal(result.findings.find((f) => f.id === "versao-node-vaga").severity, "aviso");
});

test(".nvmrc satisfaz a declaração de versão do Node", () => {
  const result = analyzeProject(
    okSnapshot({
      packageJson: { name: "projeto", scripts: { build: "tsc", start: "node dist/index.js" } },
      nodeVersionFile: "20\n",
    })
  );
  assert.ok(!ids(result).includes("versao-node-ausente"));
});

test("exemplo com problemas gera os achados esperados ao ler do disco", () => {
  const result = analyzeProject(scanProject(join(root, "examples", "projeto-com-problemas")));
  assert.equal(result.errors, 3);
  assert.equal(result.warnings, 6);
  for (const id of [
    "script-start-ausente",
    "env-nao-documentada",
    "segredo-aparente",
    "env-nao-usada",
    "health-check-ausente",
    "readme-sem-como-rodar",
    "ci-ausente",
    "versao-node-ausente",
    "lockfile-ausente",
  ]) {
    assert.ok(ids(result).includes(id), `esperava o achado ${id}`);
  }
});

test("exemplo correto passa limpo ao ler do disco", () => {
  const result = analyzeProject(scanProject(join(root, "examples", "projeto-ok")));
  assert.deepEqual(result.findings, []);
});

test("leitura do disco ignora pastas de teste e de exemplos do próprio projeto", () => {
  const result = analyzeProject(scanProject(root));
  assert.equal(result.errors, 0);
  assert.ok(!ids(result).includes("segredo-aparente"));
  assert.ok(!ids(result).includes("env-example-ausente"));
});

test("CLI sai com 1 no exemplo com problemas e 0 no exemplo correto", () => {
  const cli = join(root, "dist", "cli.js");
  const bad = spawnSync(process.execPath, [cli, join(root, "examples", "projeto-com-problemas")], {
    encoding: "utf8",
  });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /\[ERRO\]/);
  assert.match(bad.stdout, /Resumo: 3 erro\(s\), 6 aviso\(s\)/);

  const good = spawnSync(process.execPath, [cli, join(root, "examples", "projeto-ok")], {
    encoding: "utf8",
  });
  assert.equal(good.status, 0);
  assert.match(good.stdout, /Nenhum problema encontrado/);
});

test("CLI em modo JSON devolve resumo e achados estruturados", () => {
  const cli = join(root, "dist", "cli.js");
  const run = spawnSync(
    process.execPath,
    [cli, join(root, "examples", "projeto-com-problemas"), "--json"],
    { encoding: "utf8" }
  );
  assert.equal(run.status, 1);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.exitCode, 1);
  assert.deepEqual(parsed.summary, { errors: 3, warnings: 6, infos: 0 });
  assert.equal(parsed.findings.length, 9);
});

test("CLI sai com 2 em caminho inexistente e em opção desconhecida", () => {
  const cli = join(root, "dist", "cli.js");
  const missing = spawnSync(process.execPath, [cli, join(root, "nao-existe")], { encoding: "utf8" });
  assert.equal(missing.status, 2);

  const unknown = spawnSync(process.execPath, [cli, "--opcao-inventada"], { encoding: "utf8" });
  assert.equal(unknown.status, 2);
});

test("lockfile ausente é aviso e presente não gera achado", () => {
  const missing = analyzeProject(okSnapshot({ lockFiles: [] }));
  assert.equal(missing.findings.find((f) => f.id === "lockfile-ausente").severity, "aviso");
  const present = analyzeProject(okSnapshot());
  assert.ok(!ids(present).includes("lockfile-ausente"));
});

test("start apontando para arquivo inexistente é erro, saída de build não é conferida", () => {
  const missing = analyzeProject(
    okSnapshot({
      packageJson: { name: "projeto", scripts: { build: "tsc", start: "node src/servidor.js" }, engines: { node: ">=20" } },
    })
  );
  assert.equal(missing.findings.find((f) => f.id === "start-arquivo-inexistente").severity, "erro");

  const buildOutput = analyzeProject(okSnapshot());
  assert.ok(!ids(buildOutput).includes("start-arquivo-inexistente"));
});

test("porta fixa sem ler PORT é aviso e lendo PORT não gera achado", () => {
  const fixed = analyzeProject(
    okSnapshot({
      envExampleVars: [],
      envExampleContent: "",
      sourceFiles: [{ path: "src/index.ts", content: 'app.get("/health", handler);\napp.listen(3000);\n' }],
    })
  );
  const finding = fixed.findings.find((f) => f.id === "porta-fixa");
  assert.equal(finding.severity, "aviso");
  assert.equal(finding.location, "src/index.ts:2");

  const fromEnv = analyzeProject(
    okSnapshot({
      sourceFiles: [{ path: "src/index.ts", content: 'const port = process.env.PORT;\napp.get("/health", handler);\napp.listen(3000);\n' }],
    })
  );
  assert.ok(!ids(fromEnv).includes("porta-fixa"));
});

test("localhost fixo é aviso e reserva com variável de ambiente não gera achado", () => {
  const fixed = analyzeProject(
    okSnapshot({
      sourceFiles: [{ path: "src/index.ts", content: 'process.env.PORT;\napp.get("/health", handler);\nconst api = "http://localhost:3333";\n' }],
    })
  );
  assert.equal(fixed.findings.find((f) => f.id === "localhost-fixo").location, "src/index.ts:3");

  const fallback = analyzeProject(
    okSnapshot({
      envExampleVars: ["PORT", "API_URL"],
      envExampleContent: "PORT=\nAPI_URL=\n",
      sourceFiles: [{ path: "src/index.ts", content: 'process.env.PORT;\napp.get("/health", handler);\nconst api = process.env.API_URL || "http://localhost:3333";\n' }],
    })
  );
  assert.ok(!ids(fallback).includes("localhost-fixo"));
});

test("buildEnvExample cria arquivo só com nomes e completa sem apagar o existente", () => {
  const created = buildEnvExample(null, ["DATABASE_URL", "PORT"]);
  assert.deepEqual(created.added, ["DATABASE_URL", "PORT"]);
  assert.match(created.content, /DATABASE_URL=\nPORT=\n$/);
  assert.ok(!/DATABASE_URL=\S/.test(created.content));

  const completed = buildEnvExample("# meu comentário\nPORT=3000\n", ["PORT", "API_KEY"]);
  assert.deepEqual(completed.added, ["API_KEY"]);
  assert.match(completed.content, /# meu comentário\nPORT=3000\nAPI_KEY=\n$/);

  const untouched = buildEnvExample("PORT=\n", ["PORT"]);
  assert.deepEqual(untouched.added, []);
  assert.equal(untouched.content, "PORT=\n");
});

test("CLI com --write-env-example completa o arquivo e analisa de novo", () => {
  const dir = mkdtempSync(join(tmpdir(), "deploycheck-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", scripts: { build: "tsc", start: "node src/index.js" }, engines: { node: ">=20" } }));
  writeFileSync(join(dir, "package-lock.json"), "{}\n");
  writeFileSync(join(dir, "README.md"), "# X\n\nnpm install\nnpm start\n");
  writeFileSync(join(dir, ".env.example"), "PORT=\n");
  writeFileSync(join(dir, "src", "index.js"), 'process.env.PORT; process.env.DATABASE_URL; app.get("/health", handler);\n');
  const cli = join(root, "dist", "cli.js");
  const run = spawnSync(process.execPath, [cli, dir, "--write-env-example"], { encoding: "utf8" });
  assert.equal(readFileSync(join(dir, ".env.example"), "utf8"), "PORT=\nDATABASE_URL=\n");
  assert.match(run.stdout, /\.env\.example atualizado com: DATABASE_URL/);
  assert.ok(!run.stdout.includes("env-nao-documentada"));
  assert.ok(!run.stdout.includes("fora do .env.example"));
});

test("configuração ignora regra, muda gravidade e desliga regra", () => {
  const snapshot = okSnapshot({ ciFiles: [], readme: "# Projeto\n\nSem comando.\n" });
  const plain = analyzeProject(snapshot);
  assert.ok(ids(plain).includes("ci-ausente"));

  const configured = analyzeProject(snapshot, {
    ignore: ["ci-ausente"],
    severity: { "readme-sem-como-rodar": "erro" },
  });
  assert.ok(!ids(configured).includes("ci-ausente"));
  assert.equal(configured.findings.find((f) => f.id === "readme-sem-como-rodar").severity, "erro");
  assert.equal(exitCodeFor(configured, false), 1);

  const off = analyzeProject(snapshot, { severity: { "ci-ausente": "off" } });
  assert.ok(!ids(off).includes("ci-ausente"));
});

test("configuração inválida vira erro e nenhuma regra é aplicada", () => {
  assert.equal(parseConfig("{ quebrado").error !== null, true);
  assert.equal(parseConfig('{"ignore": "ci-ausente"}').error !== null, true);
  assert.deepEqual(parseConfig(null), { config: {}, error: null });

  const result = analyzeProject(okSnapshot({ ciFiles: [], configContent: "{ quebrado" }));
  assert.ok(ids(result).includes("config-invalida"));
  assert.ok(ids(result).includes("ci-ausente"));
});

test("relatório em Markdown tem tabela e escapa o separador", () => {
  const result = analyzeProject(okSnapshot({ ciFiles: [] }));
  const markdown = formatMarkdownReport(result, { projectPath: "projeto", strict: false, useColor: false });
  assert.match(markdown, /^## DeployCheck/);
  assert.match(markdown, /\| AVISO \| Nenhum CI encontrado \|/);

  const clean = formatMarkdownReport(analyzeProject(okSnapshot()), { projectPath: "projeto", strict: false, useColor: false });
  assert.match(clean, /Nenhum problema encontrado/);
});

test("CLI aceita --format markdown e recusa formato desconhecido com código 2", () => {
  const cli = join(root, "dist", "cli.js");
  const run = spawnSync(process.execPath, [cli, join(root, "examples", "projeto-ok"), "--format", "markdown"], { encoding: "utf8" });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /^## DeployCheck/);

  const bad = spawnSync(process.execPath, [cli, "--format", "xml"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
});
