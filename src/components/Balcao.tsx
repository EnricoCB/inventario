// Computador de autoatendimento (perfil "Balcão"): os alunos só registram um empréstimo novo. Não há
// menu, estoque, lista de empréstimos nem histórico — o servidor recusa tudo isso para este perfil
// (server/permissoes.js, restringirBalcao); aqui só fica a tela inicial, o formulário e a confirmação.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Emprestimo, Item, Kit, User } from '../types';
import { api, ApiError, type NovoEmprestimo } from '../api';
import { NovoEmprestimoSheet } from './EmprestimoSheets';
import { Exit } from './Motion';
import { Icon } from './Icons';
import { LogoMark } from './Logo';

/** Formulário parado por tanto tempo (aluno foi embora no meio): volta à tela inicial. */
const OCIOSO_MS = 3 * 60 * 1000;
/** A confirmação fica na tela por tanto tempo e volta sozinha ao início. */
const CONFIRMACAO_MS = 30 * 1000;
/** Releitura de itens e kits (saldo muda com empréstimos e devoluções feitos pela equipe). */
const RECARGA_MS = 60 * 1000;

const fmtPrazo = (ms: number) =>
  new Date(ms).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });

export function Balcao({ user, onSair, onSessaoEncerrada }: { user: User; onSair: () => void; onSessaoEncerrada: () => void }) {
  const [org, setOrg] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [kits, setKits] = useState<Kit[]>([]);
  const [carregado, setCarregado] = useState(false);
  const [erroCarga, setErroCarga] = useState('');
  /** null = tela inicial; número = formulário aberto (a chave remonta o formulário limpo) */
  const [form, setForm] = useState<number | null>(null);
  const [feito, setFeito] = useState<Emprestimo | null>(null);
  const [aviso, setAviso] = useState('');
  const seq = useRef(0);

  const tratarErro = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) onSessaoEncerrada();
      else if (err instanceof ApiError && err.status === 403 && err.code === 'sem_permissao') onSessaoEncerrada();
    },
    [onSessaoEncerrada]
  );

  const recarregar = useCallback(async () => {
    try {
      const [its, ks] = await Promise.all([api.items(), api.kits()]);
      setItems(its);
      setKits(ks);
      setCarregado(true);
      setErroCarga('');
    } catch (err) {
      tratarErro(err);
      if (!(err instanceof ApiError && err.status === 401)) setErroCarga('Sem conexão com o servidor. Tentando de novo…');
    }
  }, [tratarErro]);

  useEffect(() => {
    recarregar();
    api.settings().then((s) => setOrg(s.orgName)).catch(() => {});
    const t = setInterval(recarregar, RECARGA_MS);
    return () => clearInterval(t);
  }, [recarregar]);

  const abrir = () => {
    setFeito(null);
    setAviso('');
    seq.current += 1;
    setForm(seq.current);
    recarregar();
  };
  const inicio = useCallback(() => {
    setForm(null);
    setFeito(null);
  }, []);

  // formulário esquecido aberto: depois de alguns minutos sem mexer, descarta e volta ao início
  useEffect(() => {
    if (form == null) return;
    let t = setTimeout(() => {}, 0);
    const armar = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        setForm(null);
        setAviso('O empréstimo anterior ficou parado e foi descartado. Comece de novo.');
      }, OCIOSO_MS);
    };
    armar();
    const eventos = ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart'] as const;
    for (const e of eventos) window.addEventListener(e, armar, true);
    return () => {
      clearTimeout(t);
      for (const e of eventos) window.removeEventListener(e, armar, true);
    };
  }, [form]);

  // a confirmação some sozinha (o próximo aluno encontra a tela inicial)
  useEffect(() => {
    if (!feito) return;
    const t = setTimeout(inicio, CONFIRMACAO_MS);
    return () => clearTimeout(t);
  }, [feito, inicio]);

  const enviar = useCallback(
    async (data: NovoEmprestimo): Promise<boolean> => {
      try {
        const emp = await api.criarEmprestimo(data);
        setForm(null);
        setFeito(emp);
        recarregar();
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onSessaoEncerrada();
          return false;
        }
        if (err instanceof ApiError && err.code === 'sem_saldo') recarregar();
        // o formulário mostra a mensagem do servidor (sem saldo, tombo já emprestado, atraso…)
        throw err instanceof ApiError ? err : new ApiError(0, err instanceof Error ? err.message : 'Não deu para registrar');
      }
    },
    [recarregar, onSessaoEncerrada]
  );

  const sair = () => {
    if (window.confirm('Sair da conta do balcão? Para voltar, alguém da equipe precisa digitar a senha.')) onSair();
  };

  return (
    <div className="balcao screen-only">
      <header className="balcao-top">
        <LogoMark size={30} />
        <div className="balcao-top-txt">
          <span className="balcao-top-nome">Empréstimo de equipamentos</span>
          <span className="balcao-top-org">{org ? `${org} · ` : ''}autoatendimento</span>
        </div>
        <button type="button" className="link-btn balcao-sair" onClick={sair} title={`Conectado como ${user.name}`}>
          Sair
        </button>
      </header>

      <main className="balcao-main">
        {feito ? (
          <section className="balcao-card balcao-ok" role="status">
            <div className="balcao-ok-icon"><Icon name="check" size={34} /></div>
            <h1>Empréstimo registrado</h1>
            <p className="balcao-ok-quem">
              <b>{feito.pessoa.nome}</b> · nº {feito.id}
            </p>
            <ul className="balcao-ok-itens">
              {feito.itens.map((l) => (
                <li key={l.id}>
                  {l.qtd} {l.unidade} · {l.item}
                  {l.tombos ? <span className="balcao-ok-tombo"> (tombo {l.tombos.replace(/\n/g, ', ')})</span> : null}
                </li>
              ))}
            </ul>
            <p className="balcao-ok-prazo">
              Devolver até <b>{fmtPrazo(feito.prazo)}</b>
            </p>
            <p className="balcao-dica">Retire os itens com a equipe do setor. Na devolução, entregue tudo à equipe.</p>
            <button type="button" className="btn-save balcao-btn" onClick={inicio}>Concluir</button>
          </section>
        ) : (
          <section className="balcao-card">
            <h1>Precisa de um equipamento?</h1>
            <p className="balcao-dica">
              Registre aqui o seu empréstimo: procure seu nome, escolha os itens (ou leia a etiqueta) e a data em que vai devolver.
            </p>
            {aviso && <div className="reg-notice balcao-aviso" role="note">{aviso}</div>}
            {erroCarga && <div className="reg-notice balcao-aviso" role="alert">{erroCarga}</div>}
            <button type="button" className="btn-save balcao-btn" onClick={abrir} disabled={!carregado}>
              <Icon name="loan" size={20} /> {carregado ? 'Novo empréstimo' : 'Carregando…'}
            </button>
          </section>
        )}
      </main>

      <Exit show={form != null}>
        {form != null && (
          <NovoEmprestimoSheet
            key={form}
            balcao
            items={items}
            emprestimos={[]}
            kits={kits}
            versao={0}
            onSubmit={enviar}
            onAdConfig={() => {}}
            onAuthError={tratarErro}
            onVerEmprestimo={() => {}}
            onVerPessoa={() => {}}
            onKits={() => {}}
            onKitSalvo={() => {}}
            onClose={inicio}
          />
        )}
      </Exit>
    </div>
  );
}
