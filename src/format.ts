import type { Movement } from './types';
import { moveSum } from './types';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const pad = (n: number) => String(n).padStart(2, '0');

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "hoje 14:32", "ontem 09:10" ou "12 mai" — igual ao protótipo. */
export function fmtDate(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (sameDay(d, now)) return `hoje ${hm}`;
  const yest = new Date(now.getTime() - 864e5);
  if (sameDay(d, yest)) return `ontem ${hm}`;
  return `${d.getDate()} ${MESES[d.getMonth()]}`;
}

/** "02/07/2026 às 16:40" para o documento de impressão. */
export function fmtPrintDate(now = new Date()): string {
  return `${now.toLocaleDateString('pt-BR')} às ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export const fmtDelta = (delta: number) => (delta > 0 ? `+${delta}` : String(delta));

/** "13/11" */
export const fmtDayMonth = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};

/** Variações dos três baldes: "+5 bons · +1 defeito · −2 descarte" (zeros omitidos). */
export function fmtBuckets(uso: number, defeito: number, descarte: number): string {
  const parts: string[] = [];
  const sig = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);
  if (uso) parts.push(`${sig(uso)} ${Math.abs(uso) === 1 ? 'bom' : 'bons'}`);
  if (defeito) parts.push(`${sig(defeito)} defeito`);
  if (descarte) parts.push(`${sig(descarte)} descarte`);
  return parts.join(' · ');
}

/** Número com separador de milhar pt-BR. */
export const fmtNum = (n: number) => n.toLocaleString('pt-BR');

/** "13/11/2026 14:02" */
export function fmtDateTime(ts: number): string {
  const d = new Date(ts);
  return `${d.toLocaleDateString('pt-BR')} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Coluna da esquerda de um movimento (histórico e relatórios): valor + classe de cor por kind. */
export function moveDelta(m: Movement): { text: string; cls: string } {
  const sum = moveSum(m);
  switch (m.kind) {
    case 'cadastro':
      return { text: fmtDelta(sum), cls: sum > 0 ? 'in' : 'zero' };
    case 'levantamento':
      return { text: fmtDelta(sum), cls: 'lev' };
    case 'zerar':
      return { text: fmtDelta(sum), cls: 'zero' };
    case 'estado':
      return { text: sum === 0 ? '⇄' : fmtDelta(sum), cls: 'estado' };
    case 'edicao':
      return { text: '✎', cls: 'zero' };
    case 'emprestimo':
      return { text: fmtDelta(sum), cls: 'emp' };
    case 'devolucao':
      return { text: fmtDelta(sum), cls: 'emp' };
    case 'perda':
      return { text: '!', cls: 'out' };
    default:
      // entrada/saída: um registro fora do levantamento pode trazer defeito/descarte além dos bons
      return { text: fmtDelta(sum), cls: sum > 0 ? 'in' : sum < 0 ? 'out' : 'zero' };
  }
}

/**
 * Detalhe do registro: "+5 bons · +1 defeito · Armário A". Entrada/saída do +/− (só bons, sem
 * local) e edição: ''. Entrada pelo "Registrar item" fora do levantamento mostra baldes e local.
 */
export function moveDetail(m: Movement): string {
  if (m.kind === 'edicao' || m.kind === 'emprestimo' || m.kind === 'perda') return '';
  if (m.kind === 'devolucao') return fmtBuckets(m.delta, m.dDefeito ?? 0, 0);
  if (m.kind === 'mov' || !m.kind) {
    if (!(m.dDefeito ?? 0) && !(m.dDescarte ?? 0) && !m.location) return '';
    return [fmtBuckets(m.delta, m.dDefeito ?? 0, m.dDescarte ?? 0), m.location].filter(Boolean).join(' · ');
  }
  const parts = [fmtBuckets(m.delta, m.dDefeito ?? 0, m.dDescarte ?? 0)];
  if (m.kind === 'cadastro' && !parts[0]) parts[0] = 'sem quantidade';
  if (m.location && (m.kind === 'levantamento' || m.kind === 'cadastro')) parts.push(m.location);
  return parts.filter(Boolean).join(' · ');
}

/** Notas automáticas que não acrescentam nada ao rótulo do kind. */
export const REDUNDANT_NOTES = new Set(['Cadastro inicial', 'Zerado para o levantamento']);
