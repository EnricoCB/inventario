import { useEffect, useMemo, useState } from 'react';
import type { Item } from '../types';
import { api } from '../api';
import { linkItem, linkLocal, qrSvg } from '../codigos';
import { Sheet } from './Sheet';

export interface EtiquetasJob {
  base: string;
  tamanho: 'p' | 'g';
  itens: Item[];
  locais: string[];
}

const isLocalhost = (u: string) => /\/\/(localhost|127\.|\[::1\])/.test(u);

/**
 * Configura e manda imprimir etiquetas com QR.
 * - itens: o QR abre o item no app (câmera comum do celular ou "Ler código");
 * - locais: o QR abre o app filtrado no local, e o próximo registro já vem com ele.
 */
export function EtiquetasSheet({
  itens,
  todosItens,
  locais,
  onPrint,
  onClose,
}: {
  /** itens pré-escolhidos (seleção ou item do drawer); vazio = escolher na tela */
  itens: Item[];
  todosItens: Item[];
  locais: string[];
  onPrint: (job: EtiquetasJob) => void;
  onClose: () => void;
}) {
  const [tipo, setTipo] = useState<'itens' | 'locais'>(itens.length ? 'itens' : 'itens');
  const [enderecos, setEnderecos] = useState<string[]>([]);
  const [base, setBase] = useState(window.location.origin);
  const [tamanho, setTamanho] = useState<'p' | 'g'>('p');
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
  const n = tipo === 'itens' ? lista.length : marcados.size;

  return (
    <Sheet
      title="Etiquetas com QR"
      sub="Cole nos itens e nas prateleiras; a câmera do celular abre o app direto"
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
                itens: tipo === 'itens' ? lista : [],
                locais: tipo === 'locais' ? locais.filter((l) => marcados.has(l)) : [],
              })
            }
          >
            Imprimir {n} {n === 1 ? 'etiqueta' : 'etiquetas'}
          </button>
        </>
      }
    >
      <div className="seg-big">
        <button type="button" className={tipo === 'itens' ? 'active' : ''} onClick={() => setTipo('itens')}>
          Itens ({lista.length})
        </button>
        <button type="button" className={tipo === 'locais' ? 'active' : ''} onClick={() => setTipo('locais')}>
          Locais ({locais.length})
        </button>
      </div>

      {tipo === 'itens' ? (
        <div className="field-hint">
          {itens.length
            ? `${itens.length} ${itens.length === 1 ? 'item escolhido' : 'itens escolhidos'}.`
            : 'Todos os itens da lista atual (use a busca, os filtros ou "Selecionar" para escolher menos).'}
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
  return (
    <div className={`print-only etq-sheet etq-${job.tamanho}`}>
      {job.itens.map((it) => (
        <div key={`i${it.id}`} className="etq">
          <div className="etq-qr" dangerouslySetInnerHTML={{ __html: qrSvg(linkItem(job.base, it.id)) }} />
          <div className="etq-txt">
            <div className="etq-name">{it.name}</div>
            <div className="etq-sub">{it.category}</div>
            {it.location && <div className="etq-sub">{it.location}</div>}
            <div className="etq-foot">
              {org} · nº {it.id}
            </div>
          </div>
        </div>
      ))}
      {job.locais.map((l) => (
        <div key={`l${l}`} className="etq etq-local">
          <div className="etq-qr" dangerouslySetInnerHTML={{ __html: qrSvg(linkLocal(job.base, l)) }} />
          <div className="etq-txt">
            <div className="etq-kicker">Local</div>
            <div className="etq-name">{l}</div>
            <div className="etq-foot">{org}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
