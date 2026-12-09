import { useEffect, useMemo, useState } from 'react';
import type { Item, Kit } from '../types';
import { resumoKit } from '../types';
import { api } from '../api';
import { barrasSvg, codigoItem, codigoKit, codigoLocal, linkItem, linkKit, linkLocal, qrSvg } from '../codigos';
import { Sheet } from './Sheet';

export type TipoCodigo = 'qr' | 'barras' | 'ambos';

export interface EtiquetasJob {
  base: string;
  tamanho: 'p' | 'g';
  /** QR (abre pelo celular), código de barras (leitor USB/"pistola") ou os dois */
  codigo: TipoCodigo;
  itens: Item[];
  locais: string[];
  /** kits de empréstimo: KIT-nº (bipado no Novo empréstimo põe o kit inteiro) */
  kits?: Kit[];
}

const isLocalhost = (u: string) => /\/\/(localhost|127\.|\[::1\])/.test(u);

/**
 * Configura e manda imprimir etiquetas com QR.
 * - itens: o QR abre o item no app (câmera comum do celular ou "Ler código");
 * - locais: o QR abre o app filtrado no local, e o próximo registro já vem com ele;
 * - kits: o código KIT-nº, bipado no Novo empréstimo, põe o kit inteiro na lista (o QR abre o Novo
 *   empréstimo já com o kit).
 */
