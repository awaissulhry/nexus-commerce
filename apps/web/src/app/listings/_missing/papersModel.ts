/** Papers of a product: the wire of `/api/products-tabs/papers`, and the form. Pure. */
export type RowTone = 'success' | 'warning' | 'danger' | 'neutral'
export interface PaperRow { id: string; kind: string; what: string; word: string; tone: RowTone; until: string | null; places: string; certId: string | null }
export interface PaperView { id: string; kind: string; number: string | null; rule: string | null; level: string | null; givenBy: string | null; from: string | null; until: string | null; colours: string[]; sizes: string[]; notes: string | null; file: { name: string; bytes: number | null; pages: number | null; href: string } | null; replaced: string | null; by: string | null; also: Array<{ id: string; name: string }> }
export interface PapersPage {
  id: string; name: string; rows: PaperRow[]; open: number; papers: PaperView[]; colours: string[]; sizes: string[]; hsCode: string | null; others: Array<{ id: string; name: string; sku: string; same: boolean; hasPaper: boolean }>
  all: { ending: Array<{ id: string; name: string; until: string; days: number }>; endingBefore: string; without: Array<{ id: string; name: string; unfinished: boolean }> }
  warn: { days: number; mail: boolean; mailsOn?: boolean; people: Array<{ id: string; name: string; on: boolean }> }; noFiles: string | null
  buyer: BuyerPapers
}
/** "Paper for the buyer": one link for each language, for the whole business. */
export interface BuyerPapers { papers: Array<{ code: string; name: string; url: string | null; needed: boolean }>; noFiles: string | null }
export interface PaperFile { key: string | null; name: string; bytes: number; pages: number }
export interface PaperFacts { kind: string | null; number: string | null; rule: string | null; level: string | null; givenBy: string | null; from: string | null; until: string | null }
export interface PaperUndo { made: string[]; replaced: string[]; deleted: string[]; before: unknown[] }

export const KINDS = [['CE', 'CE test paper'], ['EU_DECLARATION', 'EU declaration'], ['EN_1621', 'Protectors'], ['REACH', 'Leather test (REACH)'], ['MANUAL', 'Paper for the buyer'], ['OTHER', 'Other paper']] as const
/** The kinds of old rows ("EN_17092") are CE test papers too. */
export const kindOf = (certType: string) => (/^EN_(?:13595|17092|13594|13634)$/.test(certType) ? 'CE' : KINDS.some(([k]) => k === certType) ? certType : 'OTHER')
export const kindName = (kind: string) => KINDS.find(([k]) => k === kind)?.[1] ?? 'Other paper'
/** What the paper can say about its class; a protector has a level. */
export const LEVELS: Record<string, readonly string[]> = { CE: ['AAA', 'AA', 'A', 'B', 'C', 'level 1', 'level 2'], EN_1621: ['level 1', 'level 2'], EU_DECLARATION: [], REACH: [], MANUAL: [], OTHER: [] }
/** The rules most papers follow, to pick from while typing. */
export const RULES: Record<string, readonly string[]> = { CE: ['EN 17092-2:2020', 'EN 17092-3:2020', 'EN 17092-4:2020', 'EN 13594:2015', 'EN 13634:2017'], EN_1621: ['EN 1621-1:2012', 'EN 1621-2:2014', 'EN 1621-3:2018'], EU_DECLARATION: ['EU 2016/425'], REACH: ['EC 1907/2006'], OTHER: [] }

export interface Form { certId: string | null; replaces: string | null; kind: string; number: string; rule: string; level: string; givenBy: string; from: string; until: string; colour: string; file: PaperFile | null | undefined; also: string[] }
/** `file: undefined` = the file of the paper stays as it is. */
export const formOf = (p: PaperView): Form => ({ certId: p.id, replaces: null, kind: kindOf(p.kind), number: p.number ?? '', rule: p.rule ?? '', level: p.level ?? '', givenBy: p.givenBy ?? '', from: p.from ?? '', until: p.until ?? '', colour: p.colours[0] ?? '', file: undefined, also: [] })
export const emptyForm = (kind: string, replaces: string | null): Form => ({ certId: null, replaces, kind, number: '', rule: '', level: '', givenBy: '', from: '', until: '', colour: '', file: null, also: [] })
/** What the PDF says goes into empty fields and into fields the PDF filled before; what a person typed stays. */
export function withFacts(form: Form, facts: PaperFacts, before: PaperFacts | null): Form {
  const next = { ...form } as Form & Record<string, unknown>
  for (const key of ['number', 'rule', 'level', 'givenBy', 'from', 'until'] as const) if (facts[key] && (!form[key] || form[key] === (before?.[key] ?? ''))) next[key] = facts[key]!
  if (facts.kind && !form.certId) next.kind = facts.kind
  return next
}
export const askOf = (f: Form) => ({ certId: f.certId, replaces: f.replaces, kind: f.kind, number: f.number, rule: f.rule, level: f.level, givenBy: f.givenBy, from: f.from || null, until: f.until || null, colours: f.colour ? [f.colour] : [], ...(f.file === undefined ? {} : { file: f.file }), also: f.also })
/** Why the paper cannot be saved yet; null = it can. */
export function heldWords(f: Form, had: Form | null): string | null {
  if (f.from && f.until && f.until < f.from) return '“Until” is before “From”.'
  if (!f.number.trim() && !f.rule.trim() && !f.givenBy.trim() && !f.until && !f.file) return 'Take the PDF of the paper, or type its number.'
  return had && JSON.stringify(askOf(had)) === JSON.stringify(askOf(f)) ? 'Nothing changed.' : null
}
/** "Vento, Alpina and 3 more". */
export const someNames = (list: ReadonlyArray<{ name: string }>, max = 3) => `${list.slice(0, max).map((x) => x.name.split(/[,(]/)[0].trim()).join(', ')}${list.length > max ? ` and ${list.length - max} more` : ''}`
