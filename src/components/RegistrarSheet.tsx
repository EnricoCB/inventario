import { useEffect, useMemo, useRef, useState } from 'react';
import type { Conservacao, Item, Lev } from '../types';
import { CATALOGO, PATRIMONIO_CATEGORIES, UNITS, findByName, normalizeName, patrimonioLines, total } from '../types';
import type { NewItemPayload, RegistrarPayload } from '../api';
import { fotoUrl } from '../api';
import { CameraIcon, FotoPickButton } from './Foto';
import { Sheet } from './Sheet';
import { ConservacaoSeg, LocationInput, Stepper, toCount } from './fields';

export type RegistroRequest =
  | { mode: 'novo'; data: NewItemPayload }
  | { mode: 'somar'; item: Item; data: RegistrarPayload };

/** duplicate: o POST /items voltou 409 'duplicado' com este item (o sheet passa para o modo somar). */
export type RegistroResult = { ok: true; item: Item } | { ok: false; duplicate?: Item };

interface Props {
  items: Item[];
  categories: string[];
  locations: string[];
  lev: Lev | null;
  /** nome pré-preenchido (ex.: "Registrar mais" no drawer) */
  initialName?: string;
  /** item a somar (ex.: "Registrar mais" no drawer): vale enquanto o nome digitado for o dele */
  initialItemId?: number;
  /** último local usado neste aparelho */
  initialLocation: string;
  onSubmit: (req: RegistroRequest) => Promise<RegistroResult>;
  /** envia a foto escolhida depois que o registro foi salvo (em segundo plano) */
  onFoto: (itemId: number, file: File) => Promise<boolean>;
  onClose: () => void;
}

interface Form {
  name: string;
  category: string;
  unit: string;
  min: string;
  uso: string;
  defeito: string;
  descarte: string;
  location: string;
  conservacao: Conservacao;
  patrimonios: string;
  note: string;
}

type Suggestion =
  | { kind: 'item'; name: string; item: Item; score: number }
  | { kind: 'catalogo'; name: string; category: string; score: number };

const MAX_ITEMS = 6;
const MAX_CATALOGO = 5;

function rank(name: string, q: string): number {
  const k = normalizeName(name);
  if (k === q) return 0;
  if (k.startsWith(q)) return 1;
  if (k.split(' ').some((w) => w.startsWith(q))) return 2;
  return 3;
}

