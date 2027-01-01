export {
  analyzeProject,
  buildEnvExample,
  exitCodeFor,
  extractEnvUsed,
  findFixedPort,
  findHardcodedLocalhost,
  findApparentSecrets,
  hasHealthCheck,
  parseEnvExample,
  readmeHasRunInstructions,
  startScriptTarget,
} from "./rules";
export { formatReport } from "./report";
export { scanProject } from "./scan";
export { AnalysisResult, Finding, ProjectSnapshot, Severity, SourceFile } from "./types";
export type { EnvExampleUpdate } from "./rules";
