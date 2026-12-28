/**
 * O.23b — minimal CSV writer.
 *
 * One-call helper that takes a header row + an array of plain
 * objects and returns a UTF-8 CSV string with proper escaping.
 * Avoids pulling in csv-stringify or papaparse for the two
 * export endpoints (orders + customers) we need today.
 *
 * Escaping: any value containing comma, double-quote, CR, or LF
 * gets wrapped in double-quotes with internal double-quotes
 * doubled (RFC 4180). null/undefined → empty cell. Date → ISO
 * string. number/bigint → string.
 *
 * Caller decides headers explicitly so column order is stable
 * across export runs (operators paste these into Excel and rely
 * on column position).
 */

export function csvCell(v: unknown): string {
  if (v == null) return ''
  let s: string
  if (v instanceof Date) s = v.toISOString()
  else if (typeof v === 'bigint') s = v.toString()
  else if (typeof v === 'object') s = JSON.stringify(v)
  else s = String(v)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/**
 * A text that a person outside wrote (a name, a title): Excel runs a cell that begins with "=", "+", "-" or "@" as a formula, so
 * it gets a "'" in front. A number stays a number, also a negative one.
 */
export function textCell(value: string | null | undefined): string {
  if (!value) return ''
  return /^[=+\-@\t\r]/.test(value) && !/^[+-]?\d[\d.,]*$/.test(value) ? `'${value}` : value
}

/** The head of a column that is empty for this person, and why: the person who opens the file may be another one. */
export const leftOut = (label: string) => `${label} (left out: it needs the right to export buyers)`

/** The mark at the start of a file that a person opens: without it Excel shows two wrong signs for every é, í and ü. */
export const forExcel = (body: string): string => (body.startsWith('\uFEFF') ? body : `\uFEFF${body}`)

export function csvRow(cells: unknown[]): string {
  return cells.map(csvCell).join(',')
}

export function csvDocument(headers: string[], rows: unknown[][]): string {
  const lines: string[] = [csvRow(headers)]
  for (const r of rows) lines.push(csvRow(r))
  // \r\n per RFC 4180; Excel-on-mac handles \n too but \r\n is safest.
  return lines.join('\r\n') + '\r\n'
}
