import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { extname, join, relative, sep } from "path";
import { parseEnvExample } from "./rules";
import { ProjectSnapshot, SourceFile } from "./types";

/**
 * Leitura do projeto no disco. Esta é a única parte que toca o sistema de
 * arquivos: ela monta a fotografia do projeto e entrega para as regras
 * puras em rules.ts.
 */

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  "vendor",
  // Código de teste e de exemplo não vai para produção: variável lida só
  // ali não precisa estar documentada e segredo fictício de fixture não
  // é vazamento. Analisar a pasta do exemplo diretamente continua
  // funcionando, porque a leitura começa dentro dela.
  "test",
  "tests",
  "__tests__",
  "examples",
  "example",
  "fixtures",
  "__fixtures__",
]);

const SOURCE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".py",
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_SOURCE_FILES = 2000;

const CI_FILE_NAMES = new Set([
  ".gitlab-ci.yml",
  ".gitlab-ci.yaml",
  ".travis.yml",
  "azure-pipelines.yml",
  "Jenkinsfile",
  "bitbucket-pipelines.yml",
]);

function readTextIfExists(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function toRelative(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}

function collectFiles(root: string): { sourceFiles: SourceFile[]; ciFiles: string[]; existingFiles: string[] } {
  const sourceFiles: SourceFile[] = [];
  const ciFiles: string[] = [];
  const existingFiles: string[] = [];

  const walk = (dir: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      const fullPath = join(dir, entry);
      let stats;
      try {
        stats = statSync(fullPath);
      } catch {
        continue;
      }
      const rel = toRelative(root, fullPath);
      if (stats.isDirectory()) {
        if (rel === ".github/workflows" || rel.startsWith(".github/workflows/")) {
          walk(fullPath);
          continue;
        }
        if (!IGNORED_DIRS.has(entry)) walk(fullPath);
        continue;
      }
      if (!stats.isFile()) continue;
      existingFiles.push(rel);

      const isWorkflow =
        rel.startsWith(".github/workflows/") && (entry.endsWith(".yml") || entry.endsWith(".yaml"));
      const isCircleCi = rel === ".circleci/config.yml" || rel === ".circleci/config.yaml";
      if (isWorkflow || isCircleCi || CI_FILE_NAMES.has(entry)) {
        ciFiles.push(rel);
        continue;
      }

      if (
        SOURCE_EXTENSIONS.has(extname(entry)) &&
        stats.size <= MAX_FILE_BYTES &&
        sourceFiles.length < MAX_SOURCE_FILES &&
        !entry.endsWith(".d.ts")
      ) {
        const content = readTextIfExists(fullPath);
        if (content !== null) sourceFiles.push({ path: rel, content });
      }
    }
  };

  walk(root);
  return { sourceFiles, ciFiles, existingFiles };
}

export function scanProject(root: string): ProjectSnapshot {
  const packageJsonRaw = readTextIfExists(join(root, "package.json"));
  let packageJson: Record<string, unknown> | null = null;
  let packageJsonError: string | null = null;
  if (packageJsonRaw !== null) {
    try {
      const parsed: unknown = JSON.parse(packageJsonRaw);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        packageJson = parsed as Record<string, unknown>;
      } else {
        packageJsonError = "o conteúdo não é um objeto JSON";
      }
    } catch (error) {
      packageJsonError = error instanceof Error ? error.message : String(error);
    }
  }

  const envExampleContent =
    readTextIfExists(join(root, ".env.example")) ??
    readTextIfExists(join(root, ".env.sample")) ??
    readTextIfExists(join(root, ".env.template"));

  const readme =
    readTextIfExists(join(root, "README.md")) ??
    readTextIfExists(join(root, "readme.md")) ??
    readTextIfExists(join(root, "README"));

  const nodeVersionFile =
    readTextIfExists(join(root, ".nvmrc")) ?? readTextIfExists(join(root, ".node-version"));

  const { sourceFiles, ciFiles, existingFiles } = collectFiles(root);
  const lockFiles = [
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lockb",
    "bun.lock",
  ].filter((name) => existsSync(join(root, name)));

  return {
    packageJson,
    packageJsonError,
    envExampleVars: envExampleContent === null ? null : parseEnvExample(envExampleContent),
    envExampleContent,
    sourceFiles,
    readme,
    ciFiles,
    nodeVersionFile,
    hasDotEnv: existsSync(join(root, ".env")),
    gitignore: readTextIfExists(join(root, ".gitignore")),
    lockFiles,
    existingFiles,
    configContent: readTextIfExists(join(root, "deploycheck.config.json")),
  };
}
