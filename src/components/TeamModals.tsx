import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { Member, Perfil, User } from '../types';
import { MIN_PASSWORD } from '../types';
import { Sheet } from './Sheet';
import { PasswordInput } from './fields';
import { Icon } from './Icons';
import { SemPermissao, usePerm } from '../permissoes';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

const byName = (a: Member, b: Member) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });

/** dd/mm (este ano) ou dd/mm/aaaa */
const dataCurta = (ms: number) => {
  const d = new Date(ms);
  return d.getFullYear() === new Date().getFullYear()
    ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : d.toLocaleDateString('pt-BR');
};

/** Trilha da conta: quem criou, quem redefiniu a senha, quem desativou (uma linha cada). */
function memberTrilha(m: Member): string[] {
  const linhas = [m.criadoPor ? `criado por ${m.criadoPor} em ${dataCurta(m.createdAt)}` : `conta criada em ${dataCurta(m.createdAt)} (primeiro acesso)`];
  if (m.senhaRedefinidaEm) linhas.push(`senha redefinida por ${m.senhaRedefinidaPor || '?'} em ${dataCurta(m.senhaRedefinidaEm)}`);
  if (!m.ativo && m.desativadoEm) linhas.push(`desativado por ${m.desativadoPor || '?'} em ${dataCurta(m.desativadoEm)}`);
  return linhas;
}

/** 401 vai para o App (sessão expirada); o resto vira mensagem no próprio diálogo. */
function errorText(err: unknown, onAuthError: (err: unknown) => void): string | null {
  if (err instanceof ApiError && err.status === 401) {
    onAuthError(err);
    return null;
  }
  return err instanceof Error ? err.message : 'Erro inesperado';
}

/** Selo do perfil (Administrador, Técnico, Bolsista/estagiário, Só consulta). */
export function PerfilBadge({ role, label }: { role: Perfil; label: string }) {
  return (
    <span className={`perfil-badge perfil-${role}`}>
      {role === 'admin' && <Icon name="shield" size={12} />}
      {label}
    </span>
  );
}

// ---------- Membros da equipe ----------

interface MembrosProps {
  me: User;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

export function MembrosModal({ me, onClose, onAuthError }: MembrosProps) {
  const perm = usePerm();
  // todos veem a equipe; só o administrador cria, muda perfil, redefine senha e desativa
  const admin = perm.pode('membros.gerenciar');
  const perfis = perm.perfis;
  const labelDe = (r: Perfil) => perfis.find((p) => p.id === r)?.label ?? r;

  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; t: string } | null>(null);
  const authRef = useRef(onAuthError);
  authRef.current = onAuthError;

  const load = useCallback(() => {
    api
      .users()
      .then((list) => {
        setMembers([...list].sort(byName));
        setLoadErr('');
      })
      .catch((err) => setLoadErr(errorText(err, authRef.current) ?? ''));
  }, []);
  useEffect(load, [load]);

  const trocar = (m: Member) => setMembers((prev) => (prev ? prev.map((x) => (x.id === m.id ? m : x)) : prev));

