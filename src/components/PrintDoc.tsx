import type { Item, Lev } from '../types';
import { isLow, needsRepor } from '../types';
import { fmtPrintDate } from '../format';

export type PrintMode = 'faltas' | 'folha';

interface Props {
  mode: PrintMode;
  items: Item[];
  /** nome do setor (settings.orgName) */
  orgName: string;
  /** levantamento aberto (a folha em branco mostra o título) */
  lev: Lev | null;
  /** carimbado pelo doPrint para o "Emitido em" refletir o momento da impressão */
  date: Date;
}

/** Linhas em branco da folha de levantamento (cabem numa A4 em pé). */
const FOLHA_LINHAS = 22;

/** Documento de impressão — visível apenas na impressão (@media print). */
export function PrintDoc({ mode, items, orgName, lev, date }: Props) {
  const org = orgName || 'Setor de TI';
  return mode === 'folha' ? (
    <FolhaLevantamento org={org} lev={lev} />
  ) : (
    <ListaFaltas org={org} items={items} date={date} />
  );
}

/**
 * "Solicitação de reposição de estoque": itens abaixo do mínimo ou marcados para reposição.
 * Sem assinaturas; coluna "Repor (mín.)" calculada e "Qtde sugerida" em branco
 * para preencher à mão (decisões do design, ver chat).
 */
function ListaFaltas({ org, items, date }: { org: string; items: Item[]; date: Date }) {
  const lowItems = items
    .filter(needsRepor)
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  return (
    <div className="print-only print-doc">
      <div className="print-inner">
        <div className="print-head">
          <div>
            <div className="print-title">Solicitação de reposição de estoque</div>
            <div className="print-org">{org}</div>
          </div>
          <div className="print-date">Emitido em {fmtPrintDate(date)}</div>
        </div>
        <div className="print-intro">
          Itens abaixo do estoque mínimo ou marcados para reposição/substituição ({lowItems.length}). Solicita-se
          aprovação para reposição conforme quantidades sugeridas.
        </div>
        <table className="print-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Categoria</th>
              <th className="num">Em estoque</th>
              <th className="num">Mínimo</th>
              <th className="num">Repor (mín.)</th>
              <th className="sug">Qtde sugerida</th>
            </tr>
          </thead>
          <tbody>
            {lowItems.map((it) => (
              <tr key={it.id}>
                <td className="name">
                  {it.name}
                  {it.reporFlag && (
                    <span className="print-flag">
                      {' '}— marcado para reposição/substituição{it.note ? `: ${it.note}` : ''}
                    </span>
                  )}
                </td>
                <td className="cat">{it.category}</td>
                <td className="num">{it.qty} {it.unit}</td>
                <td className="num">{it.min ?? '—'}</td>
                <td className="repor">{isLow(it) && it.min != null ? `${it.min - it.qty} ${it.unit}` : '—'}</td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
        <div className="print-foot">
          "Repor (mín.)" é a quantidade mínima para o item voltar ao estoque mínimo. A coluna "Qtde sugerida"
          pode ser preenchida à mão.
        </div>
      </div>
    </div>
  );
}

/** Folha em branco para anotar o levantamento no papel (lugares sem rede, ou para passar depois). */
function FolhaLevantamento({ org, lev }: { org: string; lev: Lev | null }) {
  return (
    <div className="print-only print-doc folha">
      <div className="print-inner">
        <div className="print-head">
          <div>
            <div className="print-title">Folha de levantamento — {org}</div>
            {lev && <div className="print-org">{lev.titulo}</div>}
          </div>
          <div className="print-date">Folha ____ de ____</div>
        </div>
        <div className="folha-fields">
          <div className="folha-field wide">
            <span>Local</span>
            <i />
          </div>
          <div className="folha-field">
            <span>Responsável</span>
            <i />
          </div>
          <div className="folha-field date">
            <span>Data</span>
            <i />
          </div>
        </div>
        <table className="print-table folha-table">
          <colgroup>
            <col className="c-item" />
            <col className="c-cat" />
            <col className="c-n" />
            <col className="c-n" />
            <col className="c-n" />
            <col className="c-obs" />
          </colgroup>
          <thead>
            <tr>
              <th>Item</th>
              <th>Categoria</th>
              <th className="ctr">Bons</th>
              <th className="ctr">Com defeito</th>
              <th className="ctr">Para descarte</th>
              <th>Tombos / nº de série / observação</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: FOLHA_LINHAS }, (_, i) => (
              <tr key={i}>
                <td />
                <td />
                <td />
                <td />
                <td />
                <td />
              </tr>
            ))}
          </tbody>
        </table>
        <div className="print-foot">
          Um tipo de material por linha. Bons = em condições de uso. Computadores e monitores: anote um tombo por
          linha (tombo | nº de série | observação). Conservação, se quiser: Novo · Bom · Regular · Ruim.
        </div>
      </div>
    </div>
  );
}
