// Exemplo propositalmente problemático para o DeployCheck encontrar.
// O valor abaixo é fictício e existe só para disparar a regra de segredo aparente.
const token = "a1b2c3d4e5f6a7b8c9d0e1f2";

const databaseUrl = process.env.DATABASE_URL;
const apiKey = process.env.API_KEY;

console.log("subindo com", Boolean(databaseUrl), Boolean(apiKey), Boolean(token));
