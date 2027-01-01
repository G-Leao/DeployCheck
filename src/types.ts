export type Severity = "erro" | "aviso" | "info";

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  cause: string;
  fix: string;
  location?: string;
}

export interface SourceFile {
  path: string;
  content: string;
}

/**
 * Fotografia do projeto já lida do disco. As regras recebem somente este
 * objeto, sem acessar o sistema de arquivos, o que mantém cada regra pura
 * e fácil de testar.
 */
export interface ProjectSnapshot {
  /** package.json já interpretado, ou null quando ausente ou inválido. */
  packageJson: Record<string, unknown> | null;
  /** Mensagem de erro ao interpretar o package.json, quando houver. */
  packageJsonError: string | null;
  /** Nomes declarados no .env.example, ou null quando o arquivo não existe. */
  envExampleVars: string[] | null;
  /** Conteúdo bruto do .env.example, ou null quando o arquivo não existe. */
  envExampleContent: string | null;
  /** Arquivos de código fonte encontrados no projeto. */
  sourceFiles: SourceFile[];
  /** Conteúdo do README, ou null quando ele não existe. */
  readme: string | null;
  /** Arquivos de CI encontrados, em caminhos relativos ao projeto. */
  ciFiles: string[];
  /** Conteúdo do .nvmrc ou do .node-version, quando existir. */
  nodeVersionFile: string | null;
  /** Verdadeiro quando existe um arquivo .env na raiz do projeto. */
  hasDotEnv: boolean;
  /** Conteúdo do .gitignore, ou null quando ele não existe. */
  gitignore: string | null;
  /** Arquivos de trava de dependências encontrados na raiz. */
  lockFiles?: string[];
  /** Caminhos relativos de arquivos existentes fora das pastas ignoradas. */
  existingFiles?: string[];
  /** Conteúdo bruto do deploycheck.config.json, quando existir. */
  configContent?: string | null;
}

export interface DeployCheckConfig {
  /** Identificadores de regras que eu não quero ver no relatório. */
  ignore?: string[];
  /** Gravidade nova por regra, ou "off" para desligar a regra. */
  severity?: Record<string, Severity | "off">;
}

export interface AnalysisResult {
  findings: Finding[];
  errors: number;
  warnings: number;
  infos: number;
}
