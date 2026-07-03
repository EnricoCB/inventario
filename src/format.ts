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
