// Permissões no front: só para esconder/desabilitar botões e explicar o motivo. Quem decide é o
// servidor (server/permissoes.js): ele manda, em /auth/me e no login, o que o usuário pode e, do que não
// pode, a frase pronta ("Seu perfil (Bolsista/estagiário) não pode fazer ações em lote.").
import { createContext, useContext, useMemo } from 'react';
import type { Acao, PerfilInfo, User } from './types';
import { Icon } from './components/Icons';

export interface Perm {
  pode: (acao: Acao) => boolean;
  /** motivo da recusa ('' se pode) */
  motivo: (acao: Acao) => string;
  /** nome do perfil ("Técnico") */
  perfil: string;
  role: User['role'];
  /** perfis com a explicação curta (Membros da equipe) */
  perfis: PerfilInfo[];
}

/** Sem usuário (tela de login): nada pode. */
const NINGUEM: Perm = { pode: () => false, motivo: () => '', perfil: '', role: 'consulta', perfis: [] };

export const PermContext = createContext<Perm>(NINGUEM);

export const usePerm = () => useContext(PermContext);

export function usePermDe(user: User | null, perfis: PerfilInfo[]): Perm {
  return useMemo(() => {
    if (!user) return NINGUEM;
    const ok = new Set(user.permissoes ?? []);
    return {
      pode: (a) => ok.has(a),
      motivo: (a) => (ok.has(a) ? '' : user.bloqueios?.[a] ?? `Seu perfil (${user.perfil}) não pode fazer isso.`),
      perfil: user.perfil,
      role: user.role,
      perfis,
    };
  }, [user, perfis]);
}

/** Linha discreta com cadeado explicando por que algo não aparece ou está travado. */
export function SemPermissao({ acao, texto, className = '' }: { acao?: Acao; texto?: string; className?: string }) {
  const { motivo } = usePerm();
  const t = texto ?? (acao ? motivo(acao) : '');
  if (!t) return null;
  return (
    <div className={`perm-hint ${className}`} role="note">
      <Icon name="lock" size={14} />
      <span>{t}</span>
    </div>
  );
}
