import { LogoMark } from './Logo';
import { useState } from 'react';
import { api, ApiError } from '../api';
import type { User } from '../types';
import { MIN_PASSWORD } from '../types';

interface Props {
  hasUsers: boolean;
  onLogin: (user: User) => void;
}

/**
 * Primeiro acesso (nenhum usuário): cria a primeira conta. Depois disso, o cadastro fica fechado e
 * as contas novas são criadas em "Membros da equipe", no menu do usuário.
 */
export function Login({ hasUsers, onLogin }: Props) {
  const [firstAccess, setFirstAccess] = useState(!hasUsers);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (firstAccess && password.length < MIN_PASSWORD) {
      setError(`A senha deve ter pelo menos ${MIN_PASSWORD} caracteres`);
      return;
    }
    setBusy(true);
    try {
      const { user } = firstAccess
        ? await api.register(name.trim(), password)
        : await api.login(name.trim(), password);
      onLogin(user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'cadastro_fechado') {
        // alguém criou o primeiro acesso enquanto esta tela estava aberta
        setFirstAccess(false);
        setError('Já existe um usuário cadastrado. Entre com o seu nome e senha.');
      } else {
        setError(err instanceof Error ? err.message : 'Erro ao entrar');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <LogoMark size={44} />
          <div>
            <div className="login-title">Estoque TI</div>
            <div className="login-sub">Controle de estoque e empréstimos do setor de TI</div>
          </div>
        </div>
        {firstAccess && (
          <div className="login-hint">
            Primeiro acesso: nenhum usuário cadastrado ainda. Crie o seu para começar; os colegas são adicionados
            depois em Membros da equipe.
          </div>
        )}
        <div className="login-fields">
          <div>
            <label className="field-label" htmlFor="login-name">Nome</label>
            <input
              id="login-name"
              autoFocus
              className="field-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Rafael"
              autoComplete="username"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="login-password">Senha</label>
            <input
              id="login-password"
              type="password"
              className="field-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={firstAccess ? `mínimo ${MIN_PASSWORD} caracteres` : ''}
              autoComplete={firstAccess ? 'new-password' : 'current-password'}
            />
          </div>
        </div>
        <div className="login-error" role="alert">{error}</div>
        <button type="submit" className="login-submit" disabled={busy}>
          {firstAccess ? 'Criar conta e entrar' : 'Entrar'}
        </button>
        {!firstAccess && (
          <div className="login-foot">
            Não tem acesso? Peça a alguém da equipe para criar seu acesso em Membros da equipe.
          </div>
        )}
      </form>
    </div>
  );
}
