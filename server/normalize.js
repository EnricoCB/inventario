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

/**
 * Chave da conferência com a relação de bens (SUAP/planilha): a de tomboKey e, além dela, sem o ponto de
 * milhar ("123.456" → "123456") e, se só tiver dígitos, sem zeros à esquerda ("004521" → "4521": a
 * planilha guarda o tombo como número e perde os zeros). '' = não é tombo (sem dígito).
 */
export function chaveConferencia(tombo) {
  let k = tomboKey(tombo);
  if (!k) return '';
  if (/^\d{1,3}(\.\d{3})+$/.test(k)) k = k.replace(/\./g, '');
  if (/^\d+$/.test(k)) k = k.replace(/^0+(?=\d)/, '');
  return k;
}

// ---------- tombos nos empréstimos (MESMO algoritmo em src/types.ts) ----------

/** Tombos de uma linha de empréstimo ("5110, 5111", com ; ou um por linha) → ['5110', '5111']. */
export function listaTombos(s) {
  return String(s ?? '')
    .split(/[,;\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Chave para comparar tombo / nº de série: sem acento, caixa e espaços, e sem o "SN" da frente. */
export function chaveTombo(t) {
  return normalizeName(t).replace(/^sn[\s:.#-]*/, '').replace(/\s+/g, '');
}

/** Como o bem aparece (chip, termo): o tombo, se tiver número; senão o nº de série. '' = sem identificação. */
export function rotuloPatrimonio(p) {
  if (tomboKey(p.tombo)) return p.tombo;
  return p.serie || '';
}

/** A linha de patrimônio cujo tombo (de verdade) ou nº de série é exatamente `codigo`; null se nenhuma. */
export function acharPatrimonio(rows, codigo) {
  const k = chaveTombo(codigo);
  if (!k) return null;
  return rows.find((p) => (tomboKey(p.tombo) && chaveTombo(p.tombo) === k) || (p.serie && chaveTombo(p.serie) === k)) ?? null;
}

/**
 * Observação do patrimônio que indica problema: 'perdido' (extraviado, furtado, não devolvido) ou
 * 'defeito' (não liga, quebrado, trincado…); null = nada indicado.
 */
export function problemaPatrimonio(obs) {
  const o = normalizeName(obs);
  if (!o) return null;
  if (/perdid|extraviad|furtad|roubad|nao devolvid/.test(o)) return 'perdido';
  if (/defeit|nao liga|quebrad|trincad|queimad|sem imagem|nao da imagem|nao funciona|estufad|mau contato|danificad|nao carrega/.test(o)) {
    return 'defeito';
  }
  return null;
}

/**
 * Acrescenta uma nota à observação da linha de patrimônio do bem `codigo` (formato "TOMBO | SN | obs"
 * preservado; uma obs "ok" é trocada pela nota). Devolve o texto novo, ou null se o bem não está lá.
 */
export function anotarPatrimonio(text, codigo, nota) {
  const linhas = patrimonioLines(text);
  const rows = linhas.map((l) => parsePatrimonios(l)[0]);
  const alvo = acharPatrimonio(rows, codigo);
  if (!alvo) return null;
  const i = rows.indexOf(alvo);
  const limpa = String(nota).replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const obs = alvo.obs && normalizeName(alvo.obs) !== 'ok' ? `${alvo.obs}; ${limpa}` : limpa;
  linhas[i] = [alvo.tombo, alvo.serie, obs].join(' | ').replace(/\|\s+\|/, '| |').trim();
  return linhas.join('\n');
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
    // o bem perdido continua na lista (o patrimônio precisa do tombo), mas já não conta no total
    const presentes = rows.filter((r) => problemaPatrimonio(r.obs) !== 'perdido').length;
    if (rows.length > 0 && presentes !== total) {
      warns.push(`${presentes} ${presentes === 1 ? 'tombo' : 'tombos'} para ${total} ${it.unit || 'un'}`);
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
