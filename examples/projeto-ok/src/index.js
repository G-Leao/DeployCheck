const port = process.env.PORT || 3000;
const databaseUrl = process.env.DATABASE_URL;

function handleRequest(req, res) {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(404);
  res.end();
}

console.log("pronto para ouvir na porta", port, Boolean(databaseUrl), typeof handleRequest);
