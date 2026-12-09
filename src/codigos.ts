// Códigos de barras / QR: ler de uma FOTO (funciona sem HTTPS, ao contrário da câmera ao vivo) e
// gerar os QR das etiquetas. O QR do app é um link: http://IP:3001/?item=12 ou ?local=Armário%20A —
// a câmera comum do celular já abre o app direto no item ou no local.
import qrcode from 'qrcode-generator';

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

export const linkItem = (base: string, id: number) => `${base.replace(/\/+$/, '')}/?item=${id}`;
export const linkLocal = (base: string, local: string) =>
  `${base.replace(/\/+$/, '')}/?local=${encodeURIComponent(local)}`;

/** Link do próprio app (?item= / ?local=) → o que abrir. Outros textos → null. */
export function lerLinkDoApp(texto: string): { item?: number; local?: string } | null {
  try {
    const u = new URL(texto);
    const item = Number.parseInt(u.searchParams.get('item') ?? '', 10);
    if (item > 0) return { item };
    const local = u.searchParams.get('local');
    if (local) return { local };
  } catch {
    /* não é URL */
  }
  return null;
}