export function EtiquetasSheet({
  itens,
  todosItens,
  locais,
  kits = [],
  kitsIniciais,
  onPrint,
  onClose,
}: {
  /** itens pré-escolhidos (seleção ou item do drawer); vazio = escolher na tela */
  itens: Item[];
  todosItens: Item[];
  locais: string[];
  kits?: Kit[];
  /** aberto pela tela de kits: começa na aba Kits com estes marcados */
  kitsIniciais?: number[];
  onPrint: (job: EtiquetasJob) => void;
  onClose: () => void;
}) {
  const [tipo, setTipo] = useState<'itens' | 'locais' | 'kits'>(kitsIniciais?.length ? 'kits' : 'itens');
  const [kitsMarcados, setKitsMarcados] = useState<Set<number>>(() => new Set(kitsIniciais?.length ? kitsIniciais : kits.map((k) => k.id)));
  const [enderecos, setEnderecos] = useState<string[]>([]);
  const [base, setBase] = useState(window.location.origin);
  const [tamanho, setTamanho] = useState<'p' | 'g'>('p');
  const [codigo, setCodigo] = useState<TipoCodigo>(() => {
    try {
      const v = localStorage.getItem('estoque.etiquetaCodigo');
      return v === 'barras' || v === 'ambos' ? v : 'qr';
    } catch {
      return 'qr';
    }
  });
  const escolherCodigo = (c: TipoCodigo) => {
    setCodigo(c);
    try {
      localStorage.setItem('estoque.etiquetaCodigo', c);
    } catch {
      /* sem armazenamento */
    }
  };
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set(locais));
  const lista = itens.length ? itens : todosItens;

  useEffect(() => {
    api
      .rede()
      .then(({ enderecos }) => {
        setEnderecos(enderecos);
        // impressão feita na própria máquina do servidor (localhost): o QR precisa do IP da rede
        if (isLocalhost(window.location.origin) && enderecos[0]) setBase(enderecos[0]);
      })
      .catch(() => {});
  }, []);

  const opcoes = useMemo(() => [...new Set([window.location.origin, ...enderecos])], [enderecos]);
  const kitsEscolhidos = kits.filter((k) => kitsMarcados.has(k.id));
  const n = tipo === 'itens' ? lista.length : tipo === 'locais' ? marcados.size : kitsEscolhidos.length;

  return (
    <Sheet
      title="Etiquetas"
      sub="Com QR (a câmera do celular abre o app) e/ou código de barras (leitor USB)"
      onClose={onClose}
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button
            type="button"
            className="btn-save"
            disabled={n === 0}
            onClick={() =>
              onPrint({
                base,
                tamanho,
                codigo,
                itens: tipo === 'itens' ? lista : [],
                locais: tipo === 'locais' ? locais.filter((l) => marcados.has(l)) : [],
                kits: tipo === 'kits' ? kitsEscolhidos : [],
              })
            }
          >
            Imprimir {n} {n === 1 ? 'etiqueta' : 'etiquetas'}
          </button>
        </>
      }
    >
      <div className={`seg-big${kits.length ? ' seg-3' : ''}`}>
        <button type="button" className={tipo === 'itens' ? 'active' : ''} onClick={() => setTipo('itens')}>
          Itens ({lista.length})
        </button>
        <button type="button" className={tipo === 'locais' ? 'active' : ''} onClick={() => setTipo('locais')}>
          Locais ({locais.length})
        </button>
        {kits.length > 0 && (
          <button type="button" className={tipo === 'kits' ? 'active' : ''} onClick={() => setTipo('kits')}>
            Kits ({kits.length})
          </button>
        )}
      </div>

      {tipo === 'itens' ? (
        <div className="field-hint">
          {itens.length
            ? `${itens.length} ${itens.length === 1 ? 'item escolhido' : 'itens escolhidos'}.`
            : 'Todos os itens da lista atual (use a busca, os filtros ou "Selecionar" para escolher menos).'}
        </div>
      ) : tipo === 'kits' ? (
        <div className="etq-locais">
          <div className="etq-locais-head">
            <button type="button" className="link-btn" onClick={() => setKitsMarcados(new Set(kits.map((k) => k.id)))}>Marcar todos</button>
            <button type="button" className="link-btn" onClick={() => setKitsMarcados(new Set())}>Desmarcar</button>
          </div>
          {kits.map((k) => (
            <label key={k.id} className="check-row">
              <input
                type="checkbox"
                checked={kitsMarcados.has(k.id)}
                onChange={(e) =>
                  setKitsMarcados((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(k.id);
                    else next.delete(k.id);
                    return next;
                  })
                }
              />
              <span>
                {k.nome} <span className="etq-kit-cod">{codigoKit(k.id)}</span>
              </span>
            </label>
          ))}
        </div>
      ) : locais.length === 0 ? (
        <div className="field-hint">Nenhum local cadastrado nos itens ainda.</div>
      ) : (
        <div className="etq-locais">
          <div className="etq-locais-head">
            <button type="button" className="link-btn" onClick={() => setMarcados(new Set(locais))}>Marcar todos</button>
            <button type="button" className="link-btn" onClick={() => setMarcados(new Set())}>Desmarcar</button>
          </div>
          {locais.map((l) => (
            <label key={l} className="check-row">
              <input
                type="checkbox"
                checked={marcados.has(l)}
                onChange={(e) =>
                  setMarcados((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(l);
                    else next.delete(l);
                    return next;
                  })
                }
              />
              <span>{l}</span>
            </label>
          ))}
        </div>
      )}

      <div>
        <label className="field-label">Código</label>
        <div className="seg-big seg-3">
          <button type="button" className={codigo === 'qr' ? 'active' : ''} onClick={() => escolherCodigo('qr')}>
            QR
          </button>
          <button type="button" className={codigo === 'barras' ? 'active' : ''} onClick={() => escolherCodigo('barras')}>
            Barras
          </button>
          <button type="button" className={codigo === 'ambos' ? 'active' : ''} onClick={() => escolherCodigo('ambos')}>
            QR + barras
          </button>
        </div>
        <div className="field-hint">
          {codigo === 'qr'
            ? 'O QR abre o app pela câmera comum do celular.'
            : codigo === 'barras'
              ? 'Código de barras (Code 128) para leitor USB tipo "pistola" ou pelo botão Ler código. Itens: ITEM-nº; locais: LOCAL-NOME; kits: KIT-nº.'
              : 'QR para o celular e código de barras para o leitor USB, na mesma etiqueta.'}
          {codigo !== 'qr' && tipo === 'locais' && ' Nomes de local longos geram barras largas: prefira a etiqueta grande.'}
          {tipo === 'kits' && ' A etiqueta do kit, bipada no Novo empréstimo, põe o kit inteiro na lista.'}
        </div>
      </div>

      <div>
        <label className="field-label">Tamanho</label>
        <div className="seg-big">
          <button type="button" className={tamanho === 'p' ? 'active' : ''} onClick={() => setTamanho('p')}>
            Pequena (3 por linha)
          </button>
          <button type="button" className={tamanho === 'g' ? 'active' : ''} onClick={() => setTamanho('g')}>
            Grande (2 por linha)
          </button>
        </div>
      </div>

      <div>
        <label className="field-label">Endereço do app no QR</label>
        <select className="field-select" value={base} onChange={(e) => setBase(e.target.value)}>
          {opcoes.map((o) => (
            <option key={o} value={o}>
              {o}
              {isLocalhost(o) ? ' (só funciona nesta máquina)' : ''}
            </option>
          ))}
        </select>
        {isLocalhost(base) && (
          <div className="reg-notice">
            Com "localhost" o QR não abre nos celulares. Escolha o endereço com o IP da rede (ex.: http://192.168…).
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** Folha de etiquetas (só na impressão). */
export function EtiquetasPrint({ job, org }: { job: EtiquetasJob; org: string }) {
  const qr = job.codigo !== 'barras';
  const barras = job.codigo !== 'qr';
  const etq = (key: string, link: string, cod: string, txt: React.ReactNode, local = false) => (
    <div key={key} className={`etq${local ? ' etq-local' : ''}${barras ? ' com-barras' : ''}${qr ? '' : ' sem-qr'}`}>
      <div className="etq-top">
        {qr && <div className="etq-qr" dangerouslySetInnerHTML={{ __html: qrSvg(link) }} />}
        <div className="etq-txt">{txt}</div>
      </div>
      {barras && <div className="etq-barras" dangerouslySetInnerHTML={{ __html: barrasSvg(cod) }} />}
    </div>
  );
  return (
    <div className={`print-only etq-sheet etq-${job.tamanho}`}>
      {job.itens.map((it) =>
        etq(
          `i${it.id}`,
          linkItem(job.base, it.id),
          codigoItem(it.id),
          <>
            <div className="etq-name">{it.name}</div>
            <div className="etq-sub">{it.category}</div>
            {it.location && <div className="etq-sub">{it.location}</div>}
            <div className="etq-foot">
              {org} · nº {it.id}
            </div>
          </>
        )
      )}
      {job.locais.map((l) =>
        etq(
          `l${l}`,
          linkLocal(job.base, l),
          codigoLocal(l),
          <>
            <div className="etq-kicker">Local</div>
            <div className="etq-name">{l}</div>
            <div className="etq-foot">{org}</div>
          </>,
          true
        )
      )}
      {(job.kits ?? []).map((k) =>
        etq(
          `k${k.id}`,
          linkKit(job.base, k.id),
          codigoKit(k.id),
          <>
            <div className="etq-kicker">Kit de empréstimo</div>
            <div className="etq-name">{k.nome}</div>
            <div className="etq-sub etq-kit-itens">{resumoKit(k)}</div>
            <div className="etq-foot">
              {org} · {codigoKit(k.id)}
            </div>
          </>
        )
      )}
    </div>
  );
}