export function RegistrarSheet({
  items,
  categories,
  locations,
  lev,
  initialName,
  initialItemId,
  initialLocation,
  onSubmit,
  onFoto,
  onClose,
}: Props) {
  const [form, setForm] = useState<Form>(() => ({
    name: initialName ?? '',
    category: '',
    unit: 'un',
    min: '',
    uso: '0',
    defeito: '0',
    descarte: '0',
    location: initialLocation,
    conservacao: '',
    patrimonios: '',
    note: '',
  }));
  // item escolhido pelo id (drawer ou sugestão): bancos antigos podem ter nomes que só diferem por
  // acento/espaço ("Memória RAM DDR4" e "Memoria RAM DDR4") e o nome sozinho pegaria o primeiro
  const [pickedId, setPickedId] = useState<number | null>(initialItemId ?? null);
  const [foto, setFoto] = useState<File | null>(null);
  const [fotoPreview, setFotoPreview] = useState('');
  useEffect(() => {
    if (!foto) {
      setFotoPreview('');
      return;
    }
    const url = URL.createObjectURL(foto);
    setFotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [foto]);
  const [showPat, setShowPat] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const [dupNotice, setDupNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); // guarda contra duplo clique (o state só muda no próximo render)
  const [acOpen, setAcOpen] = useState(false);
  const [acIndex, setAcIndex] = useState(-1);
  const blurTimer = useRef<ReturnType<typeof setTimeout>>();
  const nameRef = useRef<HTMLInputElement>(null);
  const usoRef = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (initialName) usoRef.current?.focus();
    else nameRef.current?.focus();
    return () => clearTimeout(blurTimer.current);
  }, []); // só na abertura

  /** O item escolhido (se o nome ainda é o dele); senão, o mesmo critério do 409 'duplicado' do servidor. */
  const match = useMemo(() => {
    const picked = pickedId != null ? items.find((it) => it.id === pickedId) : undefined;
    if (picked && normalizeName(picked.name) === normalizeName(form.name)) return picked;
    return findByName(items, form.name);
  }, [items, form.name, pickedId]);
  const mode: 'somar' | 'novo' = match ? 'somar' : 'novo';
  // mais de um item com o mesmo nome normalizado (dados antigos) e nenhum escolhido da lista
  const sameName = useMemo(() => {
    const key = normalizeName(form.name);
    return key ? items.filter((it) => normalizeName(it.name) === key) : [];
  }, [items, form.name]);
  const ambiguous = sameName.length > 1 && !(match && pickedId === match.id);

  const suggestions = useMemo<Suggestion[]>(() => {
    const q = normalizeName(form.name);
    if (!q) return [];
    const words = q.split(' ');
    const hit = (name: string) => {
      const k = normalizeName(name);
      return words.every((w) => k.includes(w));
    };
    const byScore = (a: Suggestion, b: Suggestion) => a.score - b.score || a.name.localeCompare(b.name, 'pt-BR');
    const existing: Suggestion[] = items
      .filter((it) => hit(it.name))
      .map((it) => ({ kind: 'item' as const, name: it.name, item: it, score: rank(it.name, q) }))
      .sort(byScore)
      .slice(0, MAX_ITEMS);
    const taken = new Set(items.map((it) => normalizeName(it.name)));
    const catalogo: Suggestion[] = CATALOGO.filter((c) => !taken.has(normalizeName(c.name)) && hit(c.name))
      .map((c) => ({ kind: 'catalogo' as const, name: c.name, category: c.category, score: rank(c.name, q) }))
      .sort(byScore)
      .slice(0, MAX_CATALOGO);
    return [...existing, ...catalogo];
  }, [items, form.name]);

  const exactOnly =
    suggestions.length === 1 &&
    normalizeName(suggestions[0].name) === normalizeName(form.name) &&
    (suggestions[0].kind !== 'item' || suggestions[0].item.id === match?.id);
  const acVisible = acOpen && suggestions.length > 0 && !exactOnly;

  const uso = toCount(form.uso);
  const defeito = toCount(form.defeito);
  const descarte = toCount(form.descarte);
  const soma = uso + defeito + descarte;
  const patLines = patrimonioLines(form.patrimonios).length;
  const patCategory = match ? match.category : form.category;
  const patVisible = showPat || PATRIMONIO_CATEGORIES.includes(patCategory) || form.patrimonios.trim() !== '';
  const dirty = form.name.trim() !== '' || soma > 0 || form.patrimonios.trim() !== '' || form.note.trim() !== '' || foto != null;

  const onName = (v: string) => {
    const cat = CATALOGO.find((c) => normalizeName(c.name) === normalizeName(v));
    set(cat && !findByName(items, v) ? { name: v, category: cat.category } : { name: v });
    setAcOpen(true);
    setAcIndex(-1);
    setDupNotice('');
    setError('');
  };

  const pick = (s: Suggestion) => {
    clearTimeout(blurTimer.current);
    if (s.kind === 'item') {
      set({ name: s.item.name });
      setPickedId(s.item.id);
    } else {
      set({ name: s.name, category: s.category });
      setPickedId(null);
    }
    setAcOpen(false);
    setAcIndex(-1);
    setDupNotice('');
    setError('');
    // segue para a quantidade (no celular o teclado numérico já abre)
    requestAnimationFrame(() => usoRef.current?.focus());
  };

  const onNameKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (acVisible && e.key === 'ArrowDown') {
      e.preventDefault();
      setAcIndex((i) => Math.min(suggestions.length - 1, i + 1));
    } else if (acVisible && e.key === 'ArrowUp') {
      e.preventDefault();
      setAcIndex((i) => Math.max(-1, i - 1));
    } else if (e.key === 'Enter') {
      // Enter nunca salva daqui: escolhe a sugestão ou passa para a quantidade
      e.preventDefault();
      if (acVisible && acIndex >= 0) pick(suggestions[acIndex]);
      else {
        setAcOpen(false);
        usoRef.current?.focus();
      }
    } else if (e.key === 'Escape' && acVisible) {
      e.stopPropagation(); // fecha só a lista, não o sheet
      setAcOpen(false);
    }
  };

  const save = async (next: boolean) => {
    if (busyRef.current) return;
    const name = form.name.trim();
    setTried(true);
    setError('');
    if (!name) {
      nameRef.current?.focus();
      return;
    }
    const location = form.location.trim();
    const patrimonios = form.patrimonios.trim();
    const note = form.note.trim();
    let req: RegistroRequest;
    if (match) {
      if (soma === 0 && !patrimonios) {
        setError('Informe ao menos uma quantidade (ou os tombos).');
        return;
      }
      req = {
        mode: 'somar',
        item: match,
        data: {
          uso,
          defeito,
          descarte,
          location,
          ...(form.conservacao ? { conservacao: form.conservacao } : {}),
          ...(patrimonios ? { patrimonios } : {}),
          note,
        },
      };
    } else {
      if (!form.category) {
        setError('Escolha a categoria do item novo.');
        return;
      }
      if (lev && soma === 0 && !patrimonios) {
        setError('Informe quantos foram encontrados.');
        return;
      }
      req = {
        mode: 'novo',
        data: {
          name,
          category: form.category,
          unit: form.unit,
          min: form.min === '' ? null : toCount(form.min),
          qty: uso,
          qtyDefeito: defeito,
          qtyDescarte: descarte,
          conservacao: form.conservacao,
          location,
          patrimonios,
          note,
        },
      };
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await onSubmit(req);
      if (res.ok && foto) {
        // a foto sobe em segundo plano: "Salvar e próximo" não espera o envio
        void onFoto(res.item.id, foto);
        setFoto(null);
      }
      if (res.ok) {
        if (!next) {
          onClose();
          return;
        }
        // Salvar e próximo: mantém categoria, local e conservação
        setForm((f) => ({
          ...f,
          name: '',
          unit: 'un',
          min: '',
          uso: '0',
          defeito: '0',
          descarte: '0',
          patrimonios: '',
          note: '',
        }));
        setPickedId(null);
        setTried(false);
        setShowPat(false);
        setDupNotice('');
        setAcOpen(false);
        nameRef.current?.focus();
      } else if (res.duplicate) {
        // troca para o modo somar sem perder o que foi digitado
        set({ name: res.duplicate.name });
        setPickedId(res.duplicate.id);
        setDupNotice(`Já existe "${res.duplicate.name}". O que você digitou será somado a ele: confira e salve de novo.`);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const sub = lev ? (
    <>
      <span className="sheet-sub-tag">Levantamento</span> {lev.titulo}
    </>
  ) : (
    'Cadastro de item novo ou entrada de material'
  );

  const unit = match ? match.unit : form.unit;

  return (
    <Sheet
      title="Registrar item"
      sub={sub}
      dirty={dirty}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => save(false)}>Salvar</button>
          <button type="button" className="btn-save" disabled={busy} onClick={() => save(true)}>
            {busy ? 'Salvando…' : 'Salvar e próximo'}
          </button>
        </>
      }
    >
      <div className="reg-fields">
        <div className="ac-wrap">
          <label className="field-label" htmlFor="reg-name">Nome *</label>
          <input
            id="reg-name"
            ref={nameRef}
            className={`field-input${tried && !form.name.trim() ? ' invalid' : ''}`}
            value={form.name}
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="next"
            role="combobox"
            aria-expanded={acVisible}
            aria-autocomplete="list"
            aria-controls="reg-ac"
            onChange={(e) => onName(e.target.value)}
            onFocus={() => {
              // um blur anterior (escolher sugestão → quantidade) não pode fechar a lista nova
              clearTimeout(blurTimer.current);
              setAcOpen(true);
            }}
            onBlur={() => {
              blurTimer.current = setTimeout(() => setAcOpen(false), 150);
            }}
            onKeyDown={onNameKey}
            placeholder={'Ex.: Cabo HDMI, Mouse USB, Monitor 24"'}
          />
          {acVisible && (
            <div className="ac-list" id="reg-ac" role="listbox">
              {suggestions.map((s, i) => (
                <button
                  type="button"
                  key={s.kind === 'item' ? `item-${s.item.id}` : `cat-${s.name}`}
                  role="option"
                  aria-selected={i === acIndex}
                  className={`ac-row${i === acIndex ? ' active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(s)}
                >
                  <span className="ac-name">{s.name}</span>
                  {s.kind === 'item' ? (
                    <span className="ac-meta existing">
                      já cadastrado · {total(s.item)} {s.item.unit}
                      {s.item.location ? ` · ${s.item.location}` : ''}
                    </span>
                  ) : (
                    <span className="ac-meta">{s.category}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {dupNotice && <div className="reg-notice">{dupNotice}</div>}
        {ambiguous && (
          <div className="reg-notice" role="note">
            Há {sameName.length} itens com este nome. Escolha na lista qual deles somar.
          </div>
        )}

        {mode === 'somar' && match ? (
          <div className="reg-existing">
            <div className="reg-existing-head">
              <span className="reg-mode-tag somar">Somar ao existente</span>
              <span className="reg-existing-cat">
                {match.category}
                {match.location ? ` · ${match.location}` : ''}
              </span>
            </div>
            <div className="reg-saldo">
              <div className="reg-saldo-cell">
                <span className="reg-saldo-label">Bons</span>
                <span className="reg-saldo-value">{match.qty}</span>
              </div>
              <div className="reg-saldo-cell amber">
                <span className="reg-saldo-label">Defeito</span>
                <span className="reg-saldo-value">{match.qtyDefeito}</span>
              </div>
              <div className="reg-saldo-cell neutral">
                <span className="reg-saldo-label">Descarte</span>
                <span className="reg-saldo-value">{match.qtyDescarte}</span>
              </div>
              <div className="reg-saldo-cell total">
                <span className="reg-saldo-label">Total</span>
                <span className="reg-saldo-value">
                  {total(match)} <small>{match.unit}</small>
                </span>
              </div>
            </div>
            <div className="reg-existing-hint">
              {soma > 0 ? (
                <>
                  Depois de salvar:{' '}
                  <b className="mono">
                    {total(match) + soma} {match.unit}
                  </b>{' '}
                  ({match.qty + uso} bons · {match.qtyDefeito + defeito} defeito · {match.qtyDescarte + descarte} descarte)
                </>
              ) : (
                'Informe só o que foi encontrado agora: será somado ao saldo.'
              )}
            </div>
          </div>
        ) : (
          form.name.trim() !== '' && (
            <div className="reg-new">
              <span className="reg-mode-tag">Novo item</span>
              <div className="reg-new-grid">
                <div className="reg-new-cat">
                  <label className="field-label">Categoria *</label>
                  <select
                    className={`field-select${tried && !form.category ? ' invalid' : ''}`}
                    value={form.category}
                    onChange={(e) => {
                      set({ category: e.target.value });
                      setError('');
                    }}
                  >
                    <option value="" disabled>Escolha…</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Unidade</label>
                  <select className="field-select" value={form.unit} onChange={(e) => set({ unit: e.target.value })}>
                    {UNITS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Estoque mínimo</label>
                  <input
                    className="field-input mono"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={form.min}
                    onChange={(e) => set({ min: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                    placeholder="opcional"
                  />
                </div>
              </div>
            </div>
          )
        )}

        <div className="reg-section">
          <div className="reg-section-title">{lev ? 'Encontrado agora' : 'Quantidade'}</div>
          <Stepper label="Em condições de uso" value={form.uso} onChange={(v) => set({ uso: v })} inputRef={usoRef} hint={unit} />
          <Stepper label="Com defeito" tone="amber" value={form.defeito} onChange={(v) => set({ defeito: v })} hint="não funciona" />
          <Stepper label="Para descarte" tone="neutral" value={form.descarte} onChange={(v) => set({ descarte: v })} hint="sem conserto / inservível" />
        </div>

        <div>
          <label className="field-label">Local</label>
          <LocationInput value={form.location} onChange={(v) => set({ location: v })} options={locations} />
          {match && match.location && normalizeName(match.location) !== normalizeName(form.location) && (
            <div className="field-hint">Local principal do item: {match.location}</div>
          )}
        </div>

        <div>
          <label className="field-label">Conservação</label>
          <ConservacaoSeg value={form.conservacao} onChange={(v) => set({ conservacao: v })} />
        </div>

        <div>
          <label className="field-label">
            Foto <span className="field-label-hint">opcional · ajuda a reconhecer o item</span>
          </label>
          <div className="reg-foto">
            {fotoPreview ? (
              <img className="reg-foto-thumb" src={fotoPreview} alt="Foto escolhida" />
            ) : match && match.fotoTs != null ? (
              <img className="reg-foto-thumb" src={fotoUrl(match, 'mini')} alt={`Foto atual: ${match.name}`} />
            ) : null}
            <FotoPickButton className="btn-secondary reg-foto-btn" onFile={setFoto}>
              <CameraIcon /> {foto || (match && match.fotoTs != null) ? 'Trocar foto' : 'Tirar ou escolher foto'}
            </FotoPickButton>
            {foto && (
              <button type="button" className="link-btn" onClick={() => setFoto(null)}>
                Desfazer
              </button>
            )}
          </div>
          {match && match.fotoTs != null && (
            <div className="field-hint">{foto ? 'A foto nova vai substituir a atual.' : 'Este item já tem foto.'}</div>
          )}
        </div>

        {patVisible ? (
          <div>
            <label className="field-label">
              Patrimônios <span className="field-label-hint">uma linha por bem: tombo | nº de série | observação</span>
            </label>
            <textarea
              className="field-textarea mono"
              rows={3}
              maxLength={30000}
              value={form.patrimonios}
              onChange={(e) => set({ patrimonios: e.target.value })}
              placeholder={'4521 | SN 8H2K9 | não liga\ns/plaqueta | SN 7GQ1X'}
            />
            {patLines > 0 && (
              <div className="field-hint">
                {patLines} {patLines === 1 ? 'linha' : 'linhas'}
                {match ? ' · serão anexadas às já registradas' : ''}
              </div>
            )}
          </div>
        ) : (
          <button type="button" className="link-btn" onClick={() => setShowPat(true)}>
            + tombos / nº de série
          </button>
        )}

        <div>
          <label className="field-label">Observação / defeito</label>
          <input
            className="field-input"
            value={form.note}
            maxLength={2000}
            onChange={(e) => set({ note: e.target.value })}
            placeholder={defeito > 0 ? 'Ex.: 2 com scroll falhando' : 'opcional'}
          />
        </div>

        {error && <div className="reg-error" role="alert">{error}</div>}
      </div>
    </Sheet>
  );
}
