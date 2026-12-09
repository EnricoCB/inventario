import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { Member, User } from '../types';
import { MIN_PASSWORD } from '../types';
import { Sheet } from './Sheet';
import { PasswordInput } from './fields';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

const byName = (a: Member, b: Member) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });

const dataCurta = (ms: number) => new Date(ms).toLocaleDateString('pt-BR');

/** "desde 09/12/2026 · criado por Ana · senha redefinida por Ana em 10/12/2026" */
function memberSub(m: Member): string {
  const partes = [`desde ${dataCurta(m.createdAt)}`];
  if (m.criadoPor) partes.push(`criado por ${m.criadoPor}`);
  if (m.senhaRedefinidaEm) partes.push(`senha redefinida por ${m.senhaRedefinidaPor || '?'} em ${dataCurta(m.senhaRedefinidaEm)}`);
  return partes.join(' · ');
}

/** 401 vai para o App (sessão expirada); o resto vira mensagem no próprio diálogo. */
function errorText(err: unknown, onAuthError: (err: unknown) => void): string | null {
  if (err instanceof ApiError && err.status === 401) {
    onAuthError(err);
    return null;
  }
  return err instanceof Error ? err.message : 'Erro inesperado';
}

// ---------- Membros da equipe ----------

interface MembrosProps {
  me: User;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

export function MembrosModal({ me, onClose, onAuthError }: MembrosProps) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [notice, setNotice] = useState('');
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

  // adicionar membro
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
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
      const m = await api.createUser(n, pw);
      setMembers((prev) => [...(prev ?? []), m].sort(byName));
      setName('');
      setPw('');
      setNotice(`Acesso criado para ${m.name}. A pessoa entra com esse nome e a senha que você definiu.`);
    } catch (err) {
      const msg = errorText(err, onAuthError);
      if (msg) setAddErr(msg);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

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
      setNotice(
        `Senha de ${m.name} redefinida. Os aparelhos em que ${m.name} estava conectado precisam entrar de novo, ` +
          `e no próximo login aparece o aviso de que você redefiniu a senha.`
      );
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

  return (
    <Sheet
      title="Membros da equipe"
      sub="Cada pessoa entra com o próprio nome e senha."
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
          <div className="ok-notice" role="status">
            {notice}
          </div>
        )}
        <section>
          <div className="team-title">
            Na equipe {members && <span className="pat-count">{members.length}</span>}
          </div>
          {loadErr && <div className="reg-error">{loadErr}</div>}
          {!members && !loadErr && <div className="lev-empty">Carregando…</div>}
          {members && (
            <div className="member-list">
              {members.map((m) => (
                <div key={m.id} className="member-row">
                  <div className="member-avatar" aria-hidden="true">{initialsOf(m.name)}</div>
                  <div className="member-info">
                    <div className="member-name">
                      {m.name}
                      {m.id === me.id && <span className="member-you">você</span>}
                    </div>
                    <div className="member-sub">{memberSub(m)}</div>
                  </div>
                  {m.id === me.id ? (
                    <span className="member-hint">use “Trocar minha senha”</span>
                  ) : (
                    resetId !== m.id && (
                      <button type="button" className="btn-ghost member-btn" onClick={() => openReset(m.id)}>
                        Redefinir senha
                      </button>
                    )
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
              ))}
            </div>
          )}
        </section>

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
