import type { Lev } from '../types';
import { downloads } from '../api';
import { fmtDayMonth, fmtNum } from '../format';

interface Props {
  lev: Lev;
  /** tipos de item com algo registrado (total > 0) */
  tipos: number;
  /** unidades somadas (bons + defeito + descarte) */
  unidades: number;
  onRegistrar: () => void;
  /** opcionais: o botão só aparece quando o handler é passado */
  onAndamento?: () => void;
  onEncerrar?: () => void;
  /** imprime a folha de levantamento em branco */
  onFolha?: () => void;
}

/** Faixa do levantamento aberto, no Estoque, abaixo do header. */
export function LevantamentoBar({ lev, tipos, unidades, onRegistrar, onAndamento, onEncerrar, onFolha }: Props) {
  return (
    <div className="lev-bar">
      <div className="lev-bar-info">
        <span className="lev-bar-tag">
          <span className="lev-dot" />
          Levantamento
        </span>
        <span className="lev-bar-title" title={lev.titulo}>{lev.titulo}</span>
        <span className="lev-bar-meta">
          desde {fmtDayMonth(lev.startedAt)} · <b>{fmtNum(tipos)}</b> {tipos === 1 ? 'tipo' : 'tipos'} ·{' '}
          <b>{fmtNum(unidades)}</b> {unidades === 1 ? 'unidade' : 'unidades'}
        </span>
      </div>
      <div className="lev-bar-actions">
        <button className="lev-btn primary lev-registrar" onClick={onRegistrar}>Registrar item</button>
        {onAndamento && <button className="lev-btn" onClick={onAndamento}>Andamento</button>}
        <a className="lev-btn" href={downloads.levPlanilha(lev.id)} download>Baixar planilha</a>
        {onFolha && (
          <button className="lev-btn" onClick={onFolha} title="Folha para anotar no papel">
            Imprimir folha em branco
          </button>
        )}
        {onEncerrar && <button className="lev-btn" onClick={onEncerrar}>Encerrar</button>}
      </div>
    </div>
  );
}
