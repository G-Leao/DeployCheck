import { AnalysisResult, Severity } from "./types";

const SEVERITY_LABEL: Record<Severity, string> = {
  erro: "ERRO",
  aviso: "AVISO",
  info: "INFO",
};

const SEVERITY_COLOR: Record<Severity, string> = {
  erro: "\u001b[31m",
  aviso: "\u001b[33m",
  info: "\u001b[36m",
};

const RESET = "\u001b[0m";

export interface ReportOptions {
  projectPath: string;
  strict: boolean;
  useColor: boolean;
}

/**
 * Monta o relatório de terminal. Função pura: recebe o resultado da
 * análise e devolve texto, sem imprimir nada.
 */
export function formatReport(result: AnalysisResult, options: ReportOptions): string {
  const lines: string[] = [];
  lines.push(`DeployCheck: ${options.projectPath}`);
  lines.push("");

  if (result.findings.length === 0) {
    lines.push("Nenhum problema encontrado. O projeto passou em todas as verificações.");
  } else {
    for (const finding of result.findings) {
      const label = SEVERITY_LABEL[finding.severity];
      const painted = options.useColor
        ? `${SEVERITY_COLOR[finding.severity]}${label}${RESET}`
        : label;
      const location = finding.location ? ` (${finding.location})` : "";
      lines.push(`[${painted}] ${finding.title}${location}`);
      lines.push(`  Causa: ${finding.cause}`);
      lines.push(`  Correção: ${finding.fix}`);
      lines.push("");
    }
  }

  lines.push(
    `Resumo: ${result.errors} erro(s), ${result.warnings} aviso(s), ${result.infos} info(s).`
  );
  if (result.errors > 0) {
    lines.push("Resultado: corrija os erros antes do deploy.");
  } else if (result.warnings > 0 && options.strict) {
    lines.push("Resultado: sem erros, mas o modo estrito trata aviso como falha.");
  } else if (result.warnings > 0) {
    lines.push("Resultado: sem erros. Os avisos merecem atenção, mas não bloqueiam.");
  } else {
    lines.push("Resultado: pronto para o deploy, dentro do que eu consigo verificar.");
  }

  return lines.join("\n");
}


function escapeMarkdown(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/**
 * Relatório em Markdown, pronto para colar numa descrição de PR ou numa
 * issue. Função pura, igual ao relatório de terminal.
 */
export function formatMarkdownReport(result: AnalysisResult, options: ReportOptions): string {
  const lines: string[] = [];
  lines.push("## DeployCheck");
  lines.push("");
  lines.push(`Projeto: \`${options.projectPath}\``);
  lines.push("");
  lines.push(`Resumo: ${result.errors} erro(s), ${result.warnings} aviso(s), ${result.infos} info(s).`);
  lines.push("");
  if (result.findings.length === 0) {
    lines.push("Nenhum problema encontrado. O projeto passou em todas as verificações.");
    return lines.join("\n");
  }
  lines.push("| Gravidade | Achado | Local | Causa | Correção |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const finding of result.findings) {
    lines.push(
      `| ${SEVERITY_LABEL[finding.severity]} | ${escapeMarkdown(finding.title)} | ${escapeMarkdown(finding.location ?? "")} | ${escapeMarkdown(finding.cause)} | ${escapeMarkdown(finding.fix)} |`
    );
  }
  return lines.join("\n");
}
