import { LogoMark } from './Logo';
import { useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { AvisoSenha, PerfilInfo, User } from '../types';
import { MIN_PASSWORD } from '../types';

interface Props {
  hasUsers: boolean;
  /** primeiro acesso de outro aparelho (não é o próprio servidor): pede o código de configuração */
  precisaCodigo?: boolean;
  /** avisoSenha: a senha foi redefinida por outra pessoa desde o último login; perfis: explicação de cada perfil */
  onLogin: (user: User, avisoSenha: AvisoSenha | null, perfis: PerfilInfo[]) => void;
}

/**
 * Primeiro acesso (nenhum usuário): cria a primeira conta. Depois disso, o cadastro fica fechado e
 * as contas novas são criadas em "Membros da equipe", no menu do usuário.
 */
export function Login({ hasUsers, precisaCodigo, onLogin }: Props) {
  const [firstAccess, setFirstAccess] = useState(!hasUsers);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  /** erro do código de configuração: aparece logo abaixo dele, com o campo marcado */
  const [erroCodigo, setErroCodigo] = useState('');
  const [busy, setBusy] = useState(false);
  const codigoRef = useRef<HTMLInputElement>(null);
  const marcarCodigo = (msg: string) => {
    setErroCodigo(msg);
    requestAnimationFrame(() => {
      codigoRef.current?.focus();
      codigoRef.current?.select();
    });
  };
  const pedeCodigo = firstAccess && !!precisaCodigo;
  const enderecoLocal = `http://localhost${window.location.port ? `:${window.location.port}` : ''}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setErroCodigo('');
    if (firstAccess && password.length < MIN_PASSWORD) {
      setError(`A senha deve ter pelo menos ${MIN_PASSWORD} caracteres`);
      return;
    }
    if (pedeCodigo && codigo.replace(/\D/g, '').length !== 6) {
      marcarCodigo('Digite o código de 6 dígitos (veja abaixo onde ele aparece).');
      return;
    }
    setBusy(true);
    try {
      if (firstAccess) {
        const { user, perfis } = await api.register(name.trim(), password, pedeCodigo ? codigo.replace(/\D/g, '') : undefined);
        onLogin(user, null, perfis ?? []);
      } else {
        const { user, avisoSenha, perfis } = await api.login(name.trim(), password);
        onLogin(user, avisoSenha, perfis ?? []);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'codigo_invalido') {
        marcarCodigo(err.message);
      } else if (err instanceof ApiError && err.code === 'cadastro_fechado') {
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
          {pedeCodigo && (
            <div>
              <label className="field-label" htmlFor="login-codigo">Código de configuração</label>
              <input
                ref={codigoRef}
                id="login-codigo"
                autoFocus
                className={`field-input mono login-codigo${erroCodigo ? ' invalid' : ''}`}
                value={codigo}
                onChange={(e) => {
                  setCodigo(e.target.value.replace(/[^\d ]/g, '').slice(0, 7));
                  setErroCodigo('');
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                aria-invalid={erroCodigo ? true : undefined}
                aria-describedby={erroCodigo ? 'login-codigo-erro login-codigo-hint' : 'login-codigo-hint'}
              />
              {erroCodigo && (
                <div className="field-hint err" id="login-codigo-erro" role="alert">
                  {erroCodigo}
                </div>
              )}
              <div className="field-hint" id="login-codigo-hint">
                Por segurança, a primeira conta criada de outro aparelho pede este código de 6 dígitos. Ele aparece
                na janela do servidor (onde o app foi iniciado), logo abaixo de “Estoque TI — API em…”, e também no
                registro <span className="mono">data/logs/servidor-AAAA-MM.log</span> (no Linux:{' '}
                <span className="mono">journalctl -u estoque | grep Código</span>). Na própria máquina do servidor, em{' '}
                <span className="mono">{enderecoLocal}</span>, não precisa.
              </div>
            </div>
          )}
          <div>
            <label className="field-label" htmlFor="login-name">Nome</label>
            <input
              id="login-name"
              autoFocus={!pedeCodigo}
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
