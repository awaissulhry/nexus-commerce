/**
 * A file with the places of a person's words in the normal results, from another tool: four columns, word, market, place and
 * day. Every line is looked at before anything is sent; a line that is not right is left out, with its number and the reason. Pure.
 */
import type { Place } from './rankApi'

export interface PlacesRead { good: Place[]; bad: Array<{ line: number; why: string }>; /** The file has no such columns at all. */ error: string | null }
const HEAD: Readonly<Record<'word' | 'market' | 'place' | 'day', readonly string[]>> = { word: ['word', 'keyword', 'search', 'search term', 'query'], market: ['market', 'marketplace', 'country'], place: ['place', 'rank', 'organic rank', 'position'], day: ['day', 'date', 'captured at', 'capturedat'] }
const NAMES: Readonly<Record<string, string>> = { italy: 'IT', italia: 'IT', germany: 'DE', deutschland: 'DE', france: 'FR', spain: 'ES', 'españa': 'ES', 'united kingdom': 'UK', gb: 'UK' }

/** One line of a CSV with commas or semicolons, quotes too. */
export function cellsOf(line: string, by: string): string[] {
  const out: string[] = []; let at = '', quoted = false
  for (let i = 0; i < line.length; i++) { const c = line[i]!; if (quoted) { if (c === '"' && line[i + 1] === '"') { at += '"'; i++ } else if (c === '"') quoted = false; else at += c } else if (c === '"') quoted = true; else if (c === by) { out.push(at); at = '' } else at += c }
  return [...out, at].map((x) => x.trim())
}
/** "2026-12-22", "22.12.2026", "22/12/2026" → a day; a day in the future is none. */
export function dayOf(text: string, now = Date.now()): string | null {
  const t = text.trim(), iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t), eu = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(t), [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : eu ? [eu[3], eu[2], eu[1]] : []
  if (!y) return null
  const at = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return at.getUTCMonth() === Number(m) - 1 && at.getUTCDate() === Number(d) && +at <= now ? at.toISOString().slice(0, 10) : null
}
export function readPlaces(rows: readonly (readonly string[])[], markets: readonly string[], now = Date.now()): PlacesRead {
  const first = rows.findIndex((r) => r.some((c) => c.trim())), head = (rows[first] ?? []).map((c) => c.toLowerCase().replace(/[_-]/g, ' ').trim()), at = Object.fromEntries(Object.entries(HEAD).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))])) as Record<keyof typeof HEAD, number>
  const missing = (Object.keys(at) as Array<keyof typeof HEAD>).filter((k) => at[k] < 0)
  if (first < 0) return { good: [], bad: [], error: 'The file is empty' }
  if (missing.length) return { good: [], bad: [], error: `The first line must name four columns: word, market, place, day. ${missing.length === 1 ? 'This one is' : 'These are'} missing: ${missing.join(', ')}` }
  const good: Place[] = [], bad: PlacesRead['bad'] = []
  rows.forEach((r, i) => {
    if (i <= first || !r.some((c) => c.trim())) return
    const cell = (k: keyof typeof HEAD) => (r[at[k]] ?? '').trim(), word = cell('word'), raw = cell('market'), market = NAMES[raw.toLowerCase()] ?? raw.toUpperCase(), place = Number(cell('place').replace(',', '.')), day = dayOf(cell('day'), now)
    const why = !word ? 'has no word' : !markets.includes(market) ? `has a market that Nexus does not read: ${raw || 'none'}` : !Number.isInteger(place) || place < 1 ? 'has a place that is not 1 or more' : !day ? 'has no right day' : null
    if (why) bad.push({ line: i + 1, why }); else good.push({ keyword: word, marketplace: market, organicRank: place, capturedAt: `${day}T00:00:00.000Z` })
  })
  return { good, bad, error: null }
}
/** The lines of a CSV file, or of the first sheet of an Excel file. */
export async function rowsOfFile(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { Workbook } = (await import('exceljs')).default, book = new Workbook(), out: string[][] = []
    await book.xlsx.load(await file.arrayBuffer())
    book.worksheets[0]?.eachRow({ includeEmpty: true }, (row) => { const v = row.values as unknown[]; out.push(Array.from({ length: Math.max(0, v.length - 1) }, (_, i) => { const c = v[i + 1]; return c instanceof Date ? c.toISOString().slice(0, 10) : c == null ? '' : typeof c === 'object' ? String((c as { text?: unknown; result?: unknown }).text ?? (c as { result?: unknown }).result ?? '') : String(c) })) })
    return out
  }
  const text = (await file.text()).replace(/^\uFEFF/, ''), lines = text.split(/\r?\n/), first = lines.find((l) => l.trim()) ?? '', by = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ','
  return lines.map((l) => cellsOf(l, by))
}
