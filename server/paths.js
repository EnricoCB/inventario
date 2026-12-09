// Pastas do servidor. DATA_DIR (padrão ./data) guarda o banco, as fotos, as planilhas, os backups e
// os logs. Separado do db.js para o log começar a gravar antes de o banco abrir.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = path.join(__dirname, '..');
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

export const LOGS_DIR = path.join(DATA_DIR, 'logs');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
