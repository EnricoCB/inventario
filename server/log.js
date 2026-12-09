// Log em arquivo: tudo o que o servidor escreve no console (console.log / info / warn / error) também
// vai para DATA_DIR/logs/servidor-AAAA-MM.log, com data e hora local na frente de cada linha. Um arquivo
// por mês; ficam os 12 meses mais recentes. Assim os erros não somem quando a janela do servidor fecha
// ou quando o app roda como serviço (sem janela nenhuma).
// Importe logo depois do tz.js (antes do banco), para registrar também as mensagens da migração.
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import { LOGS_DIR } from './paths.js';

export const MESES_GUARDADOS = 12;

const pad = (n) => String(n).padStart(2, '0');
const mesDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const carimbo = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export const arquivoDoMes = (d = new Date()) => path.join(LOGS_DIR, `servidor-${mesDe(d)}.log`);

/** Apaga os logs mais antigos que os 12 meses mais recentes (pelo nome servidor-AAAA-MM.log). */
export function limparLogsAntigos(agora = new Date()) {
  let nomes = [];
  try {
    nomes = fs.readdirSync(LOGS_DIR).filter((f) => /^servidor-\d{4}-\d{2}\.log$/.test(f));
  } catch {
    return [];
  }
  // mês mais antigo que fica: o atual e os 11 anteriores
  const limite = new Date(agora.getFullYear(), agora.getMonth() - (MESES_GUARDADOS - 1), 1);
  const corte = `servidor-${mesDe(limite)}.log`;
  const apagados = [];
  for (const f of nomes) {
    if (f < corte) {
      try {
        fs.rmSync(path.join(LOGS_DIR, f), { force: true });
        apagados.push(f);
      } catch {
        /* sem permissão: tenta no próximo mês */
      }
    }
  }
  return apagados;
}

let mesAtual = '';
let falhou = false;

function gravar(nivel, args) {
  const agora = new Date();
  try {
    const mes = mesDe(agora);
    if (mes !== mesAtual) {
      fs.mkdirSync(LOGS_DIR, { recursive: true });
      mesAtual = mes;
      limparLogsAntigos(agora);
    }
    const texto = util.format(...args);
    const prefixo = `${carimbo(agora)}${nivel ? ` [${nivel}]` : ''} `;
    const linhas = texto
      .split(/\r?\n/)
      .map((l) => prefixo + l)
      .join('\n');
    fs.appendFileSync(arquivoDoMes(agora), `${linhas}\n`);
    falhou = false;
  } catch (err) {
    // disco cheio, pasta sem permissão…: avisa uma vez no console e segue (o log não derruba o app)
    if (!falhou) {
      falhou = true;
      original.error(`[log] Não consegui gravar em ${LOGS_DIR}: ${err?.message ?? err}`);
    }
  }
}

const original = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};

let instalado = false;
/** Passa a espelhar o console no arquivo. Idempotente. */
export function iniciarLog() {
  if (instalado) return;
  instalado = true;
  console.log = (...a) => {
    original.log(...a);
    gravar('', a);
  };
  console.info = (...a) => {
    original.info(...a);
    gravar('', a);
  };
  console.warn = (...a) => {
    original.warn(...a);
    gravar('AVISO', a);
  };
  console.error = (...a) => {
    original.error(...a);
    gravar('ERRO', a);
  };
}

iniciarLog();
