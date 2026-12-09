import { useState } from 'react';
import type { Lev } from '../types';
import { downloads } from '../api';
import { fmtDayMonth, fmtNum } from '../format';

interface Props {
  lev: Lev;
  /** tipos de item com algo registrado (total > 0) */
  tipos: number;
  /** unidades somadas (bons + defeito + descarte) */
  unidades: number;
  /** (o botão Registrar fica no topo da página e na barra de abas) */
  onRegistrar?: () => void;
  /** opcionais: o botão só aparece quando o handler é passado */
  onAndamento?: () => void;
  onEncerrar?: () => void;
  /** imprime a folha de levantamento em branco */
  onFolha?: () => void;
}

/** Faixa do levantamento aberto, no Estoque, abaixo do header. */
export function LevantamentoBar({ lev, tipos, unidades, onAndamento, onEncerrar, onFolha }: Props) {
  // no celular, só "Andamento" fica à vista; o resto abre em "Mais"
  const [mais, setMais] = useState(false);
  return (
    <div className={`lev-bar${mais ? ' mais-aberto' : ''}`}>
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
        {onAndamento && <button className="lev-btn primary" onClick={onAndamento}>Andamento</button>}
        <button type="button" className="lev-btn lev-mais" aria-expanded={mais} onClick={() => setMais((v) => !v)}>
          {mais ? 'Menos' : 'Mais'}
        </button>
        <a className="lev-btn lev-extra" href={downloads.levPlanilha(lev.id)} download>Baixar planilha</a>
        {onFolha && (
          <button className="lev-btn lev-extra" onClick={onFolha} title="Folha para anotar no papel">
            Folha em branco
          </button>
        )}
        {onEncerrar && <button className="lev-btn lev-extra" onClick={onEncerrar}>Encerrar</button>}
      </div>
    </div>
  );
}
