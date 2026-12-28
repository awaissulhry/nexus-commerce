/** A table as a file that Excel opens: comma, quotes, UTF-8 with its mark. A cell that would start a formula is text. */
const cell = (value: string | number) => { const t = String(value), safe = typeof value === 'string' && /^[=+\-@\t]/.test(t) ? `'${t}` : t; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }
export const csvText = (rows: ReadonlyArray<ReadonlyArray<string | number>>) => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`
export function downloadCsv(name: string, rows: ReadonlyArray<ReadonlyArray<string | number>>): void {
  const url = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a')
  a.href = url; a.download = `${name}.csv`; a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
