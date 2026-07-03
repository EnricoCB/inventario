import { useState } from 'react';
import { api } from '../api';
import type { User } from '../types';

interface Props {
  hasUsers: boolean;
  onLogin: (user: User) => void;
}

export function Login({ hasUsers, onLogin }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>(hasUsers ? 'login' : 'register');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const { user } =
        mode === 'login' ? await api.login(name.trim(), password) : await api.register(name.trim(), password);
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao entrar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <div className="login-logo">TI</div>
          <div>
            <div className="login-title">Estoque</div>
            <div className="login-sub">Controle de estoque do setor de TI</div>
          </div>
        </div>
        {!hasUsers && (
          <div className="login-hint">Nenhum usuário cadastrado ainda — crie o primeiro para começar.</div>
        )}
        <div className="login-fields">
          <div>
            <label className="field-label">Nome</label>
            <input
              autoFocus
              className="field-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Rafael"
              autoComplete="username"
            />
          </div>
          <div>
            <label className="field-label">Senha</label>
            <input
              type="password"
              className="field-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'mínimo 4 caracteres' : ''}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            />
          </div>
        </div>
        <div className="login-error">{error}</div>
        <button type="submit" className="login-submit" disabled={busy}>
          {mode === 'login' ? 'Entrar' : 'Criar conta e entrar'}
        </button>
        {hasUsers && (
          <button
            type="button"
            className="login-toggle"
            onClick={() => {
              setMode((m) => (m === 'login' ? 'register' : 'login'));
              setError('');
            }}
          >
            {mode === 'login' ? 'Criar conta' : 'Já tenho conta — entrar'}
          </button>
        )}
      </form>
    </div>
  );
}
