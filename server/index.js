import './tz.js'; // primeiro: fixa o fuso antes de qualquer data
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { api, codigoDePrimeiroAcesso } from './routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '1mb' }));
app.use('/api', api);
// JSON inválido ou corpo grande demais → resposta JSON (o front lê { error })
app.use('/api', (err, _req, res, next) => {
  if (!err || res.headersSent) return next(err);
  const status = err.status && err.status < 500 ? err.status : 500;
  res.status(status).json({ error: status === 500 ? 'Erro interno no servidor' : 'Requisição inválida' });
});

// Em produção, serve o front-end buildado (dist/) com fallback de SPA.
const dist = path.join(__dirname, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const port = Number(process.env.PORT) || 3001;
app.listen(port, () => {
  console.log(`Estoque TI — API em http://localhost:${port}`);
  const codigo = codigoDePrimeiroAcesso();
  if (codigo) {
    // nenhum usuário ainda: quem abrir o app de outro aparelho precisa deste código para criar a
    // primeira conta (na própria máquina, em http://localhost:PORTA, não precisa)
    console.log(`Primeiro acesso: nenhum usuário cadastrado. Código de configuração: ${codigo}`);
    console.log(`  (pedido só ao criar a primeira conta de outro aparelho; em http://localhost:${port} não precisa)`);
  }
});
