// O app Express (API + front-end buildado). O ciclo de vida do processo (porta, sinais, backup,
// encerramento) fica no index.js, que só carrega este módulo — e o banco — depois de garantir a porta.
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { ROOT_DIR } from './paths.js';
import { comprimirJson } from './gzip.js';
import { api } from './routes.js';

export function criarApp() {
  const app = express();

  app.use('/api', comprimirJson());
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', api);
  // JSON inválido ou corpo grande demais → resposta JSON (o front lê { error })
  app.use('/api', (err, _req, res, next) => {
    if (!err || res.headersSent) return next(err);
    const status = err.status && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Erro interno no servidor' : 'Requisição inválida' });
  });

  // Em produção, serve o front-end buildado (dist/) com fallback de SPA.
  const dist = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  return app;
}
