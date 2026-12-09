// Foto do item: o aparelho reduz a imagem antes de enviar (câmera de celular gera 3–8 MB).
// Grande: até 1600px, JPEG ~0,82 (~200–400 KB). Mini (lista): até 320px (~20 KB).

export class FotoError extends Error {}

const GRANDE = 1600;
const MINI = 320;

interface Fonte {
  width: number;
  height: number;
  img: CanvasImageSource;
  close: () => void;
}

async function carregar(file: File): Promise<Fonte> {
  // createImageBitmap aplica a orientação EXIF (foto "em pé" do celular)
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { width: bmp.width, height: bmp.height, img: bmp, close: () => bmp.close() };
    } catch {
      /* tenta pelo <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, img, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new FotoError('Não foi possível abrir esta imagem. Use uma foto JPG ou PNG.');
  }
}

function paraJpeg(f: Fonte, max: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, max / Math.max(f.width, f.height));
  const w = Math.max(1, Math.round(f.width * scale));
  const h = Math.max(1, Math.round(f.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new FotoError('Este navegador não consegue processar a foto.');
  ctx.fillStyle = '#ffffff'; // PNG com transparência não fica preto no JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(f.img, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new FotoError('Não foi possível converter a foto.'))),
      'image/jpeg',
      quality
    )
  );
}

export async function prepararFoto(file: File): Promise<{ grande: Blob; mini: Blob }> {
  if (file.type && !file.type.startsWith('image/')) throw new FotoError('Escolha um arquivo de imagem.');
  const fonte = await carregar(file);
  try {
    const grande = await paraJpeg(fonte, GRANDE, 0.82);
    const mini = await paraJpeg(fonte, MINI, 0.75);
    return { grande, mini };
  } finally {
    fonte.close();
  }
}
