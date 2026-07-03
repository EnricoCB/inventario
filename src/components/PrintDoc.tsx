import type { Item } from '../types';
import { isLow } from '../types';
import { fmtPrintDate } from '../format';

interface Props {
  items: Item[];
  /** carimbado pelo doPrint para o "Emitido em" refletir o momento da impressão */
  date: Date;
}

/**
 * Documento "Solicitação de reposição de estoque" — visível apenas na impressão.
 * Sem assinaturas; coluna "Repor (mín.)" calculada e "Qtde sugerida" em branco
 * para preencher à mão (decisões do design, ver chat).
 */
export function PrintDoc({ items, date }: Props) {
  const lowItems = items
    .filter(isLow)
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  return (
    <div className="print-only print-doc">
      <div className="print-inner">
        <div className="print-head">
          <div>
            <div className="print-title">Solicitação de reposição de estoque</div>
            <div className="print-org">Setor de TI — Almoxarifado</div>
          </div>
          <div className="print-date">Emitido em {fmtPrintDate(date)}</div>
        </div>
        <div className="print-intro">
          Itens atualmente abaixo do estoque mínimo ({lowItems.length}). Solicita-se aprovação para reposição
          conforme quantidades sugeridas.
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
                <td className="name">{it.name}</td>
                <td className="cat">{it.category}</td>
                <td className="num">{it.qty} {it.unit}</td>
                <td className="num">{it.min}</td>
                <td className="repor">{(it.min ?? 0) - it.qty} {it.unit}</td>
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
