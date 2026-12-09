import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { BackupStatus } from '../types';
import { Sheet } from './Sheet';

const fmtTamanho = (b: number) =>
  b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(b / 1024)).toLocaleString('pt-BR')} KB`;

/** "hoje 14:02", "ontem 02:00", "07/12 02:00" */
export function quandoBackup(ms: number): string {
  const d = new Date(ms);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dia = new Date(d);
  dia.setHours(0, 0, 0, 0);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const n = Math.round((hoje.getTime() - dia.getTime()) / 864e5);
  if (n === 0) return `hoje ${hora}`;
  if (n === 1) return `ontem ${hora}`;
  if (n === -1) return `amanhã ${hora}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`;
}

/** separador de pasta do servidor (Windows ou Linux), para montar os caminhos das instruções */
const sep = (p: string) => (p.includes('\\') ? '\\' : '/');

interface Props {
  status: BackupStatus | null;
  onStatus: (s: BackupStatus) => void;
  onDone: (msg: string) => void;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

/** Menu do usuário → Backup: situação, "Fazer backup agora" e como restaurar. */
export function BackupSheet({ status, onStatus, onDone, onClose, onAuthError }: Props) {
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  /** a situação mostrada é a lida agora (a do App pode ser de antes do backup automático) */
  const [lido, setLido] = useState(false);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const authRef = useRef(onAuthError);
  authRef.current = onAuthError;

  // abre sempre com a situação atual
  useEffect(() => {
    api
      .backupStatus()
      .then((s) => {
        onStatusRef.current(s);
        setLido(true);
      })
      .catch((err) => {
        setLido(true);
        if (err instanceof ApiError && err.status === 401) authRef.current(err);
        else setErro(err instanceof Error ? err.message : 'Erro ao ler a situação do backup');
      });
  }, []);

  const fazer = async () => {
    setBusy(true);
    setErro('');
    try {
      const s = await api.fazerBackup();
      onStatus(s);
      onDone(s.ultimo ? `Backup feito · ${s.ultimo.arquivo} (${fmtTamanho(s.ultimo.tamanho)})` : 'Backup feito');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError(err);
      if (err instanceof ApiError && err.data?.status) onStatus(err.data.status as BackupStatus);
      setErro(err instanceof Error ? err.message : 'O backup falhou');
    } finally {
      setBusy(false);
    }
  };

  const s = lido ? status : null;
  const recentes = s?.arquivos.slice(0, 4) ?? [];
  const resto = (s?.arquivos.length ?? 0) - recentes.length;
  const dataDir = s?.dataDir ?? 'data';
  const barra = sep(dataDir);

  return (
    <Sheet
      title="Backup"
      sub="Cópia automática do banco de dados, todo dia"
      onClose={onClose}
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy || !s || s.emAndamento} onClick={fazer}>
            {busy || s?.emAndamento ? 'Fazendo backup…' : 'Fazer backup agora'}
          </button>
        </>
      }
    >
      {erro ? (
        <div className="bk-alert" role="alert">{erro}</div>
      ) : (
        s?.aviso && <div className="bk-alert" role="alert">{s.aviso}</div>
      )}
      {!s ? (
        <div className="lev-empty">Carregando…</div>
      ) : (
        <>
          <div className="bk-panel">
            <div className="bk-row">
              <div className="bk-k">Último backup</div>
              <div className="bk-v">
                {s.ultimo ? (
                  <>
                    <b>{quandoBackup(s.ultimo.em)}</b> · {fmtTamanho(s.ultimo.tamanho)}
                    <div className="bk-sub">{s.ultimo.motivo === 'automático' ? 'automático' : s.ultimo.motivo}</div>
                  </>
                ) : (
                  <span className="bk-muted">Nenhum ainda{s.proximo ? ' — o primeiro sai logo depois de o app iniciar' : ''}</span>
                )}
              </div>
            </div>
            {s.proximo != null && (
              <div className="bk-row">
                <div className="bk-k">Próximo automático</div>
                <div className="bk-v">{quandoBackup(s.proximo)}</div>
              </div>
            )}
            <div className="bk-row">
              <div className="bk-k">Onde fica</div>
              <div className="bk-v">
                <code className="bk-path">{s.pasta}</code>
                <div className="bk-sub">
                  Guarda os {s.diarios} backups diários mais recentes e o primeiro de cada mês ({s.mensais} meses).
                </div>
              </div>
            </div>
            <div className="bk-row">
              <div className="bk-k">Cópia em outro lugar</div>
              <div className="bk-v">
                {s.extra ? (
                  <>
                    <code className="bk-path">{s.extra.pasta}</code>
                    <div className={`bk-sub${s.extra.ok === false ? ' bad' : ''}`}>
                      {s.extra.ok === false
                        ? `Falhou: ${s.extra.erro}`
                        : s.extra.em
                          ? `Copiado ${quandoBackup(s.extra.em)} · banco, fotos e planilhas`
                          : 'Banco, fotos e planilhas são copiados a cada backup'}
                    </div>
                  </>
                ) : (
                  <span className="bk-muted">
                    Não configurada. Defina <code>BACKUP_DIR</code> no servidor (ex.: uma pasta de rede ou outro disco) para
                    copiar também o banco, as fotos e as planilhas — o backup no mesmo disco não salva de um disco queimado.
                  </span>
                )}
              </div>
            </div>
            {recentes.length > 0 && (
              <div className="bk-row">
                <div className="bk-k">Guardados</div>
                <div className="bk-v">
                  <ul className="bk-files">
                    {recentes.map((a) => (
                      <li key={a.nome}>
                        <code>{a.nome}</code> <span className="bk-muted">· {fmtTamanho(a.tamanho)}{a.tipo === 'mensal' ? ' · mensal' : ''}</span>
                      </li>
                    ))}
                  </ul>
                  {resto > 0 && <div className="bk-sub">e mais {resto} {resto === 1 ? 'arquivo' : 'arquivos'}</div>}
                </div>
              </div>
            )}
          </div>

          <div className="lev-sec-title bk-title">Como restaurar</div>
          <ol className="bk-steps">
            <li>
              <b>Pare o app</b> (Ctrl+C na janela do servidor, ou pare a tarefa/serviço). Ao parar, o banco é consolidado num
              arquivo só.
            </li>
            <li>
              Em <code className="bk-path">{dataDir}</code>, mova <code>estoque.db</code> — e <code>estoque.db-wal</code> e{' '}
              <code>estoque.db-shm</code>, se existirem — para uma pasta de guarda. Não apague: é o estado atual.
            </li>
            <li>
              Copie o backup escolhido (ex.: <code>{`backups${barra}${s.ultimo?.arquivo ?? 'estoque-AAAA-MM-DD.db'}`}</code>)
              para essa mesma pasta, com o nome <code>estoque.db</code>.
            </li>
            {s.extra && (
              <li>
                Fotos ou planilhas perdidas: copie as pastas <code>fotos</code> e <code>levantamentos</code> da cópia em
                outro lugar (acima) para essa mesma pasta.
              </li>
            )}
            <li>Inicie o app e confira os itens e os empréstimos.</li>
          </ol>
        </>
      )}
    </Sheet>
  );
}
