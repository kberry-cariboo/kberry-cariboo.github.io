import { Icon } from "./misc-ui.js";

export interface ExportBarProps {
  onAdd?: (...args: any[]) => any;
  onCSV: (...args: any[]) => any;
  onPrint: (...args: any[]) => any;
  style?: Record<string, any>;
}
// The one export/add toolbar, used on every view that has one. All three
// buttons share a single size (cf-btn--md) and differ only in variant —
// CSV and PDF used to carry their own inline 11px/4px-12px, which put two
// type scales side by side in the same row on every screen.
export const ExportBar = ({ onAdd, onCSV, onPrint, style = {} }: ExportBarProps) => <div
  data-noprint={true}
  className="export-bar"
  style={style}
>
  {onCSV && <button
    onClick={onCSV}
    title="Export to CSV"
    className="cf-btn cf-btn--secondary cf-btn--md cf-btn--iconrow-sm cf-btn--nowrap"
  >
    <Icon name="download" size={12} />
    CSV
  </button>}
  {onPrint && <button
    onClick={onPrint}
    title="Print / Save as PDF"
    className="cf-btn cf-btn--secondary cf-btn--md cf-btn--iconrow-sm cf-btn--nowrap"
  >
    <Icon name="printer" size={12} />
    PDF
  </button>}
  {onAdd && <button
    onClick={onAdd}
    title="Add Entry"
    className="cf-btn cf-btn--primary cf-btn--md cf-btn--nowrap"
  >
    + Add
  </button>}
</div>;
