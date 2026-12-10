import { useMemo, useState } from 'react';
import type { Item, Kit } from '../types';
import { KIT_DESCRICAO_MAX, KIT_NOME_MAX, normalizeName, resumoKit } from '../types';
import { api, ApiError, type KitPayload } from '../api';
import { codigoKit } from '../codigos';
import { Sheet } from './Sheet';
import { Stepper, toCount } from './fields';
import { Icon, categoryIcon } from './Icons';
import { ItemThumb } from './EstoqueView';
import { SemPermissao, usePerm } from '../permissoes';

// Kits de empréstimo: conjuntos que saem juntos (notebook + carregador + mouse). Aqui: ver, criar,
// editar e excluir. No Novo empréstimo, os kits viram atalhos (tocar põe todos os itens na lista).

/** O que do kit não tem unidade disponível agora: "Headset: nenhuma unidade disponível agora". */
export function faltasDoKit(k: Kit, items: Item[]): string[] {
  const out: string[] = [];
  for (const x of k.itens) {
    const it = items.find((i) => i.id === x.itemId);
    if (!it) out.push(`${x.item ?? `Item nº ${x.itemId}`}: não existe mais`);
    else if (it.qty < 1) out.push(`${it.name}: nenhuma unidade disponível agora`);
    else if (it.qty < x.qtd) out.push(`${it.name}: só ${it.qty} ${it.unit} disponível agora (o kit leva ${x.qtd})`);
  }
  return out;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const ddmm = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

interface Form {
  nome: string;
  descricao: string;
  itens: { itemId: number; qtd: string }[];
}
const formDe = (k: Kit | null): Form => ({
  nome: k?.nome ?? '',
  descricao: k?.descricao ?? '',
  itens: (k?.itens ?? []).map((x) => ({ itemId: x.itemId, qtd: String(x.qtd) })),
});

export function KitsSheet({
  kits,
  items,
  onSalvo,
  onExcluido,
  onEtiquetas,
  onEmprestar,
  onAuthError,
  onClose,
}: {
  kits: Kit[];
  items: Item[];
  onSalvo: (kit: Kit, novo: boolean) => void;
  onExcluido: (kit: Kit) => void;
  /** imprimir etiquetas KIT-n (Code 128 / QR) destes kits */
  onEtiquetas: (ids: number[]) => void;
  /** "Emprestar" o kit (só quando o sheet não foi aberto de dentro do Novo empréstimo) */
  onEmprestar?: (kit: Kit) => void;
  onAuthError: (err: unknown) => void;
  onClose: () => void;
}) {
  const perm = usePerm();
  const podeGerenciar = perm.pode('kits.gerenciar');
  const podeEmprestar = perm.pode('emprestimo.criar');
  /** kit em edição (null = novo); undefined = lista */
  const [editando, setEditando] = useState<Kit | null | undefined>(undefined);
  const [form, setForm] = useState<Form>(formDe(null));
  const [inicial, setInicial] = useState(JSON.stringify(formDe(null)));
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmar, setConfirmar] = useState<number | null>(null);
  const emForm = editando !== undefined;
  const dirty = emForm && JSON.stringify(form) !== inicial;

  const abrirForm = (k: Kit | null) => {
    const f = formDe(k);
    setForm(f);
    setInicial(JSON.stringify(f));
    setEditando(k);
    setBusca('');
    setErro('');
    setConfirmar(null);
  };
  const voltar = () => {
    if (dirty && !window.confirm('Descartar as alterações no kit?')) return;
    setEditando(undefined);
    setErro('');
  };
  const fechar = () => {
    if (dirty && !window.confirm('Descartar as alterações no kit?')) return;
    onClose();
  };

  const itemOf = (id: number) => items.find((i) => i.id === id);
  const sugestoes = useMemo(() => {
    const k = normalizeName(busca);
    if (!k) return [];
    return items
      .filter((i) => !form.itens.some((x) => x.itemId === i.id))
      .filter((i) => normalizeName(`${i.name} ${i.category} ${i.patrimonios}`).includes(k))
      .slice(0, 6);
  }, [busca, items, form.itens]);
  const addItem = (it: Item) => {
    setForm((f) => ({ ...f, itens: [...f.itens, { itemId: it.id, qtd: '1' }] }));
    setBusca('');
    setErro('');
  };

  const salvar = async () => {
    if (busy) return;
    setErro('');
    const nome = form.nome.trim().replace(/\s+/g, ' ');
    if (!nome) return setErro('Dê um nome ao kit.');
    if (!form.itens.length) return setErro('Escolha ao menos um item para o kit.');
    for (const x of form.itens) {
      if (toCount(x.qtd) < 1) return setErro(`${itemOf(x.itemId)?.name ?? `Item nº ${x.itemId}`}: a quantidade deve ser pelo menos 1.`);
    }
    const payload: KitPayload = {
      nome,
      descricao: form.descricao.trim(),
      itens: form.itens.map((x) => ({ itemId: x.itemId, qtd: toCount(x.qtd) })),
    };
    setBusy(true);
    try {
      const k = editando ? await api.salvarKit(editando.id, payload) : await api.criarKit(payload);
      onSalvo(k, !editando);
      setEditando(undefined);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthError(err);
      else setErro(err instanceof Error ? err.message : 'Erro ao salvar o kit');
    } finally {
      setBusy(false);
    }
  };

  const excluir = async (k: Kit) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.excluirKit(k.id);
      setConfirmar(null);
      onExcluido(k);
    } catch (err) {
      setConfirmar(null);
      // outro aparelho já excluiu: some da lista do mesmo jeito
      if (err instanceof ApiError && err.code === 'kit_nao_encontrado') onExcluido(k);
      else onAuthError(err);
    } finally {
      setBusy(false);
    }
  };

  const corpoForm = (
    <div className="kit-form">
      <div>
        <label className="field-label" htmlFor="kit-nome">Nome do kit</label>
        <input
          id="kit-nome"
          className="field-input"
          value={form.nome}
          onChange={(e) => setForm({ ...form, nome: e.target.value })}
          placeholder="Ex.: Notebook completo"
          maxLength={KIT_NOME_MAX}
          autoFocus={!editando}
        />
        {form.nome.length > KIT_NOME_MAX - 10 && <div className="field-hint">{form.nome.length}/{KIT_NOME_MAX} caracteres</div>}
      </div>
      <div>
        <label className="field-label" htmlFor="kit-desc">
          Descrição <span className="opcional">opcional</span>
        </label>
        <input
          id="kit-desc"
          className="field-input"
          value={form.descricao}
          onChange={(e) => setForm({ ...form, descricao: e.target.value })}
          placeholder="Ex.: para aula ou prova fora do laboratório"
          maxLength={KIT_DESCRICAO_MAX}
        />
      </div>
      <div className="kit-form-itens">
        <div className="field-label">
          Itens do kit {form.itens.length > 0 && <span className="opcional">{plural(form.itens.length, 'item', 'itens')}</span>}
        </div>
        {form.itens.map((x, i) => {
          const it = itemOf(x.itemId);
          const curto = it && it.qty < toCount(x.qtd);
          return (
            <div key={x.itemId} className="emp-linha kit-linha">
              {it ? <ItemThumb item={it} className="row-foto" /> : <span className="thumb row-foto"><Icon name="package" size={18} /></span>}
              <div className="emp-linha-info">
                <div className="emp-linha-nome">{it?.name ?? `Item nº ${x.itemId} (não existe mais)`}</div>
                {it && (
                  <div className={`emp-linha-sub${curto ? ' warn' : ''}`}>
                    {it.qty} {it.unit} em condições de uso agora{curto ? ' — menos que o kit pede' : ''}
                  </div>
                )}
              </div>
              <div className="emp-linha-qtd">
                <Stepper
                  label={it?.name ?? 'Quantidade'}
                  value={x.qtd}
                  onChange={(v) => setForm((f) => ({ ...f, itens: f.itens.map((y, j) => (j === i ? { ...y, qtd: v } : y)) }))}
                  hint=""
                />
                <button
                  type="button"
                  className="link-btn danger"
                  onClick={() => setForm((f) => ({ ...f, itens: f.itens.filter((_, j) => j !== i) }))}
                >
                  Tirar
                </button>
              </div>
            </div>
          );
        })}
        <div className="item-add">
          <label className="search-wrap">
            <Icon name="plus" />
            <input
              className="search-input"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder={form.itens.length ? 'Outro item (carregador, mouse…)' : 'Item do kit (notebook, carregador, mouse…)'}
              aria-label="Adicionar item ao kit"
              autoComplete="off"
              enterKeyHint="go"
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (sugestoes[0]) addItem(sugestoes[0]);
              }}
            />
          </label>
          {sugestoes.length > 0 && (
            <div className="item-sugs">
              {sugestoes.map((it) => (
                <button key={it.id} type="button" className="item-sug" onClick={() => addItem(it)}>
                  <Icon name={categoryIcon(it.category)} size={16} />
                  <span className="item-sug-nome">{it.name}</span>
                  <span className={`item-sug-disp${it.qty < 1 ? ' zero' : ''}`}>
                    {it.qty < 1 ? 'nenhuma disponível agora' : `${it.qty} ${it.unit} disponíveis`}
                  </span>
                </button>
              ))}
            </div>
          )}
          {busca.trim() && sugestoes.length === 0 && <div className="field-hint">Nenhum item com "{busca.trim()}".</div>}
          {!form.itens.length && !busca.trim() && (
            <div className="field-hint">O kit pode ter itens sem unidade disponível agora: no empréstimo, o que faltar é avisado e fica de fora.</div>
          )}
        </div>
      </div>
      {erro && (
        <div className="reg-error" role="alert">
          {erro}
        </div>
      )}
    </div>
  );

  const corpoLista = (
    <>
      {!podeGerenciar && <SemPermissao acao="kits.gerenciar" />}
      {kits.length === 0 ? (
        <div className="kits-vazio">
          <Icon name="kit" size={28} />
          <div className="kits-vazio-t">Nenhum kit ainda</div>
          <div className="kits-vazio-s">
            Crie um com o que sempre sai junto (ex.: notebook, carregador e mouse), ou monte um empréstimo e toque em{' '}
            <b>Salvar como kit</b>.
          </div>
        </div>
      ) : (
        <>
          <div className="kits-topo">
            <span>{plural(kits.length, 'kit', 'kits')}</span>
            <button type="button" className="link-btn" onClick={() => onEtiquetas(kits.map((k) => k.id))}>
              <Icon name="qr" size={15} /> Etiquetas dos kits
            </button>
          </div>
          <div className="kits-lista">
            {kits.map((k) => {
              const faltas = faltasDoKit(k, items);
              return (
                <div key={k.id} className="kit-card">
                  <span className="kit-card-ico" aria-hidden="true">
                    <Icon name="kit" size={20} />
                  </span>
                  <div className="kit-card-txt">
                    <div className="kit-card-nome">{k.nome}</div>
                    {k.descricao && <div className="kit-card-desc">{k.descricao}</div>}
                    <div className="kit-card-itens">{resumoKit(k, items)}</div>
                    {faltas.map((f) => (
                      <div key={f} className="kit-card-falta">
                        <Icon name="alert" size={13} /> {f}
                      </div>
                    ))}
                    <div className="kit-card-meta">
                      <span className="mono">{codigoKit(k.id)}</span> · {k.atualizadoEm > k.criadoEm ? 'editado' : 'criado'} por{' '}
                      {k.atualizadoPor || k.criadoPor || '—'} em {ddmm(k.atualizadoEm)}
                    </div>
                    {confirmar === k.id ? (
                      <div className="kit-confirma" role="alert">
                        <span>
                          Excluir o kit <b>{k.nome}</b>? Os empréstimos já feitos com ele não mudam.
                        </span>
                        <span className="kit-confirma-btns">
                          <button type="button" className="btn-secondary small" onClick={() => setConfirmar(null)}>Cancelar</button>
                          <button type="button" className="btn-save danger small" disabled={busy} onClick={() => excluir(k)}>
                            Excluir kit
                          </button>
                        </span>
                      </div>
                    ) : (
                      <div className="kit-card-acoes">
                        {onEmprestar && podeEmprestar && (
                          <button type="button" className="btn-secondary small" onClick={() => onEmprestar(k)}>
                            <Icon name="loan" size={15} /> Emprestar
                          </button>
                        )}
                        <button type="button" className="btn-ghost small" onClick={() => onEtiquetas([k.id])}>
                          <Icon name="qr" size={15} /> Etiqueta
                        </button>
                        {podeGerenciar && (
                          <>
                            <button type="button" className="btn-ghost small" onClick={() => abrirForm(k)}>
                              <Icon name="edit" size={15} /> Editar
                            </button>
                            <button type="button" className="btn-ghost small danger" onClick={() => setConfirmar(k.id)}>
                              <Icon name="trash" size={15} /> Excluir
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );

  // um Sheet só: a lista e o formulário trocam o conteúdo (sem fechar e abrir de novo)
  return (
    <Sheet
      title={!emForm ? 'Kits de empréstimo' : editando ? 'Editar kit' : 'Novo kit'}
      sub={
        !emForm
          ? 'Itens que saem juntos: um toque no Novo empréstimo põe todos na lista'
          : editando
            ? `${editando.nome} · ${codigoKit(editando.id)}`
            : 'Itens que saem juntos num empréstimo'
      }
      onClose={emForm ? fechar : onClose}
      dirty={dirty}
      escClose
      wide
      footer={
        emForm ? (
          <>
            <button type="button" className="btn-cancel" onClick={voltar}>Voltar</button>
            <div className="sheet-foot-spacer" />
            <button type="button" className="btn-save" disabled={busy} onClick={salvar}>
              {busy ? 'Salvando…' : editando ? 'Salvar alterações' : 'Criar kit'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>
            <div className="sheet-foot-spacer" />
            {podeGerenciar && (
              <button type="button" className="btn-save com-icone" onClick={() => abrirForm(null)}>
                <Icon name="plus" size={16} /> Novo kit
              </button>
            )}
          </>
        )
      }
    >
      {emForm ? corpoForm : corpoLista}
    </Sheet>
  );
}
