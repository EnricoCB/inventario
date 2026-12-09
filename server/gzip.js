// Compressão gzip das respostas JSON grandes (zlib nativo do Node, sem dependência). Pela rede Wi-Fi
// da escola, uma lista de movimentações cai para ~1/10 do tamanho. Só comprime JSON acima de `minimo`
// bytes e quando o navegador pede (Accept-Encoding: gzip); planilhas, fotos e o front não passam aqui.
import zlib from 'node:zlib';

export const GZIP_MINIMO = 8 * 1024;

export function comprimirJson({ minimo = GZIP_MINIMO } = {}) {
  return (req, res, next) => {
    const aceita = /\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''));
    if (!aceita) return next();
    const send = res.send;
    res.send = function enviar(body) {
      if (
        typeof body === 'string' &&
        Buffer.byteLength(body) > minimo &&
        !res.getHeader('Content-Encoding') &&
        /json/i.test(String(res.getHeader('Content-Type') ?? ''))
      ) {
        res.setHeader('Content-Encoding', 'gzip');
        res.vary('Accept-Encoding');
        return send.call(this, zlib.gzipSync(body, { level: 6 }));
      }
      return send.call(this, body);
    };
    next();
  };
}
