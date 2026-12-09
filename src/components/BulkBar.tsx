import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { LoteAcao } from '../api';
import { Icon } from './Icons';
import { Sheet } from './Sheet';
import { Exit, useClosing } from './Motion';
import { LocationInput } from './fields';
import { usePerm } from '../permissoes';

interface Props {
  count: number;
  /** todos os itens visíveis já estão marcados */
  allVisible: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onCancel: () => void;
  categories: string[];
  locations: string[];
  onApply: (acao: LoteAcao, valor: string | boolean) => Promise<boolean>;
  onEtiquetas: () => void;
}

type Pending = null | 'local' | 'categoria' | 'repor' | 'descarte';

/** Barra de ações em lote (embaixo), com um painel curto para escolher o valor de cada ação. */
export function BulkBar(p: Props) {
  const closing = useClosing();
  const perm = usePerm();
  // sem 'estoque.lote' (bolsista, só consulta): a seleção serve só para imprimir etiquetas
  const podeLote = perm.pode('estoque.lote');
  const [open, setOpen] = useState<Pending>(null);
  const [local, setLocal] = useState('');
  const [categoria, setCategoria] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = async (acao: LoteAcao, valor: string | boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (await p.onApply(acao, valor)) setOpen(null);
    } finally {
      setBusy(false);
    }
  };

  const none = p.count === 0;
  return (
    <>
      {createPortal(
      <div className={`bulk-bar screen-only${closing ? ' closing' : ''}`} role="toolbar" aria-label="Ações em lote">
        <div className="bulk-info">
          <button type="button" className="bulk-x" onClick={p.onCancel} aria-label="Sair da seleção">
            <Icon name="x" />
          </button>
          <b>{p.count}</b> {p.count === 1 ? 'selecionado' : 'selecionados'}
          <button type="button" className="link-btn bulk-all" onClick={p.allVisible ? p.onClear : p.onSelectAll}>
            {p.allVisible ? 'Desmarcar todos' : 'Marcar todos'}
          </button>
        </div>
        <div className="bulk-actions">
          {podeLote ? (
            <>
              <button type="button" className="bulk-btn" disabled={none} onClick={() => setOpen('local')}>
                <Icon name="pin" /> Local
              </button>
              <button type="button" className="bulk-btn" disabled={none} onClick={() => setOpen('categoria')}>
                <Icon name="tag" /> Categoria
              </button>
              <button type="button" className="bulk-btn" disabled={none} onClick={() => setOpen('repor')}>
                <Icon name="arrowUpDown" /> Reposição
              </button>
              <button type="button" className="bulk-btn" disabled={none} onClick={() => setOpen('descarte')}>
                <Icon name="box" /> Descarte
              </button>
            </>
          ) : (
            <span className="bulk-perm" title={perm.motivo('estoque.lote')}>
              <Icon name="lock" size={14} /> {perm.perfil}: só etiquetas
            </span>
          )}
          <button type="button" className="bulk-btn" disabled={none} onClick={p.onEtiquetas}>
            <Icon name="qr" /> Etiquetas
          </button>
        </div>
      </div>,
        document.body
      )}

      <Exit show={open === 'local'}>
      {open === 'local' && (
        <Sheet
          title={`Mudar o local de ${p.count} ${p.count === 1 ? 'item' : 'itens'}`}
          onClose={() => setOpen(null)}
          escClose
          footer={
            <>
              <button type="button" className="btn-cancel" onClick={() => setOpen(null)}>Cancelar</button>
              <div className="sheet-foot-spacer" />
              <button type="button" className="btn-save" disabled={busy} onClick={() => apply('local', local.trim())}>
                Mudar local
              </button>
            </>
          }
        >
          <label className="field-label">Novo local</label>
          <LocationInput value={local} onChange={setLocal} options={p.locations} />
          <div className="field-hint">Vazio = tirar o local dos itens. Dá para desfazer logo depois.</div>
        </Sheet>
      )}
      </Exit>

      <Exit show={open === 'categoria'}>
      {open === 'categoria' && (
        <Sheet
          title={`Mudar a categoria de ${p.count} ${p.count === 1 ? 'item' : 'itens'}`}
          onClose={() => setOpen(null)}
          escClose
          footer={
            <>
              <button type="button" className="btn-cancel" onClick={() => setOpen(null)}>Cancelar</button>
              <div className="sheet-foot-spacer" />
              <button type="button" className="btn-save" disabled={busy || !categoria} onClick={() => apply('categoria', categoria)}>
                Mudar categoria
              </button>
            </>
          }
        >
          <label className="field-label">Nova categoria</label>
          <select className="field-select" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="" disabled>Escolha…</option>
            {p.categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </Sheet>
      )}
      </Exit>

      <Exit show={open === 'repor'}>
      {open === 'repor' && (
        <Sheet
          title="Precisa de reposição / substituição?"
          sub={`${p.count} ${p.count === 1 ? 'item' : 'itens'}`}
          onClose={() => setOpen(null)}
          escClose
          footer={<button type="button" className="btn-cancel" onClick={() => setOpen(null)}>Cancelar</button>}
        >
          <div className="bulk-choices">
            <button type="button" className="bulk-choice" disabled={busy} onClick={() => apply('repor', true)}>
              <b>Marcar para reposição</b>
              <span>Aparecem como REPOR e entram na lista de faltas.</span>
            </button>
            <button type="button" className="bulk-choice" disabled={busy} onClick={() => apply('repor', false)}>
              <b>Tirar a marca</b>
              <span>Voltam a depender só do estoque mínimo.</span>
            </button>
          </div>
        </Sheet>
      )}
      </Exit>

      <Exit show={open === 'descarte'}>
      {open === 'descarte' && (
        <Sheet
          title="Mandar para descarte"
          sub={`${p.count} ${p.count === 1 ? 'item' : 'itens'}`}
          onClose={() => setOpen(null)}
          escClose
          footer={<button type="button" className="btn-cancel" onClick={() => setOpen(null)}>Cancelar</button>}
        >
          <div className="bulk-choices">
            <button type="button" className="bulk-choice" disabled={busy} onClick={() => apply('descarte', 'defeito')}>
              <b>Só os com defeito</b>
              <span>A quantidade "com defeito" passa para "para descarte".</span>
            </button>
            <button type="button" className="bulk-choice danger" disabled={busy} onClick={() => apply('descarte', 'tudo')}>
              <b>Tudo</b>
              <span>Em uso e com defeito passam para "para descarte".</span>
            </button>
          </div>
        </Sheet>
      )}
      </Exit>
    </>
  );
}
