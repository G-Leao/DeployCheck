import { AnalysisResult, DeployCheckConfig, Finding, ProjectSnapshot, Severity, SourceFile } from "./types";

/**
 * Regras puras do DeployCheck. Nenhuma função deste arquivo acessa o disco,
 * a rede ou o relógio: tudo que elas precisam chega por parâmetro. É isso
 * que permite testar cada regra com um objeto montado à mão.
 */

/** Variáveis que a plataforma define sozinha e não precisam ser documentadas. */
const PLATFORM_VARS = new Set(["NODE_ENV", "NO_COLOR", "CI"]);

/** Valores que parecem segredo, mas são só marcação de exemplo. */
const PLACEHOLDER = /^(exemplo|example|changeme|change-me|seu[-_]|sua[-_]|your[-_]|xxx+|placeholder|troque|defina|<.*>|\$\{.*\})|[-_]?(exemplo|example|placeholder)$/i;

export function parseEnvExample(content: string): string[] {
  const vars: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const withoutExport = line.replace(/^export\s+/, "");
    const key = withoutExport.split("=")[0].trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !vars.includes(key)) {
      vars.push(key);
    }
  }
  return vars;
}

const ENV_USAGE_PATTERNS: RegExp[] = [
  /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /process\.env\[\s*["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]\s*\]/g,
  /import\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /Deno\.env\.get\(\s*["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]\s*\)/g,
  /os\.environ(?:\.get)?[([]\s*["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]/g,
  /os\.getenv\(\s*["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]\s*\)/g,
];

export function extractEnvUsed(files: SourceFile[]): string[] {
  const used = new Set<string>();
  for (const file of files) {
    for (const pattern of ENV_USAGE_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(file.content)) !== null) {
        if (!PLATFORM_VARS.has(match[1])) used.add(match[1]);
      }
    }
  }
  return [...used].sort();
}

interface SecretHit {
  path: string;
  line: number;
  kind: string;
}

const SECRET_ASSIGNMENT =
  /\b(api[_-]?key|secret|password|passwd|token|private[_-]?key)\b\s*[:=]\s*["'`]([^"'`\s]{8,})["'`]/i;

const SECRET_FORMATS: Array<{ kind: string; pattern: RegExp }> = [
  { kind: "chave de acesso da AWS", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: "token do GitHub", pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { kind: "token do GitHub", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { kind: "chave secreta de pagamento", pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { kind: "chave de API no formato sk-", pattern: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { kind: "token do Slack", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { kind: "chave privada", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

/**
 * Procura segredos aparentes no código. O valor encontrado nunca entra no
 * resultado, só o arquivo, a linha e o tipo, para o relatório não virar
 * uma nova cópia do segredo.
 */
export function findApparentSecrets(files: SourceFile[]): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    lines.forEach((line, index) => {
      const assignment = line.match(SECRET_ASSIGNMENT);
      if (assignment && !PLACEHOLDER.test(assignment[2])) {
        hits.push({ path: file.path, line: index + 1, kind: `valor fixo atribuído a ${assignment[1]}` });
        return;
      }
      for (const format of SECRET_FORMATS) {
        if (format.pattern.test(line)) {
          hits.push({ path: file.path, line: index + 1, kind: format.kind });
          break;
        }
      }
    });
  }
  return hits.slice(0, 20);
}

export function hasHealthCheck(files: SourceFile[]): boolean {
  return files.some(
    (file) =>
      /["'`]\/health(z|check)?["'`]/.test(file.content) ||
      /@Get\(\s*["'`]health(z|check)?["'`]\s*\)/.test(file.content) ||
      /\bpath:\s*["'`]\/?health(z|check)?["'`]/.test(file.content)
  );
}

export function readmeHasRunInstructions(readme: string): boolean {
  return (
    /\b(npm|pnpm|yarn|bun)\s+(install|ci|run|start|dev)\b/i.test(readme) ||
    /\bdocker\s+compose\s+up\b/i.test(readme) ||
    /\bnode\s+\S+\.(js|mjs|cjs)\b/i.test(readme)
  );
}

function gitignoreCoversDotEnv(gitignore: string | null): boolean {
  if (!gitignore) return false;
  return gitignore
    .split(/\r?\n/)
    .map((line) => line.trim())
    .some((line) => line === ".env" || line === ".env*" || line === ".env.*" || line === "*.env");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

const SEVERITY_ORDER: Record<Severity, number> = { erro: 0, aviso: 1, info: 2 };



export interface EnvExampleUpdate {
  content: string;
  added: string[];
}

/**
 * Monta o .env.example com as variáveis usadas e ainda não documentadas.
 * Eu só escrevo nomes, nunca valores, e preservo o conteúdo que já existe,
 * incluindo comentários e a ordem que a pessoa escolheu.
 */
export function buildEnvExample(existingContent: string | null, usedVars: string[]): EnvExampleUpdate {
  const declared = existingContent === null ? [] : parseEnvExample(existingContent);
  const added = usedVars.filter((name) => !declared.includes(name)).sort();
  if (added.length === 0) {
    return { content: existingContent ?? "", added };
  }
  const lines: string[] = [];
  if (existingContent === null) {
    lines.push("# Variáveis de ambiente do projeto. Copie para .env e preencha os valores reais fora do repositório.");
  } else if (existingContent.trim() !== "") {
    lines.push(existingContent.replace(/\s+$/, ""));
  }
  for (const name of added) lines.push(`${name}=`);
  return { content: lines.join("\n") + "\n", added };
}


export interface ParsedConfig {
  config: DeployCheckConfig;
  error: string | null;
}

/** Lê o deploycheck.config.json sem confiar nele: formato errado vira erro claro. */
export function parseConfig(content: string | null | undefined): ParsedConfig {
  if (!content) return { config: {}, error: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    return { config: {}, error: error instanceof Error ? error.message : String(error) };
  }
  const record = asRecord(parsed);
  if (!record) return { config: {}, error: "o conteúdo não é um objeto JSON" };
  const config: DeployCheckConfig = {};
  if (record.ignore !== undefined) {
    if (!Array.isArray(record.ignore) || record.ignore.some((item) => typeof item !== "string")) {
      return { config: {}, error: "o campo ignore precisa ser uma lista de textos" };
    }
    config.ignore = record.ignore as string[];
  }
  if (record.severity !== undefined) {
    const severity = asRecord(record.severity);
    if (!severity) return { config: {}, error: "o campo severity precisa ser um objeto" };
    const valid = new Set(["erro", "aviso", "info", "off"]);
    for (const [id, value] of Object.entries(severity)) {
      if (typeof value !== "string" || !valid.has(value)) {
        return { config: {}, error: `gravidade inválida para a regra ${id}` };
      }
    }
    config.severity = severity as Record<string, Severity | "off">;
  }
  return { config, error: null };
}

function applyConfig(findings: Finding[], config: DeployCheckConfig): Finding[] {
  const ignored = new Set(config.ignore ?? []);
  return findings
    .filter((finding) => !ignored.has(finding.id) && config.severity?.[finding.id] !== "off")
    .map((finding) => {
      const severity = config.severity?.[finding.id];
      return severity && severity !== "off" ? { ...finding, severity } : finding;
    });
}

const BUILD_OUTPUT_DIRS = new Set(["dist", "build", "out", ".next", "coverage"]);

/**
 * Extrai o arquivo que o script start executa com node, quando ele aponta
 * para um caminho local. Saída de build fica de fora da conferência de
 * existência, porque ela só nasce depois que o build roda no deploy.
 */
export function startScriptTarget(startScript: string): string | null {
  const match = startScript.match(/\bnode(?:\s+--\S+)*\s+["']?([.\w/-]+\.(?:js|mjs|cjs))["']?/);
  if (!match) return null;
  const target = match[1].replace(/^\.\//, "");
  if (BUILD_OUTPUT_DIRS.has(target.split("/")[0])) return null;
  return target;
}

export interface LineHit {
  path: string;
  line: number;
}

/** Porta fixa no listen, sem leitura de PORT no projeto inteiro. */
export function findFixedPort(files: SourceFile[]): LineHit[] {
  const readsPort = files.some((file) => /\bPORT\b/.test(file.content) && /(process\.env|import\.meta\.env)/.test(file.content));
  if (readsPort) return [];
  const hits: LineHit[] = [];
  for (const file of files) {
    file.content.split(/\r?\n/).forEach((line, index) => {
      if (/\.listen\(\s*\d{2,5}\s*[,)]/.test(line)) {
        hits.push({ path: file.path, line: index + 1 });
      }
    });
  }
  return hits;
}

/**
 * Endereço local fixo no código. Linha que já lê variável de ambiente fica
 * de fora, porque ali o endereço local é só reserva para desenvolvimento.
 */
export function findHardcodedLocalhost(files: SourceFile[]): LineHit[] {
  const hits: LineHit[] = [];
  for (const file of files) {
    file.content.split(/\r?\n/).forEach((line, index) => {
      if (/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(line) && !/(process\.env|import\.meta\.env)/.test(line)) {
        hits.push({ path: file.path, line: index + 1 });
      }
    });
  }
  return hits;
}

export function analyzeProject(snapshot: ProjectSnapshot, configOverride?: DeployCheckConfig): AnalysisResult {
  const findings: Finding[] = [];
  const pkg = snapshot.packageJson;
  const scripts = pkg ? asRecord(pkg.scripts) : null;

  // package.json e scripts de build e start
  if (snapshot.packageJsonError) {
    findings.push({
      id: "package-json-invalido",
      severity: "erro",
      title: "O package.json não pôde ser lido",
      cause: `O arquivo existe, mas a leitura falhou: ${snapshot.packageJsonError}`,
      fix: "Corrija a sintaxe do package.json e rode a análise de novo. Sem ele eu não consigo conferir scripts nem versão do Node.",
      location: "package.json",
    });
  } else if (!pkg) {
    findings.push({
      id: "package-json-ausente",
      severity: "erro",
      title: "Projeto sem package.json",
      cause: "Não encontrei um package.json na raiz, então a plataforma de deploy não sabe como instalar nem como iniciar o projeto.",
      fix: "Rode npm init na raiz do projeto e declare os scripts build e start.",
      location: "package.json",
    });
  } else {
    if (!scripts || !nonEmptyString(scripts.build)) {
      findings.push({
        id: "script-build-ausente",
        severity: "erro",
        title: "Script build ausente",
        cause: "O package.json não declara um script build, então a etapa de construção do deploy não tem o que executar.",
        fix: 'Adicione um script "build" em package.json, por exemplo "build": "tsc" em projeto TypeScript.',
        location: "package.json",
      });
    }
    if (!scripts || !nonEmptyString(scripts.start)) {
      findings.push({
        id: "script-start-ausente",
        severity: "erro",
        title: "Script start ausente",
        cause: "O package.json não declara um script start, então a plataforma não sabe qual comando sobe a aplicação depois do build.",
        fix: 'Adicione um script "start" em package.json apontando para o arquivo de entrada compilado, por exemplo "start": "node dist/index.js".',
        location: "package.json",
      });
    }
  }

  // Arquivo de trava de dependências
  if (pkg && snapshot.lockFiles !== undefined && snapshot.lockFiles.length === 0) {
    findings.push({
      id: "lockfile-ausente",
      severity: "aviso",
      title: "Nenhum arquivo de trava de dependências",
      cause: "Não encontrei package-lock.json, yarn.lock, pnpm-lock.yaml ou bun.lock na raiz. Sem a trava, o deploy pode instalar versões diferentes das que você testou e quebrar sem nenhuma mudança no seu código.",
      fix: "Rode a instalação com o gerenciador do projeto e commite o arquivo de trava gerado.",
      location: "package.json",
    });
  }

  // Script start apontando para arquivo que não existe
  const startScript = scripts ? nonEmptyString(scripts.start) : null;
  if (startScript && snapshot.existingFiles !== undefined) {
    const target = startScriptTarget(startScript);
    if (target && !snapshot.existingFiles.includes(target)) {
      findings.push({
        id: "start-arquivo-inexistente",
        severity: "erro",
        title: "Script start aponta para arquivo que não existe",
        cause: `O script start executa ${target}, mas esse arquivo não existe no projeto e também não é saída conhecida de build. O deploy termina e a aplicação não sobe.`,
        fix: "Corrija o caminho no script start ou crie o arquivo de entrada que ele espera.",
        location: "package.json",
      });
    }
  }

  // Porta fixa e endereço local fixo
  for (const hit of findFixedPort(snapshot.sourceFiles)) {
    findings.push({
      id: "porta-fixa",
      severity: "aviso",
      title: "Porta fixa no código, sem ler a variável PORT",
      cause: "O servidor escuta numa porta escrita direto no código e o projeto não lê a variável PORT. Plataformas de deploy costumam entregar a porta por essa variável, e ignorar isso faz a aplicação subir numa porta que ninguém alcança.",
      fix: "Leia a porta da variável PORT do ambiente, com um valor padrão só para rodar localmente, e documente PORT no .env.example.",
      location: `${hit.path}:${hit.line}`,
    });
  }
  for (const hit of findHardcodedLocalhost(snapshot.sourceFiles)) {
    findings.push({
      id: "localhost-fixo",
      severity: "aviso",
      title: "Endereço local fixo no código",
      cause: "Encontrei um endereço localhost ou 127.0.0.1 escrito direto no código, sem leitura de variável de ambiente na mesma linha. Em produção esse endereço aponta para a própria máquina do deploy, não para o serviço que você queria chamar.",
      fix: "Mova o endereço para uma variável de ambiente, documente a variável no .env.example e cadastre o valor real no painel da plataforma.",
      location: `${hit.path}:${hit.line}`,
    });
  }

  // Variáveis de ambiente: uso no código contra o .env.example
  const usedVars = extractEnvUsed(snapshot.sourceFiles);
  if (usedVars.length > 0 && snapshot.envExampleVars === null) {
    findings.push({
      id: "env-example-ausente",
      severity: "erro",
      title: "Código usa variáveis de ambiente, mas não há .env.example",
      cause: `O código lê ${usedVars.join(", ")}, mas nenhum .env.example documenta essas variáveis. Quem for subir o projeto só descobre a lista lendo o código ou vendo a aplicação quebrar.`,
      fix: `Crie um .env.example na raiz listando ${usedVars.join(", ")}, sem valores reais.`,
      location: ".env.example",
    });
  } else if (snapshot.envExampleVars !== null) {
    const declared = new Set(snapshot.envExampleVars);
    const missing = usedVars.filter((name) => !declared.has(name));
    if (missing.length > 0) {
      findings.push({
        id: "env-nao-documentada",
        severity: "erro",
        title: "Variável usada no código e fora do .env.example",
        cause: `O código lê ${missing.join(", ")}, mas o .env.example não lista ${missing.length === 1 ? "essa variável" : "essas variáveis"}. Em produção ela tende a ficar vazia e a falha aparece só depois do deploy.`,
        fix: `Adicione ${missing.join(", ")} ao .env.example e cadastre o valor real no painel da plataforma de deploy.`,
        location: ".env.example",
      });
    }
    const unused = snapshot.envExampleVars.filter((name) => !usedVars.includes(name));
    if (unused.length > 0) {
      findings.push({
        id: "env-nao-usada",
        severity: "aviso",
        title: "Variável documentada e não usada no código",
        cause: `O .env.example lista ${unused.join(", ")}, mas não encontrei leitura ${unused.length === 1 ? "dela" : "delas"} no código. Pode ser resto de uma versão antiga ou leitura feita de um jeito que eu não reconheço.`,
        fix: "Remova do .env.example o que não é mais usado, ou confirme que a leitura acontece fora do código analisado.",
        location: ".env.example",
      });
    }
  }

  // Valor real preenchido dentro do .env.example
  if (snapshot.envExampleContent) {
    for (const rawLine of snapshot.envExampleContent.split(/\r?\n/)) {
      const match = rawLine.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\S.*)$/);
      if (!match) continue;
      const [, key, value] = match;
      const sensitive = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD)/i.test(key);
      if (sensitive && value.length >= 12 && !PLACEHOLDER.test(value)) {
        findings.push({
          id: "env-example-com-valor",
          severity: "aviso",
          title: "Valor preenchido em variável sensível do .env.example",
          cause: `A variável ${key} está com um valor preenchido no .env.example. Se esse valor for real, ele foi publicado junto com o repositório.`,
          fix: `Deixe ${key} vazia ou com um texto de exemplo no .env.example. Se o valor era real, troque a credencial na origem.`,
          location: ".env.example",
        });
      }
    }
  }

  // Arquivo .env fora do .gitignore
  if (snapshot.hasDotEnv && !gitignoreCoversDotEnv(snapshot.gitignore)) {
    findings.push({
      id: "dotenv-fora-do-gitignore",
      severity: "erro",
      title: "Arquivo .env presente e fora do .gitignore",
      cause: "Existe um .env na raiz e o .gitignore não cobre esse arquivo, então um commit distraído publica os valores reais das variáveis.",
      fix: "Adicione .env ao .gitignore e, se ele já foi commitado alguma vez, troque as credenciais que estavam nele.",
      location: ".env",
    });
  }

  // Segredo aparente no código
  for (const hit of findApparentSecrets(snapshot.sourceFiles)) {
    findings.push({
      id: "segredo-aparente",
      severity: "erro",
      title: "Segredo aparente no código",
      cause: `Encontrei ${hit.kind} escrito direto no código. O valor não é exibido neste relatório. Segredo no repositório continua vazado mesmo depois de apagado, porque fica no histórico.`,
      fix: "Mova o valor para uma variável de ambiente, documente a variável no .env.example e troque a credencial na origem, já que a atual deve ser tratada como exposta.",
      location: `${hit.path}:${hit.line}`,
    });
  }

  // Health check
  if (!hasHealthCheck(snapshot.sourceFiles)) {
    findings.push({
      id: "health-check-ausente",
      severity: "aviso",
      title: "Nenhum health check encontrado",
      cause: "Não encontrei uma rota /health, /healthz ou /healthcheck no código. Sem ela, a plataforma não tem um jeito simples de saber se a aplicação subiu de verdade ou só abriu a porta.",
      fix: "Adicione uma rota GET /health que responda 200 com um corpo simples, sem depender de banco ou serviço externo.",
    });
  }

  // README com instruções de como rodar
  if (snapshot.readme === null) {
    findings.push({
      id: "readme-ausente",
      severity: "erro",
      title: "Projeto sem README",
      cause: "Não encontrei um README na raiz. Quem recebe o projeto não sabe como instalar, configurar as variáveis nem rodar localmente.",
      fix: "Crie um README.md com o que o projeto faz, como instalar as dependências, quais variáveis configurar e qual comando sobe a aplicação.",
      location: "README.md",
    });
  } else if (!readmeHasRunInstructions(snapshot.readme)) {
    findings.push({
      id: "readme-sem-como-rodar",
      severity: "aviso",
      title: "README sem instruções de como rodar",
      cause: "O README existe, mas não encontrei nele um comando de instalação ou de execução, como npm install, npm start ou docker compose up.",
      fix: "Adicione ao README uma seção de como rodar, com o comando de instalação, a cópia do .env.example e o comando que sobe a aplicação.",
      location: "README.md",
    });
  }

  // CI presente
  if (snapshot.ciFiles.length === 0) {
    findings.push({
      id: "ci-ausente",
      severity: "aviso",
      title: "Nenhum CI encontrado",
      cause: "Não encontrei arquivo de integração contínua, como .github/workflows ou .gitlab-ci.yml. Sem CI, teste quebrado só aparece quando alguém roda na mão ou depois do deploy.",
      fix: "Adicione um workflow de CI que instale as dependências e rode os testes e o build a cada push.",
    });
  }

  // Versão do Node declarada
  const engines = pkg ? asRecord(pkg.engines) : null;
  const enginesNode = engines ? nonEmptyString(engines.node) : null;
  const versionFile = nonEmptyString(snapshot.nodeVersionFile);
  if (enginesNode === "*") {
    findings.push({
      id: "versao-node-vaga",
      severity: "aviso",
      title: "Versão do Node declarada como qualquer uma",
      cause: 'O campo engines.node está como "*", então a plataforma pode subir o projeto numa versão diferente da que você usa para desenvolver.',
      fix: 'Declare a faixa que você realmente testa, por exemplo "engines": { "node": ">=20" }.',
      location: "package.json",
    });
  } else if (!enginesNode && !versionFile) {
    findings.push({
      id: "versao-node-ausente",
      severity: "aviso",
      title: "Versão do Node não declarada",
      cause: "Não encontrei engines.node no package.json nem arquivo .nvmrc ou .node-version. A plataforma escolhe a versão por conta própria e uma troca silenciosa pode quebrar o build.",
      fix: 'Declare a versão no package.json, por exemplo "engines": { "node": ">=20" }, ou crie um .nvmrc com a versão usada.',
      location: "package.json",
    });
  }

  const parsedConfig = configOverride
    ? { config: configOverride, error: null }
    : parseConfig(snapshot.configContent);
  const configured = applyConfig(findings, parsedConfig.config);
  if (parsedConfig.error) {
    configured.push({
      id: "config-invalida",
      severity: "erro",
      title: "Arquivo de configuração inválido",
      cause: `O deploycheck.config.json existe, mas eu não consegui aplicar: ${parsedConfig.error}. Nenhuma regra foi ignorada nem teve a gravidade mudada.`,
      fix: 'Corrija o deploycheck.config.json. O formato aceito é { "ignore": ["ci-ausente"], "severity": { "health-check-ausente": "erro" } }.',
      location: "deploycheck.config.json",
    });
  }
  findings.length = 0;
  findings.push(...configured);

  findings.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.id.localeCompare(b.id)
  );

  return {
    findings,
    errors: findings.filter((f) => f.severity === "erro").length,
    warnings: findings.filter((f) => f.severity === "aviso").length,
    infos: findings.filter((f) => f.severity === "info").length,
  };
}

/**
 * Código de saída do processo: 1 quando existe erro, ou quando existe aviso
 * e o modo estrito foi pedido. Nos demais casos, 0.
 */
export function exitCodeFor(result: AnalysisResult, strict: boolean): number {
  if (result.errors > 0) return 1;
  if (strict && result.warnings > 0) return 1;
  return 0;
}