  // adicionar membro
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [novoPerfil, setNovoPerfil] = useState<Perfil>('tecnico');
  const [addErr, setAddErr] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const add = async () => {
    if (busyRef.current) return;
    const n = name.trim();
    if (!n) return setAddErr('Informe o nome');
    if (pw.length < MIN_PASSWORD) return setAddErr(`A senha deve ter pelo menos ${MIN_PASSWORD} caracteres`);
    busyRef.current = true;
    setBusy(true);
    setAddErr('');
    try {
      const m = await api.createUser(n, pw, novoPerfil);
      setMembers((prev) => [...(prev ?? []), m].sort(byName));
      setName('');
      setPw('');
      setNovoPerfil('tecnico');
      setNotice({ ok: true, t: `Acesso criado para ${m.name} (${labelDe(m.role)}). A pessoa entra com esse nome e a senha que você definiu.` });
    } catch (err) {
      const msg = errorText(err, onAuthError);
      if (msg) setAddErr(msg);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // mudar perfil / desativar / reativar
  const [rowBusy, setRowBusy] = useState<number | null>(null);
  const atualizar = async (m: Member, data: { role?: Perfil; ativo?: boolean }, pergunta: string, feito: (n: Member) => string) => {
    if (rowBusy != null || !window.confirm(pergunta)) return;
    setRowBusy(m.id);
    try {
      const n = await api.updateUser(m.id, data);
      trocar(n);
      setNotice({ ok: true, t: feito(n) });
    } catch (err) {
      const msg = errorText(err, onAuthError);
      if (msg) setNotice({ ok: false, t: msg });
    } finally {
      setRowBusy(null);
    }
  };
  const mudarPerfil = (m: Member, role: Perfil) =>
    atualizar(
      m,
      { role },
      `Mudar o perfil de ${m.name} de ${labelDe(m.role)} para ${labelDe(role)}?`,
      (n) => `${n.name} agora é ${labelDe(n.role)}. Vale na hora, também nos aparelhos em que já está conectado.`
    );
  const desativar = (m: Member) =>
    atualizar(
      m,
      { ativo: false },
      `Desativar o acesso de ${m.name}? A pessoa sai na hora de todos os aparelhos e não consegue entrar. O nome continua no histórico.`,
      (n) => `Acesso de ${n.name} desativado. Para devolver, use Reativar.`
    );
  const reativar = (m: Member) =>
    atualizar(
      m,
      { ativo: true },
      `Reativar o acesso de ${m.name}? A pessoa volta a entrar com a mesma senha de antes.`,
      (n) => `Acesso de ${n.name} reativado (${labelDe(n.role)}).`
    );

  // redefinir senha
  const [resetId, setResetId] = useState<number | null>(null);
  const [resetPw, setResetPw] = useState('');
  /** a senha de quem está redefinindo (confirma que é a própria pessoa no aparelho) */
  const [minhaPw, setMinhaPw] = useState('');
  const [resetErr, setResetErr] = useState<{ campo: 'nova' | 'minha' | null; msg: string } | null>(null);
  const [resetBusy, setResetBusy] = useState(false);

  const openReset = (id: number | null) => {
    setResetId(id);
    setResetPw('');
    setMinhaPw('');
    setResetErr(null);
  };

  const doReset = async (m: Member) => {
    if (resetBusy) return;
    if (resetPw.length < MIN_PASSWORD) return setResetErr({ campo: 'nova', msg: `A senha deve ter pelo menos ${MIN_PASSWORD} caracteres` });
    if (!minhaPw) return setResetErr({ campo: 'minha', msg: 'Digite a sua senha para confirmar' });
    setResetBusy(true);
    setResetErr(null);
    try {
      const r = await api.resetPassword(m.id, resetPw, minhaPw);
      openReset(null);
      setMembers((prev) =>
        prev ? prev.map((x) => (x.id === m.id ? { ...x, senhaRedefinidaPor: r.senhaRedefinidaPor, senhaRedefinidaEm: r.senhaRedefinidaEm } : x)) : prev
      );
      setNotice({
        ok: true,
        t:
          `Senha de ${m.name} redefinida. Os aparelhos em que ${m.name} estava conectado precisam entrar de novo, ` +
          `e no próximo login aparece o aviso de que você redefiniu a senha.`,
      });
    } catch (err) {
      const msg = errorText(err, onAuthError);
      if (msg) {
        const campo = err instanceof ApiError && err.code === 'senha_incorreta' ? 'minha' : err instanceof ApiError && err.code === 'senha_curta' ? 'nova' : null;
        setResetErr({ campo, msg });
        if (campo === 'minha') setMinhaPw('');
      }
    } finally {
      setResetBusy(false);
    }
  };

  const ativos = members?.filter((m) => m.ativo) ?? [];
  const desativados = members?.filter((m) => !m.ativo) ?? [];
  const perfilNovo = perfis.find((p) => p.id === novoPerfil);

  const row = (m: Member) => {
    const eu = m.id === me.id;
    const ocupado = rowBusy === m.id;
    return (
      <div key={m.id} className={`member-row${m.ativo ? '' : ' off'}`}>
        <div className="member-avatar" aria-hidden="true">{initialsOf(m.name)}</div>
        <div className="member-info">
          <div className="member-name">
            <span className="member-name-txt">{m.name}</span>
            {eu && <span className="member-you">você</span>}
          </div>
          <div className="member-tags">
            <PerfilBadge role={m.role} label={labelDe(m.role)} />
            <span className={`member-sit${m.ativo ? ' on' : ' off'}`}>{m.ativo ? 'Ativo' : 'Desativado'}</span>
          </div>
          <div className="member-sub">
            {memberTrilha(m).map((l) => (
              <span key={l}>{l}</span>
            ))}
          </div>
        </div>
        {admin && !eu && (
          <div className="member-acts">
            {m.ativo && (
              <select
                className="field-select member-perfil-sel"
                value={m.role}
                disabled={ocupado}
                onChange={(e) => mudarPerfil(m, e.target.value as Perfil)}
                aria-label={`Perfil de ${m.name}`}
                title="Mudar o perfil"
              >
                {perfis.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            )}
            {m.ativo && resetId !== m.id && (
              <button type="button" className="btn-ghost member-btn" disabled={ocupado} onClick={() => openReset(m.id)}>
                <Icon name="key" size={15} /> Redefinir senha
              </button>
            )}
            {m.ativo ? (
              <button type="button" className="btn-ghost member-btn danger" disabled={ocupado} onClick={() => desativar(m)}>
                <Icon name="ban" size={15} /> Desativar
              </button>
            ) : (
              <button type="button" className="btn-secondary member-btn" disabled={ocupado} onClick={() => reativar(m)}>
                Reativar acesso
              </button>
            )}
          </div>
        )}
        {eu && (
          <span className="member-hint">
            Sua senha: “Trocar minha senha”. Perfil e acesso: {admin ? 'outro administrador muda' : 'um administrador muda'}.
          </span>
        )}
        {resetId === m.id && (
          <div className="member-reset">
            <label className="field-label" htmlFor={`reset-${m.id}`}>
              Nova senha de {m.name} <span className="field-label-hint">mínimo {MIN_PASSWORD} caracteres</span>
            </label>
            <PasswordInput
              id={`reset-${m.id}`}
              value={resetPw}
              onChange={setResetPw}
              autoFocus
              invalid={resetErr?.campo === 'nova'}
              onEnter={() => doReset(m)}
            />
            <label className="field-label member-reset-minha" htmlFor={`reset-minha-${m.id}`}>
              Sua senha <span className="field-label-hint">para confirmar que é você, {me.name}</span>
            </label>
            <PasswordInput
              id={`reset-minha-${m.id}`}
              value={minhaPw}
              onChange={setMinhaPw}
              invalid={resetErr?.campo === 'minha'}
              onEnter={() => doReset(m)}
              autoComplete="current-password"
            />
            {resetErr && <div className="reg-error">{resetErr.msg}</div>}
            <div className="member-reset-actions">
              <button type="button" className="btn-cancel" onClick={() => openReset(null)}>Cancelar</button>
              <button type="button" className="btn-save" disabled={resetBusy} onClick={() => doReset(m)}>
                {resetBusy ? 'Salvando…' : 'Redefinir senha'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <Sheet
      title="Membros da equipe"
      sub="Cada pessoa tem nome, senha e perfil próprios."
      wide
      dirty={!!(name || pw || resetPw || minhaPw)}
      onClose={onClose}
      footer={
        <>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" onClick={onClose}>Fechar</button>
        </>
      }
    >
      <div className="reg-fields">
        {notice && (
          <div className={notice.ok ? 'ok-notice' : 'reg-error'} role="status">
            {notice.t}
          </div>
        )}
        {!admin && (
          <SemPermissao
            texto={`${perm.motivo('membros.gerenciar')} Para criar um acesso, mudar perfil, redefinir senha ou desativar alguém, fale com um administrador.`}
          />
        )}
        <section>
          <div className="team-title">
            Na equipe {members && <span className="pat-count">{ativos.length}</span>}
          </div>
          {loadErr && <div className="reg-error">{loadErr}</div>}
          {!members && !loadErr && <div className="lev-empty">Carregando…</div>}
          {members && <div className="member-list">{ativos.map(row)}</div>}
        </section>

        {desativados.length > 0 && (
          <section>
            <div className="team-title">
              Desativados <span className="pat-count">{desativados.length}</span>
            </div>
            <div className="member-list">{desativados.map(row)}</div>
            <div className="field-hint">Não entram mais no app. O nome continua no histórico de tudo o que fizeram.</div>
          </section>
        )}

        {admin && (
          <section className="member-add">
            <div className="team-title">Adicionar membro</div>
            <div className="member-add-grid">
              <div>
                <label className="field-label" htmlFor="mem-name">Nome</label>
                <input
                  id="mem-name"
                  className="field-input"
                  value={name}
                  maxLength={60}
                  autoComplete="off"
                  placeholder="Ex.: Bruno"
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="mem-pw">
                  Senha <span className="field-label-hint">mínimo {MIN_PASSWORD} caracteres</span>
                </label>
                <PasswordInput id="mem-pw" value={pw} onChange={setPw} onEnter={add} />
              </div>
              <div className="member-add-perfil">
                <label className="field-label" htmlFor="mem-perfil">Perfil</label>
                <select id="mem-perfil" className="field-select" value={novoPerfil} onChange={(e) => setNovoPerfil(e.target.value as Perfil)}>
                  {perfis.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
                {perfilNovo && <div className="field-hint">{perfilNovo.descricao}</div>}
              </div>
            </div>
            {addErr && <div className="reg-error">{addErr}</div>}
            <div className="member-add-actions">
              <button type="button" className="btn-save" disabled={busy} onClick={add}>
                {busy ? 'Adicionando…' : 'Adicionar membro'}
              </button>
            </div>
            <div className="field-hint">
              Sua sessão continua aberta. Combine a senha com a pessoa; ela pode trocá-la depois em “Trocar minha senha”.
            </div>
          </section>
        )}

        <section>
          <div className="team-title">O que cada perfil pode</div>
          <div className="perfis-lista">
            {perfis.map((p) => (
              <div key={p.id} className="perfis-item">
                <PerfilBadge role={p.id} label={p.label} />
                <span>{p.descricao}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Sheet>
  );
}

// ---------- Trocar minha senha ----------

interface SenhaProps {
  onDone: () => void;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

export function TrocarSenhaModal({ onDone, onClose, onAuthError }: SenhaProps) {
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [field, setField] = useState<'current' | 'pw' | 'confirm' | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (f: typeof field, msg: string) => {
    setField(f);
    setError(msg);
  };

  const save = async () => {
    if (busy) return;
    if (!current) return fail('current', 'Informe a senha atual');
    if (pw.length < MIN_PASSWORD) return fail('pw', `A nova senha deve ter pelo menos ${MIN_PASSWORD} caracteres`);
    if (pw !== confirm) return fail('confirm', 'A confirmação não confere com a nova senha');
    setBusy(true);
    fail(null, '');
    try {
      await api.changeMyPassword(current, pw);
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'senha_incorreta') fail('current', 'Senha atual incorreta');
      else {
        const msg = errorText(err, onAuthError);
        if (msg) fail(err instanceof ApiError && err.code === 'senha_curta' ? 'pw' : null, msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Trocar minha senha"
      dirty={!!(current || pw || confirm)}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy} onClick={save}>
            {busy ? 'Salvando…' : 'Trocar senha'}
          </button>
        </>
      }
    >
      <div className="reg-fields">
        <div>
          <label className="field-label" htmlFor="pw-current">Senha atual</label>
          <PasswordInput
            id="pw-current"
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
            autoFocus
            invalid={field === 'current'}
            onEnter={save}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="pw-new">
            Nova senha <span className="field-label-hint">mínimo {MIN_PASSWORD} caracteres</span>
          </label>
          <PasswordInput id="pw-new" value={pw} onChange={setPw} invalid={field === 'pw'} onEnter={save} />
        </div>
        <div>
          <label className="field-label" htmlFor="pw-confirm">Confirmar nova senha</label>
          <PasswordInput id="pw-confirm" value={confirm} onChange={setConfirm} invalid={field === 'confirm'} onEnter={save} />
        </div>
        {error && <div className="reg-error">{error}</div>}
        <div className="field-hint">
          Este aparelho continua conectado; os outros em que você entrou precisarão da senha nova.
        </div>
      </div>
    </Sheet>
  );
}

// ---------- Nome do setor ----------

interface SetorProps {
  orgName: string;
  onSaved: (orgName: string) => void;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

export function NomeSetorModal({ orgName, onSaved, onClose, onAuthError }: SetorProps) {
  const [value, setValue] = useState(orgName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    const v = value.trim();
    if (!v) return setError('Informe o nome do setor');
    setBusy(true);
    setError('');
    try {
      const r = await api.saveSettings(v);
      onSaved(r.orgName);
    } catch (err) {
      const msg = errorText(err, onAuthError);
      if (msg) setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Nome do setor"
      dirty={value !== orgName}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy || value.trim() === orgName} onClick={save}>
            {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      }
    >
      <div className="reg-fields">
        <div>
          <label className="field-label" htmlFor="org-name">Nome do setor</label>
          <input
            id="org-name"
            className={`field-input${error ? ' invalid' : ''}`}
            value={value}
            maxLength={80}
            autoFocus
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
          />
          {error && <div className="reg-error top-gap">{error}</div>}
          <div className="field-hint">Aparece no cabeçalho das impressões e das planilhas (.xlsx).</div>
        </div>
      </div>
    </Sheet>
  );
}
