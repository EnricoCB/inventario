// Funções puras compartilhadas pelas rotas, pela planilha e pelo seed.
// normalizeName e parsePatrimonios precisam ter o MESMO algoritmo em src/types.ts.

/** Minúsculas, sem acentos, espaços colapsados, trim. "  Cabo  HDMÍ " → "cabo hdmi" */
export function normalizeName(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Linhas não vazias, já sem espaços nas pontas. Aceita \r\n e \r. */
export function patrimonioLines(text) {
  return String(text ?? '')
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * Texto do campo Patrimônios → [{ tombo, serie, obs }].
 * Uma linha por bem: "TOMBO | SN série | observação". Tolerante: partes faltando ficam '',
 * partes a mais vão para a observação.
 */
export function parsePatrimonios(text) {
  return patrimonioLines(text).map((line) => {
    const parts = line.split('|').map((p) => p.trim());
    return {
      tombo: parts[0] ?? '',
      serie: parts[1] ?? '',
      obs: parts.slice(2).join(' | '),
    };
  });
}

/** Normaliza o texto salvo: linhas aparadas, sem linhas vazias, separadas por \n. */
export function cleanPatrimonios(text) {
  return patrimonioLines(text).join('\n');
}

const lineKey = (line) =>
  line
    .split('|')
    .map((p) => p.trim().replace(/\s+/g, ' ').toLowerCase())
    .join('|');

/** Anexa as linhas de `add` às de `existing`, sem duplicar linhas idênticas. */
export function mergePatrimonios(existing, add) {
  const out = patrimonioLines(existing);
  const seen = new Set(out.map(lineKey));
  for (const line of patrimonioLines(add)) {
    const k = lineKey(line);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(line);
  }
  return out.join('\n');
}

/** Chave de comparação de tombo; '' quando não é um tombo de verdade (ex.: "s/plaqueta", "—"). */
export function tomboKey(tombo) {
  const k = normalizeName(tombo).replace(/\s+/g, '');
  return /\d/.test(k) ? k : '';
}

/** Total que a SERTI tem do item: em uso + defeito + descarte + emprestado (fora, mas é nosso). */
export const itemTotal = (it) =>
  (it.qty ?? 0) + (it.qty_defeito ?? 0) + (it.qty_descarte ?? 0) + (it.qty_emprestado ?? 0);

/** O que está fisicamente na SERTI: em uso + defeito + descarte (sem o emprestado). */
export const itemFisico = (it) => (it.qty ?? 0) + (it.qty_defeito ?? 0) + (it.qty_descarte ?? 0);

/**
 * Avisos de tombos para cada item (linhas do banco, snake_case):
 *  - "3 tombos para 4 un" quando há linhas de patrimônio e o nº não bate com o total;
 *  - "tombo 4521 repetido" (no próprio item) / "tombo 4521 repetido em Monitor 24"" (outro item).
 * Retorna Map<itemId, string[]>.
 */
export function patrimonioWarnings(items) {
  const owners = new Map(); // tomboKey → [{ id, name, tombo }]
  const parsed = new Map();
  for (const it of items) {
    const rows = parsePatrimonios(it.patrimonios);
    parsed.set(it.id, rows);
    for (const r of rows) {
      const k = tomboKey(r.tombo);
      if (!k) continue;
      if (!owners.has(k)) owners.set(k, []);
      owners.get(k).push({ id: it.id, name: it.name, tombo: r.tombo });
    }
  }
  const out = new Map();
  for (const it of items) {
    const rows = parsed.get(it.id);
    const warns = [];
    const total = itemTotal(it);
    if (rows.length > 0 && rows.length !== total) {
      warns.push(`${rows.length} ${rows.length === 1 ? 'tombo' : 'tombos'} para ${total} ${it.unit || 'un'}`);
    }
    const done = new Set();
    for (const r of rows) {
      const k = tomboKey(r.tombo);
      if (!k || done.has(k)) continue;
      done.add(k);
      const list = owners.get(k) ?? [];
      const mine = list.filter((o) => o.id === it.id).length;
      const others = [...new Set(list.filter((o) => o.id !== it.id).map((o) => o.name))];
      if (mine > 1) warns.push(`tombo ${r.tombo} repetido`);
      if (others.length) warns.push(`tombo ${r.tombo} repetido em ${others.join(', ')}`);
    }
    out.set(it.id, warns);
  }
  return out;
}
