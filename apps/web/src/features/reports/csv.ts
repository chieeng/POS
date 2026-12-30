import { BOM, csvCell } from '@/features/catalog/export';
import type { Grouping, Report } from './data';

/** REP-06: the report as CSV files that open in Excel (UTF-8 with a BOM, CRLF, safe cells). */
type Cell = string | number | null;
const file = (rows: Cell[][]) =>
  `${BOM}${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

const METHOD = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', credit: 'Utang' } as const;

export function summaryCsv(report: Report): string {
  const { totals, profit } = report;
  return file([
    ['Report', `${report.from} to ${report.to}`],
    [],
    ['Sales', totals.sales],
    ['Number of sales', totals.count],
    ['Discounts (deals and presets)', totals.discounts],
    ['Refunds', totals.refunds],
    ['Net sales', totals.net],
    [],
    ['Goods sold (after discounts)', profit.goods],
    ['Cost of goods sold', profit.cost],
    ['Refunded', profit.returnedRefunds],
    ['Cost of items back in stock', profit.returnedCost],
    ['Gross profit', profit.gross],
    ['Sale lines without a cost', profit.linesWithoutCost],
    [],
    ['Method', 'Sales', 'Amount'],
    ...report.byMethod.map((m) => [METHOD[m.method], m.count, m.amount]),
    [],
    ['Salesperson', 'Sales', 'Amount'],
    ...report.byPerson.map((p) => [p.name, p.count, p.sales]),
  ]);
}

export function periodsCsv(
  rows: { key: string; count: number; sales: number }[],
  grouping: Grouping,
) {
  const label = grouping === 'day' ? 'Date' : grouping === 'week' ? 'Week from' : 'Month';
  return file([[label, 'Sales', 'Amount'], ...rows.map((r) => [r.key, r.count, r.sales])]);
}

export function itemsCsv(report: Report): string {
  return file([
    ['Product', 'Unit', 'Quantity', 'Amount', 'Cost'],
    ...report.items.map((i) => [i.name, i.unit, i.qty, i.amount, i.cost]),
  ]);
}
