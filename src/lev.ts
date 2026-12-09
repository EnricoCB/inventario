// Cálculos do levantamento no front (espelho de server/levantamento.js, para a prévia do encerramento).
import type { Andamento, Item, Movement, Resumo, Unidades } from './types';
import { compareCategory, fisico, total } from './types';

export const SEM_LOCAL = '(sem local)';

export type NaoEncontrado = Resumo['naoEncontrados'][number];

/**
 * Itens zerados ao iniciar que seguem sem nada aqui: em uso + defeito + descarte = 0 (o que está
 * emprestado não conta — mesma regra do resumo do servidor e da planilha).
 */
export function naoEncontrados(zerar: Movement[], items: Item[]): NaoEncontrado[] {
  const byId = new Map(items.map((it) => [it.id, it]));
  const out: NaoEncontrado[] = [];
  const seen = new Set<number>();
  for (const z of zerar) {
    if (z.kind !== 'zerar' || seen.has(z.itemId)) continue;
    seen.add(z.itemId);
    const it = byId.get(z.itemId);
    if (!it || fisico(it) !== 0) continue;
    const emp = z.dEmprestado ?? 0;
    out.push({ id: it.id, name: it.name, category: it.category, antes: -(z.delta + z.dDefeito + z.dDescarte) + emp, emprestadoAntes: emp });
  }
  return out.sort((a, b) => compareCategory(a.category, b.category) || a.name.localeCompare(b.name, 'pt-BR'));
}

const emptyUnidades = (): Unidades & { emprestado: number } => ({ uso: 0, defeito: 0, descarte: 0, emprestado: 0, total: 0 });

/** Prévia do resumo que o servidor congela ao encerrar (mesmo cálculo de buildResumo). */
export function resumoPreview(items: Item[], and: Andamento, nf: NaoEncontrado[]): Resumo {
  const unidades = emptyUnidades();
  const cat = new Map<string, ReturnType<typeof emptyUnidades> & { categoria: string; tipos: number }>();
  const loc = new Map<string, ReturnType<typeof emptyUnidades> & { local: string; tipos: number }>();
  let tipos = 0;
  for (const it of items) {
    const t = total(it);
    if (t === 0) continue;
    tipos += 1;
    const c = cat.get(it.category) ?? { categoria: it.category, tipos: 0, ...emptyUnidades() };
    const l = loc.get(it.location || SEM_LOCAL) ?? { local: it.location || SEM_LOCAL, tipos: 0, ...emptyUnidades() };
    for (const g of [unidades, c, l]) {
      g.uso += it.qty;
      g.defeito += it.qtyDefeito;
      g.descarte += it.qtyDescarte;
      g.emprestado += it.qtyEmprestado ?? 0;
      g.total += t;
    }
    c.tipos += 1;
    l.tipos += 1;
    cat.set(c.categoria, c);
    loc.set(l.local, l);
  }
  return {
    tipos,
    unidades,
    porCategoria: [...cat.values()].sort((a, b) => compareCategory(a.categoria, b.categoria)),
    porLocal: [...loc.values()].sort((a, b) => a.local.localeCompare(b.local, 'pt-BR')),
    porPessoa: and.porPessoa,
    registros: and.registros,
    tiposRegistrados: and.tipos,
    zerados: and.zerados,
    naoEncontrados: nf,
  };
}

/** Dispara o download de um link autenticado pelo cookie (igual a um <a href download>). */
export function triggerDownload(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
