// Códigos de barras / QR: ler de uma FOTO (funciona sem HTTPS, ao contrário da câmera ao vivo) e
// gerar os QR das etiquetas. O QR do app é um link: http://IP:3001/?item=12 ou ?local=Armário%20A —
// a câmera comum do celular já abre o app direto no item ou no local.
import qrcode from 'qrcode-generator';
import JsBarcode from 'jsbarcode';
import type { Item, Kit, Patrimonio } from './types';
import { acharPatrimonio, parsePatrimonios, rotuloPatrimonio } from './types';

type Fonte = { img: CanvasImageSource; w: number; h: number; close: () => void };

async function abrir(file: Blob): Promise<Fonte> {
  if (typeof createImageBitmap === 'function') {
    try {
      const b = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { img: b, w: b.width, h: b.height, close: () => b.close() };
    } catch {
      /* tenta pelo <img> */
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  return { img, w: img.naturalWidth, h: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
}

/** Redimensiona para `max` px no lado maior (só reduz, a menos que `ampliar`: imagem pequena/recortada). */
function canvasDe(f: Fonte, max: number, ampliar = false): HTMLCanvasElement {
  const k = ampliar ? max / Math.max(f.w, f.h) : Math.min(1, max / Math.max(f.w, f.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(f.w * k));
  c.height = Math.max(1, Math.round(f.h * k));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  // fundo branco + borda branca: o leitor precisa da "zona quieta" em volta do QR
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = !ampliar;
  ctx.drawImage(f.img, 0, 0, c.width, c.height);
  return c;
}

function comMargem(src: HTMLCanvasElement, m: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width + 2 * m;
  c.height = src.height + 2 * m;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, m, m);
  return c;
}

interface Detector {
  detect(src: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

/** Lê o primeiro código (QR, Code 128, EAN, Data Matrix…) da foto. null = nenhum encontrado. */
export async function lerCodigoDaFoto(file: Blob): Promise<string | null> {
  const f = await abrir(file);
  try {
    // 1) leitor nativo do navegador (Chrome do Android): rápido e bom com foto torta
    const BD = (window as unknown as { BarcodeDetector?: new (o?: unknown) => Detector }).BarcodeDetector;
    if (BD) {
      try {
        const found = await new BD().detect(canvasDe(f, 2000));
        if (found[0]?.rawValue) return found[0].rawValue.trim();
      } catch {
        /* cai no ZXing */
      }
    }
    // 2) ZXing em JavaScript (iPhone e navegadores sem o leitor nativo); carregado só quando usado
    const Z = await import('@zxing/library');
    const hints = new Map();
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader();
    reader.setHints(hints);
    const pequena = Math.max(f.w, f.h) < 700;
    const tentativas: HTMLCanvasElement[] = [
      canvasDe(f, 1600),
      canvasDe(f, 1000),
      ...(pequena ? [comMargem(canvasDe(f, 800, true), 40), comMargem(canvasDe(f, 400, true), 24)] : [canvasDe(f, 2400)]),
    ];
    for (const c of tentativas) {
      try {
        const src = new Z.HTMLCanvasElementLuminanceSource(c);
        const r = reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src)));
        if (r?.getText()) return r.getText().trim();
      } catch {
        /* tenta outro tamanho */
      }
    }
    return null;
  } finally {
    f.close();
  }
}

/** QR em SVG (string), escalável. */
export function qrSvg(texto: string): string {
  const q = qrcode(0, 'M');
  q.addData(texto, 'Byte');
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

/**
 * Código de barras (Code 128) em SVG (string). Leitor USB "pistola" ou a foto no app lê o texto:
 * ITEM-12 (item) ou LOCAL-ARMARIO A (local, sem acentos).
 */
export function barrasSvg(texto: string): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(svg, texto, {
    format: 'CODE128',
    width: 2,
    height: 50,
    margin: 0,
    displayValue: true,
    font: 'JetBrains Mono, monospace',
    fontSize: 14,
    textMargin: 2,
  });
  // escalável: o CSS da etiqueta decide o tamanho
  const w = svg.getAttribute('width');
  const h = svg.getAttribute('height');
  if (w && h) {
    svg.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.removeAttribute('width');
    svg.removeAttribute('height');
  }
  return svg.outerHTML;
}

/** Texto do código de barras do item. */
export const codigoItem = (id: number) => `ITEM-${id}`;
/** Texto do código de barras do kit de empréstimo: bipado no Novo empréstimo, põe o kit inteiro na lista. */
export const codigoKit = (id: number) => `KIT-${id}`;

/** Texto do código de barras do local: Code 128 só tem ASCII (sem acento, "·" vira "-"). */
export function codigoLocal(local: string): string {
  const ascii = local
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]+/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return `LOCAL-${ascii}`;
}

export const linkItem = (base: string, id: number) => `${base.replace(/\/+$/, '')}/?item=${id}`;
export const linkLocal = (base: string, local: string) =>
  `${base.replace(/\/+$/, '')}/?local=${encodeURIComponent(local)}`;
/** QR do kit: a câmera do celular abre o Novo empréstimo já com o kit */
export const linkKit = (base: string, id: number) => `${base.replace(/\/+$/, '')}/?kit=${id}`;

/**
 * Código do próprio app → o que abrir. Outros textos → null.
 * - link do QR: ?item=12 / ?local=Armário A / ?kit=3
 * - código de barras: ITEM-12 / KIT-3 / LOCAL-ARMARIO A (localCodigo: comparar com codigoLocal de cada local)
 */
export function lerLinkDoApp(texto: string): { item?: number; kit?: number; local?: string; localCodigo?: string } | null {
  const t = texto.trim();
  const mi = /^ITEM-?(\d+)$/i.exec(t);
  if (mi) return { item: Number(mi[1]) };
  const mk = /^KIT-?(\d+)$/i.exec(t);
  if (mk) return { kit: Number(mk[1]) };
  if (/^LOCAL-/i.test(t)) return { localCodigo: t.toUpperCase() };
  try {
    const u = new URL(texto);
    const item = Number.parseInt(u.searchParams.get('item') ?? '', 10);
    if (item > 0) return { item };
    const kit = Number.parseInt(u.searchParams.get('kit') ?? '', 10);
    if (kit > 0) return { kit };
    const local = u.searchParams.get('local');
    if (local) return { local };
  } catch {
    /* não é URL */
  }
  return null;
}

/** O que um código lido quer dizer no app (veja resolverCodigo). */
export interface CodigoLido {
  /** item: etiqueta ITEM-n, QR do app (?item=) ou tombo / nº de série exato */
  item?: Item;
  /** quando o código é um tombo ou nº de série: o tombo daquele bem (como aparece nos chips e no termo) */
  tombo?: string;
  /** a linha de patrimônio do bem lido (a observação diz se tem defeito) */
  patrimonio?: Patrimonio;
  /** local: QR do app (?local=) ou etiqueta LOCAL-… */
  local?: string;
  /** kit de empréstimo: etiqueta KIT-n ou QR do app (?kit=) */
  kit?: Kit;
  /** era um código do app, mas o item, o local ou o kit não existe (mais) */
  inexistente?: 'item' | 'local' | 'kit';
  /** o texto lido (para as mensagens) */
  codigo: string;
}

/**
 * Código lido (leitor USB "pistola", foto, QR, digitado) → o que ele é no app:
 *  - ITEM-12 ou o link do QR (?item=12): o item;
 *  - KIT-3 ou o link do QR (?kit=3): o kit (entre os `kits` em uso; excluído → inexistente 'kit');
 *  - LOCAL-ARMARIO A (comparado com codigoLocal de cada local dos itens) ou ?local=Armário A: o local;
 *  - tombo ou nº de série INTEIRO de uma linha de patrimônio ("4522", "SN 8H2L1", "8H2L1"): o item, com o tombo.
 * null: nem código do app nem tombo exato de um só item (a tela cai na busca por texto).
 */
export function resolverCodigo(texto: string, items: Item[], kits: Kit[] = []): CodigoLido | null {
  const codigo = texto.trim();
  if (!codigo) return null;
  const link = lerLinkDoApp(codigo);
  if (link?.item) {
    const item = items.find((i) => i.id === link.item);
    return item ? { item, codigo } : { inexistente: 'item', codigo };
  }
  if (link?.kit) {
    const kit = kits.find((k) => k.id === link.kit);
    return kit ? { kit, codigo } : { inexistente: 'kit', codigo: codigoKit(link.kit) };
  }
  if (link?.localCodigo) {
    // código de barras do local (sem acentos): acha o local de verdade pelo mesmo cálculo
    const locais = [...new Set(items.map((i) => i.location.trim()).filter(Boolean))];
    const local = locais.find((l) => codigoLocal(l) === link.localCodigo);
    return local ? { local, codigo } : { inexistente: 'local', codigo: link.localCodigo };
  }
  if (link?.local) return { local: link.local, codigo };
  let achado: CodigoLido | null = null;
  for (const item of items) {
    const p = acharPatrimonio(parsePatrimonios(item.patrimonios), codigo);
    if (!p) continue;
    if (achado && achado.item !== item) return null; // o mesmo tombo em dois itens: a busca mostra os dois
    achado ??= { item, tombo: rotuloPatrimonio(p), patrimonio: p, codigo };
  }
  return achado;
}

/** Vibração curta de confirmação (celular com suporte; no computador não faz nada). */
export function vibrarLeitura(ok = true) {
  try {
    navigator.vibrate?.(ok ? 30 : [40, 60, 40]);
  } catch {
    /* sem vibração */
  }
}
