/**
 * The rules of every page we print as HTML (invoice, packing slips, customs paper), so that nothing leaves its place on A4:
 *   - the heads of a table stand on every page, a row is never cut in two, a title never stands alone at the foot
 *   - a number is never broken (`num`); only a name, a street or an SKU may go on in the next line (`any`)
 *   - `words` = a title: a long word gets a hyphen. Never on an SKU: its own hyphens count
 *   - `keep` = this block goes to the next page as a whole
 *   - every page says which paper it belongs to (`foot`; browsers that do not know it leave it out)
 */
const inCss = (words: string) => words.replace(/[\\"<>\n\r]/g, ' ')
export const paperCss = (foot = ''): string => `
  @page { size: A4; margin: 14mm 14mm 16mm; ${foot ? `@bottom-left { content: "${inCss(foot)}"; font: 9px sans-serif; color: #6b7280; } @bottom-right { content: counter(page) " / " counter(pages); font: 9px sans-serif; color: #6b7280; }` : ''} }
  * { box-sizing: border-box; }
  body { overflow-wrap: break-word; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr, .keep { break-inside: avoid; }
  h1, h2, h3 { break-after: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  td.num, .one { white-space: nowrap; }
  .any { overflow-wrap: anywhere; }
  .words { hyphens: auto; }
  @media print { body { margin: 0; padding: 0 1px; } }
`
