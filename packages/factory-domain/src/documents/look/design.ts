import { z } from 'zod'
import { said, inWords, type Issue } from '../../core/errors'
import { DOCUMENT_LAYOUTS, MANDATORY_COLUMNS, type ColumnKey, type LayoutTemplate } from '../layouts'
import { DOCUMENT_PLACEHOLDERS } from '../../templates/documents'
import { placeholderProblems } from '../../templates/placeholders'
import { documentTypeOf, isOwnColumn, mainColumnOf, OFFERED_COLUMNS, PAPERS, takesOwnColumns, takesSums, type LookColumnKey, type Paper } from './papers'

/**
 * How the papers look, as data: one design for the nine papers (papers.ts) in both languages. A paper has four parts:
 *
 *   top     the first page, above the lines            shared by every paper (a thing may stand on some papers only: `only`)
 *   lines   the sheet of the goods: its columns, rows  each paper's own
 *   after   under the lines                            each paper's own
 *   foot    the end of every page                      shared
 *
 * A part is rows; in a row things stand beside each other on twelve steps (`at` and `span`), so nothing can cover anything, and
 * what stands under a long order moves down with it (a second page comes by itself). A thing is either content of the document
 * (the company, the title, the totals: the look says where it stands and how big, never what it says) or something the look adds
 * (words, a line, a picture, room). No number of a paper comes from here: words may only name values of the document.
 *
 * What the law wants on a paper is required (`requiredThings`, `MANDATORY_COLUMNS`): it can be moved, not left out, nor made too
 * small to read (`smallestSpan`, `smallestWidth`: the designer holds the same floors). A design is checked when it is saved and when
 * it is used (`designProblems`); the printer puts a lost one back at its usual place and gives a narrow one its room
 * (`withRequired`), it never refuses to print for it. Pure.
 */

export const STYLES = ['BEFORE', 'CLEAR', 'BAND', 'LETTER'] as const
export type Style = (typeof STYLES)[number]
/** The three ready looks; BEFORE is the paper as it was before there were looks. */
export const READY_LOOKS = ['CLEAR', 'BAND', 'LETTER'] as const satisfies readonly Style[]
export type ReadyLook = (typeof READY_LOOKS)[number]

/** Inter (clear) and a book face; both are embedded in every PDF (apps/factory-api platform/documents/fonts.ts). */
export const LETTERS = ['INTER', 'BOOK'] as const
export type Letters = (typeof LETTERS)[number]

/** The white edge of the page, in millimetres. */
export const EDGE_MM = { NARROW: 10, NORMAL: 15, WIDE: 20 } as const
export const EDGES = ['NARROW', 'NORMAL', 'WIDE'] as const
export type Edge = (typeof EDGES)[number]

export const PARTS = ['top', 'after', 'foot'] as const
export type Part = (typeof PARTS)[number]

export const DESIGN_LIMITS = Object.freeze({
  /** Things on one paper, its columns, its pictures. */
  things: 40,
  columns: 14,
  pictures: 10,
  rows: 30,
  beside: 4,
  words: 2000,
  label: 40,
  size: { min: 6, max: 28 },
  scale: { min: 70, max: 160 },
  pictureMm: { min: 5, max: 80 },
  spaceMm: { min: 2, max: 100 },
  /** Per mille of the sheet's width. */
  columnWidth: { min: 30, max: 900 },
})

const HEX = /^#[0-9a-f]{6}$/
const id = z.string().regex(/^[a-z0-9]{1,12}$/)
const align = z.enum(['LEFT', 'CENTRE', 'RIGHT'])
export type Align = z.infer<typeof align>
const words = (max: number) => z.strictObject({ it: z.string().max(max), en: z.string().max(max) })
const base = {
  id,
  align: align.optional(),
  /** The papers it stands on; absent: every paper. */
  only: z.array(z.enum(PAPERS)).min(1).max(PAPERS.length).optional(),
  /** The size of its letters, percent; absent: 100. */
  scale: z.number().int().min(DESIGN_LIMITS.scale.min).max(DESIGN_LIMITS.scale.max).optional(),
}
const ink = z.union([z.enum(['TEXT', 'MUTED', 'MINE']), z.string().regex(HEX)])

/** What the document itself says; a look places it. Each at most once on a paper. */
export const DOCUMENT_THINGS = ['company', 'title', 'party', 'places', 'parties', 'facts', 'pay', 'totals', 'notes', 'notices', 'signatures', 'intro', 'terms', 'legal', 'page'] as const
export type DocumentThing = (typeof DOCUMENT_THINGS)[number]
/** What a look adds. */
export const ADDED_THINGS = ['logo', 'picture', 'text', 'line', 'space', 'signature'] as const
export type AddedThing = (typeof ADDED_THINGS)[number]
export type ThingKind = DocumentThing | AddedThing

const plain = <K extends string>(kind: K) => z.strictObject({ ...base, kind: z.literal(kind) })
const thing = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, kind: z.literal('company'), /** The logo above the name (else it is a thing of its own). */ logo: z.boolean().optional() }),
  plain('title'),
  plain('party'),
  plain('places'),
  plain('parties'),
  z.strictObject({ ...base, kind: z.literal('facts'), perRow: z.number().int().min(2).max(4) }),
  plain('pay'),
  plain('totals'),
  plain('notes'),
  plain('notices'),
  plain('signatures'),
  plain('intro'),
  plain('terms'),
  plain('legal'),
  plain('page'),
  z.strictObject({ ...base, kind: z.literal('logo'), height: z.number().min(DESIGN_LIMITS.pictureMm.min).max(DESIGN_LIMITS.pictureMm.max) }),
  z.strictObject({ ...base, kind: z.literal('picture'), fileId: z.uuid(), height: z.number().min(DESIGN_LIMITS.pictureMm.min).max(DESIGN_LIMITS.pictureMm.max) }),
  z.strictObject({ ...base, kind: z.literal('text'), words: words(DESIGN_LIMITS.words), size: z.number().min(DESIGN_LIMITS.size.min).max(DESIGN_LIMITS.size.max), bold: z.boolean(), italic: z.boolean(), ink }),
  z.strictObject({ ...base, kind: z.literal('line'), thick: z.boolean(), mine: z.boolean() }),
  z.strictObject({ ...base, kind: z.literal('space'), /** Millimetres; FILL: all that is left of the page. */ height: z.union([z.number().min(DESIGN_LIMITS.spaceMm.min).max(DESIGN_LIMITS.spaceMm.max), z.literal('FILL')]) }),
  z.strictObject({ ...base, kind: z.literal('signature'), words: words(80) }),
])
export type Thing = z.infer<typeof thing>
export type ThingOf<K extends ThingKind> = Extract<Thing, { kind: K }>

const cell = z.strictObject({ at: z.number().int().min(0).max(11), span: z.number().int().min(1).max(12), thing })
export type Cell = z.infer<typeof cell>
const row = z.strictObject({ id, /** On a full-width band of the look's colour (above the lines only). */ band: z.boolean().optional(), cells: z.array(cell).min(1).max(DESIGN_LIMITS.beside) })
export type Row = z.infer<typeof row>
const rows = z.array(row).max(DESIGN_LIMITS.rows)

const column = z.strictObject({
  key: z.string().max(20),
  /** Per mille of the sheet; the widths together are 1000. */
  width: z.number().int().min(DESIGN_LIMITS.columnWidth.min).max(DESIGN_LIMITS.columnWidth.max),
  align: align.optional(),
  /** Its name on the paper; absent: the document's own word. A column the law wants keeps its word. */
  label: words(DESIGN_LIMITS.label).optional(),
})
export type DesignColumn = z.infer<typeof column>
const lines = z.strictObject({
  columns: z.array(column).min(1).max(DESIGN_LIMITS.columns),
  stripes: z.boolean(),
  /** A last row with all pieces. */
  count: z.boolean(),
  /** A row with the sum after the last line of each order, of each delivery note. */
  sums: z.array(z.enum(['ORDER', 'DDT'])).max(2),
})
export type DesignLines = z.infer<typeof lines>

export const paperDesign = z.strictObject({
  v: z.literal(1),
  style: z.enum(STYLES),
  letters: z.enum(LETTERS),
  /** `#rrggbb`; null: the company's colour (its branding), else the look's own blue. */
  colour: z.string().regex(HEX).nullable(),
  edge: z.enum(EDGES),
  top: rows,
  foot: rows,
  papers: z.strictObject(Object.fromEntries(PAPERS.map((paper) => [paper, z.strictObject({ lines, after: rows })])) as Record<Paper, z.ZodObject<{ lines: typeof lines; after: typeof rows }, z.core.$strict>>),
})
export type PaperDesign = z.infer<typeof paperDesign>

// ── what can still be read ───────────────────────────────────────────────────────────────────────────────────────────

const SMALLEST_SPAN: Readonly<Partial<Record<ThingKind, number>>> = { company: 3, title: 3, party: 3, places: 3, parties: 6, facts: 6, pay: 4, totals: 5, notes: 3, notices: 6, signatures: 6, intro: 3, terms: 3, legal: 6, page: 2 }
/** The fewest of the twelve steps a thing takes, so that what the document says in it can be read on every edge. */
export const smallestSpan = (kind: ThingKind): number => SMALLEST_SPAN[kind] ?? 1

/** Per mille: what a usual number (or a unit, or some words) needs in the letters of the sheet; a longer number is condensed. */
const SMALLEST_WIDTH: Readonly<Partial<Record<ColumnKey, number>>> = { description: 200, goods: 200, quantity: 70, uom: 60, unitPrice: 100, vat: 65, amount: 130, parcel: 60 }
/** The narrowest a column may be on this paper: one the law wants keeps the room its numbers need. */
export const smallestWidth = (paper: Paper, key: string): number => (lockedColumn(paper, key as LookColumnKey) ? (SMALLEST_WIDTH[key as ColumnKey] ?? DESIGN_LIMITS.columnWidth.min) : DESIGN_LIMITS.columnWidth.min)

/** The colour of a look that names none for a company that has none. */
export const DEFAULT_COLOUR = '#134da3'

// ── what a paper must say ────────────────────────────────────────────────────────────────────────────────────────────

/** Why a thing cannot be taken off: the law wants it, or this one paper needs it (what a person typed on it, how to pay an invoice). */
export type LockReason = 'LAW' | 'PAPER'

/** The things a paper cannot lose, by part (documents/compose.ts prints what each says; an empty one takes no room). */
export function requiredThings(paper: Paper): readonly { readonly part: Part; readonly kind: DocumentThing; readonly why: LockReason }[] {
  const layout = DOCUMENT_LAYOUTS[documentTypeOf(paper)]
  return [
    { part: 'top', kind: 'company', why: 'LAW' },
    { part: 'top', kind: 'title', why: 'LAW' },
    { part: 'top', kind: 'party', why: 'LAW' },
    { part: 'top', kind: 'places', why: 'LAW' },
    { part: 'top', kind: 'facts', why: 'LAW' },
    ...(layout.priced ? [{ part: 'after', kind: 'totals', why: 'LAW' } as const] : []),
    // Its terms, its instalments and the account: they stand nowhere else on a paper with a look.
    ...(paper === 'INVOICE' ? [{ part: 'after', kind: 'pay', why: 'PAPER' } as const] : []),
    { part: 'after', kind: 'notes', why: 'PAPER' },
    { part: 'after', kind: 'notices', why: 'LAW' },
    ...(layout.signatures ? [{ part: 'after', kind: 'signatures', why: 'LAW' } as const] : []),
    { part: 'foot', kind: 'legal', why: 'LAW' },
    { part: 'foot', kind: 'page', why: 'PAPER' },
  ]
}

/** `parties` (the customer and the places in one row of boxes) says what `party` and `places` say. */
const says = (kind: ThingKind, wanted: DocumentThing): boolean => kind === wanted || (kind === 'parties' && (wanted === 'party' || wanted === 'places'))

/** Whether a thing of this kind can be taken off the papers it stands on, and why not. */
export function lockOf(kind: ThingKind, papers: readonly Paper[] = PAPERS): LockReason | null {
  for (const paper of papers) for (const wanted of requiredThings(paper)) if (says(kind, wanted.kind)) return wanted.why
  return null
}

export const lockedColumn = (paper: Paper, key: LookColumnKey): boolean => !isOwnColumn(key) && MANDATORY_COLUMNS[documentTypeOf(paper)].includes(key)

const stands = (item: Thing, paper: Paper): boolean => item.only === undefined || item.only.includes(paper)

/** The rows of a part as one paper has them: what does not stand on it left out, a row left empty gone. */
export const rowsOn = (part: readonly Row[], paper: Paper): Row[] =>
  part.map((entry) => ({ ...entry, cells: entry.cells.filter((item) => stands(item.thing, paper)) })).filter((entry) => entry.cells.length > 0)

export const partRows = (design: PaperDesign, part: Part, paper: Paper): readonly Row[] => (part === 'after' ? design.papers[paper].after : design[part])

const things = (part: readonly Row[]): Thing[] => part.flatMap((entry) => entry.cells.map((item) => item.thing))

/** The required things this paper has lost. */
export function missingThings(design: PaperDesign, paper: Paper): { readonly part: Part; readonly kind: DocumentThing }[] {
  const here = PARTS.flatMap((part) => things(rowsOn(partRows(design, part, paper), paper)))
  return requiredThings(paper).filter((wanted) => !here.some((item) => says(item.kind, wanted.kind)))
}

/** What each thing may stand in: the legal line and the page number at the end of every page, the rest anywhere else. */
export function mayStandIn(kind: ThingKind, part: Part): boolean {
  if (kind === 'legal' || kind === 'page') return part === 'foot'
  if (part === 'foot') return kind === 'text' || kind === 'line' || kind === 'logo' || kind === 'picture'
  if (kind === 'totals' || kind === 'signatures' || kind === 'notices' || kind === 'notes') return part === 'after'
  if (kind === 'company' || kind === 'title' || kind === 'party' || kind === 'places' || kind === 'parties' || kind === 'facts' || kind === 'intro') return part === 'top'
  return true
}

// ── checks ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The values words of a look may name on a paper (`{{…}}`): the document's own, and for a bill how the goods were sent. */
export const lookPlaceholders = (paper: Paper): readonly string[] => [...DOCUMENT_PLACEHOLDERS[documentTypeOf(paper)], ...(takesOwnColumns(paper) ? BILL_PLACEHOLDERS : [])]
export const BILL_PLACEHOLDERS = ['order.yours', 'shipping.day', 'shipping.courier', 'shipping.tracking'] as const

/** Every problem of a design that has the right shape (paperDesign); empty: it may be saved and used. */
export function designProblems(design: PaperDesign, at = 'body/design'): Issue[] {
  const problems: Issue[] = []
  const say = (path: string, message: string): void => void problems.push({ path: `${at}/${path}`, message })
  const checkRows = (part: Part, list: readonly Row[], path: string, papers: readonly Paper[]): void => {
    list.forEach((entry, index) => {
      if (entry.band && part !== 'top') say(`${path}/${index}/band`, said('Only what stands above the lines can stand on a band of colour.', 'Solo ciò che sta sopra le righe può stare su una fascia di colore.'))
      const taken = new Set<number>()
      entry.cells.forEach((item, place) => {
        const here = `${path}/${index}/cells/${place}`
        if (item.at + item.span > 12) say(here, said('A row has twelve steps.', 'Una riga ha dodici passi.'))
        if (item.span < smallestSpan(item.thing.kind)) say(`${here}/span`, said(`Too narrow to read: ${item.thing.kind} takes at least ${smallestSpan(item.thing.kind)} of the twelve steps.`, `Troppo stretto da leggere: allargalo almeno a ${smallestSpan(item.thing.kind)} dei dodici passi.`))
        for (let step = item.at; step < item.at + item.span; step += 1) {
          if (taken.has(step)) say(here, said('Two things stand on the same place.', 'Due cose stanno nello stesso posto.'))
          taken.add(step)
        }
        if (!mayStandIn(item.thing.kind, part)) say(`${here}/thing`, said(`This cannot stand here: ${item.thing.kind}.`, 'Questa cosa qui non può stare.'))
        const on = papers.filter((paper) => stands(item.thing, paper))
        if (item.thing.kind === 'text') {
          const text = item.thing
          for (const language of ['it', 'en'] as const) {
            const offered = lookPlaceholders(on[0] ?? papers[0]!).filter((name) => on.every((paper) => lookPlaceholders(paper).includes(name)))
            problems.push(...placeholderProblems(text.words[language], `${at}/${here}/thing/words/${language}`, offered))
          }
        }
      })
    })
  }
  checkRows('top', design.top, 'top', PAPERS)
  checkRows('foot', design.foot, 'foot', PAPERS)
  const ids = [...design.top, ...design.foot].flatMap((entry) => entry.cells.map((item) => item.thing.id))
  for (const paper of PAPERS) {
    const own = design.papers[paper]
    checkRows('after', own.after, `papers/${paper}/after`, [paper])
    const here = PARTS.flatMap((part) => things(rowsOn(partRows(design, part, paper), paper)))
    if (here.length > DESIGN_LIMITS.things) say(`papers/${paper}`, said(`At most ${DESIGN_LIMITS.things} things on one paper.`, `Al massimo ${DESIGN_LIMITS.things} cose su un documento.`))
    if (here.filter((item) => item.kind === 'picture' || item.kind === 'logo').length > DESIGN_LIMITS.pictures) say(`papers/${paper}`, said(`At most ${DESIGN_LIMITS.pictures} pictures on one paper.`, `Al massimo ${DESIGN_LIMITS.pictures} immagini su un documento.`))
    for (const kind of DOCUMENT_THINGS) if (here.filter((item) => item.kind === kind).length > 1) say(`papers/${paper}`, said(`This stands on the paper twice: ${kind}.`, 'Una cosa c’è due volte sul documento.'))
    const all = [...ids, ...own.after.flatMap((entry) => entry.cells.map((item) => item.thing.id))]
    if (new Set(all).size !== all.length) say(`papers/${paper}`, said('Two things have the same id.', 'Due cose hanno lo stesso codice: ricarica la pagina.'))
    for (const lost of missingThings(design, paper)) say(`papers/${paper}/required/${lost.kind}`, said(`The law wants this on the paper: ${lost.kind}. It can be moved, not taken off.`, 'La legge vuole questa cosa sul documento: si può spostare, non togliere.'))
    problems.push(...columnProblems(paper, own.lines, `${at}/papers/${paper}/lines`))
  }
  return problems
}

function columnProblems(paper: Paper, sheet: DesignLines, at: string): Issue[] {
  const problems: Issue[] = []
  const keys = sheet.columns.map((entry) => entry.key)
  if (new Set(keys).size !== keys.length) problems.push({ path: `${at}/columns`, ...inWords('Each column once.', 'Ogni colonna una volta sola.') })
  if (sheet.columns.reduce((sum, entry) => sum + entry.width, 0) !== 1000) problems.push({ path: `${at}/columns`, ...inWords('The widths of the columns together are the width of the sheet (1000).', 'Le larghezze delle colonne insieme fanno la larghezza del foglio (1000).') })
  sheet.columns.forEach((entry, index) => {
    const own = isOwnColumn(entry.key)
    if (own ? !takesOwnColumns(paper) : !(OFFERED_COLUMNS[paper] as readonly string[]).includes(entry.key)) problems.push({ path: `${at}/columns/${index}/key`, ...inWords(`This paper has no such column: ${entry.key}.`, 'Questo documento non ha questa colonna.') })
    if (entry.width < smallestWidth(paper, entry.key)) problems.push({ path: `${at}/columns/${index}/width`, ...inWords(`Too narrow to read: ${entry.key} takes at least ${smallestWidth(paper, entry.key) / 10} % of the sheet.`, `Troppo stretta da leggere: questa colonna prende almeno il ${smallestWidth(paper, entry.key) / 10} % del foglio.`) })
    if (own && !entry.label?.it.trim() && !entry.label?.en.trim()) problems.push({ path: `${at}/columns/${index}/label`, ...inWords('A column of your own has a name.', 'Una colonna tua ha un nome.') })
    if (!own && entry.label && lockedColumn(paper, entry.key as ColumnKey)) problems.push({ path: `${at}/columns/${index}/label`, ...inWords('A column the law wants keeps its name.', 'Una colonna che la legge chiede tiene il suo nome.') })
  })
  for (const key of MANDATORY_COLUMNS[documentTypeOf(paper)]) if (!keys.includes(key)) problems.push({ path: `${at}/columns/required/${key}`, ...inWords(`The law wants this column on the paper: ${key}. It can be moved, not taken off.`, 'La legge vuole questa colonna sul documento: si può spostare, non togliere.') })
  if (sheet.sums.length > 0 && !takesSums(paper)) problems.push({ path: `${at}/sums`, ...inWords('Only a bill has a sum for each order or delivery note.', 'Solo una fattura ha un totale per ogni ordine o DDT.') })
  if (new Set(sheet.sums).size !== sheet.sums.length) problems.push({ path: `${at}/sums`, ...inWords('Each sum once.', 'Ogni totale una volta sola.') })
  return problems
}

/** The files a design shows (its pictures; the logo is the company's own). */
export const pictureFiles = (design: PaperDesign): string[] => [
  ...new Set([...design.top, ...design.foot, ...PAPERS.flatMap((paper) => design.papers[paper].after)].flatMap((entry) => entry.cells.flatMap((item) => (item.thing.kind === 'picture' ? [item.thing.fileId] : [])))),
]

// ── the printer's repair ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Widths as given, made to add up to 1000, none under its floor: the main column takes the rest, or gives what it can; then every
 * column gives its share of what it has over its floor.
 */
export function fittedWidths<T extends { readonly key: string; readonly width: number }>(columns: readonly T[], main: string, floor: (key: string) => number = () => DESIGN_LIMITS.columnWidth.min): T[] {
  if (columns.length === 0) return []
  const next = columns.map((entry) => ({ ...entry, width: Math.max(entry.width, floor(entry.key)) }))
  let over = next.reduce((total, entry) => total + entry.width, 0) - 1000
  const taker = next.find((entry) => entry.key === main) ?? next[0]!
  if (taker.width - over >= Math.max(150, floor(taker.key))) return next.map((entry) => (entry === taker ? { ...entry, width: entry.width - over } : entry))
  const spare = (entry: T): number => entry.width - floor(entry.key)
  const all = next.reduce((total, entry) => total + spare(entry), 0)
  const given = next.map((entry) => ({ ...entry, width: entry.width - Math.min(spare(entry), Math.floor((spare(entry) * over) / Math.max(all, 1))) }))
  over = given.reduce((total, entry) => total + entry.width, 0) - 1000
  // What the rounding left, one by one from whoever still has it.
  return given.map((entry) => {
    const more = Math.max(Math.min(over, spare(entry)), over < 0 ? over : 0)
    over -= more
    return { ...entry, width: entry.width - more }
  })
}

/** Cells in the order they stand, each as wide as it must be, one after the other in twelve steps; null: they do not fit in one row. */
export function widened(cells: readonly Cell[]): Cell[] | null {
  const sorted = [...cells].sort((a, b) => a.at - b.at)
  const spans = sorted.map((cell) => Math.max(cell.span, smallestSpan(cell.thing.kind)))
  if (spans.reduce((sum, span) => sum + span, 0) > 12) return null
  let from = 0
  return sorted.map((cell, index) => {
    const at = Math.min(Math.max(cell.at, from), 12 - spans.slice(index).reduce((sum, span) => sum + span, 0))
    from = at + spans[index]!
    return { ...cell, at, span: spans[index]! }
  })
}

/** Rows whose things can all be read: a narrow one takes its room, in a row of its own when the others leave none. */
const readable = (rows: readonly Row[], part: Part): Row[] =>
  rows.flatMap((entry): Row[] => {
    const { band, ...plain } = entry
    const row: Row = band && part === 'top' ? entry : plain
    if (row.cells.every((cell) => cell.span >= smallestSpan(cell.thing.kind))) return [row]
    const cells = widened(row.cells)
    if (cells) return [{ ...row, cells }]
    return row.cells.map((cell, index) => ({ ...row, id: index === 0 ? row.id : `${row.id}w${index}`, cells: widened([cell])! }))
  })

/**
 * The design of one paper as the printer takes it: with every thing and column the paper must have. A lost one (a version older
 * than a rule) comes back at its usual place; columns the paper no longer has are left out.
 */
export function withRequired(design: PaperDesign, paper: Paper): { readonly top: Row[]; readonly lines: DesignLines; readonly after: Row[]; readonly foot: Row[] } {
  const parts = { top: readable(rowsOn(design.top, paper), 'top'), after: readable(rowsOn(design.papers[paper].after, paper), 'after'), foot: readable(rowsOn(design.foot, paper), 'foot') }
  for (const lost of missingThings(design, paper)) {
    const item = { id: `back${lost.kind}`.slice(0, 12), kind: lost.kind, ...(lost.kind === 'facts' ? { perRow: 4 } : {}) } as Thing
    const back: Row = { id: `row${lost.kind}`.slice(0, 12), cells: [{ at: 0, span: 12, thing: item }] }
    if (lost.kind === 'company' || lost.kind === 'title') parts.top.unshift(back)
    // How to pay goes over the totals, never under the box at the end of the page.
    else if (lost.kind === 'pay') parts.after.unshift(back)
    else parts[lost.part].push(back)
  }
  const offered = OFFERED_COLUMNS[paper] as readonly string[]
  const sheet = design.papers[paper].lines
  const kept = sheet.columns.filter((entry) => (isOwnColumn(entry.key) ? takesOwnColumns(paper) : offered.includes(entry.key)))
  const lost = DOCUMENT_LAYOUTS[documentTypeOf(paper)].columns.filter((entry) => MANDATORY_COLUMNS[documentTypeOf(paper)].includes(entry.key) && !kept.some((have) => have.key === entry.key)).map((entry) => ({ key: entry.key as string, width: entry.width }))
  return { ...parts, lines: { ...sheet, columns: fittedWidths<DesignColumn>([...kept, ...lost], mainColumnOf(paper), (key) => smallestWidth(paper, key)), sums: takesSums(paper) ? sheet.sums : [] } }
}

// ── the ready looks ──────────────────────────────────────────────────────────────────────────────────────────────────

const at = (start: number, span: number, item: Thing): Cell => ({ at: start, span, thing: item })
const one = (name: string, ...cells: Cell[]): Row => ({ id: name, cells })
const sheetOf = (columns: readonly (readonly [ColumnKey, number])[]): DesignLines => ({ columns: columns.map(([key, width]) => ({ key, width })), stripes: false, count: false, sums: [] })

const READY_SHEETS: Readonly<Record<Paper, DesignLines>> = {
  INVOICE: sheetOf([['description', 390], ['size', 90], ['quantity', 110], ['unitPrice', 140], ['vat', 90], ['amount', 180]]),
  CREDIT_NOTE: sheetOf([['description', 390], ['size', 90], ['quantity', 110], ['unitPrice', 140], ['vat', 90], ['amount', 180]]),
  PROFORMA: sheetOf([['description', 440], ['quantity', 120], ['unitPrice', 150], ['vat', 100], ['amount', 190]]),
  QUOTE: sheetOf([['description', 510], ['quantity', 120], ['unitPrice', 170], ['amount', 200]]),
  ORDER_CONFIRMATION: sheetOf([['description', 510], ['quantity', 120], ['unitPrice', 170], ['amount', 200]]),
  DDT: sheetOf([['code', 150], ['goods', 610], ['quantity', 140], ['uom', 100]]),
  PACKING_LIST: sheetOf([['parcel', 100], ['code', 150], ['goods', 530], ['quantity', 120], ['uom', 100]]),
  COMMERCIAL_INVOICE: sheetOf([['code', 110], ['description', 450], ['quantity', 110], ['unitPrice', 140], ['amount', 190]]),
  PURCHASE_ORDER: sheetOf([['code', 110], ['description', 350], ['quantity', 100], ['unitPrice', 120], ['delivery', 140], ['amount', 180]]),
}

const facts: Thing = { id: 'facts', kind: 'facts', perRow: 4 }
const TOPS: Readonly<Record<ReadyLook, Row[]>> = {
  CLEAR: [
    one('head', at(0, 6, { id: 'logo', kind: 'logo', height: 14 }), at(6, 6, { id: 'title', kind: 'title', align: 'RIGHT' })),
    one('from', at(0, 6, { id: 'company', kind: 'company' })),
    one('to', at(0, 6, { id: 'party', kind: 'party' }), at(6, 6, { id: 'places', kind: 'places' })),
    one('facts', at(0, 12, facts)),
  ],
  BAND: [
    { ...one('head', at(0, 6, { id: 'logo', kind: 'logo', height: 14 }), at(6, 6, { id: 'title', kind: 'title', align: 'RIGHT' })), band: true },
    one('from', at(0, 6, { id: 'company', kind: 'company' }), at(6, 6, { id: 'party', kind: 'party' })),
    one('to', at(6, 6, { id: 'places', kind: 'places' })),
    one('facts', at(0, 12, facts)),
  ],
  LETTER: [
    one('head', at(0, 12, { id: 'logo', kind: 'logo', height: 14, align: 'CENTRE' })),
    one('from', at(0, 12, { id: 'company', kind: 'company', align: 'CENTRE' })),
    one('rule', at(0, 12, { id: 'rule', kind: 'line', thick: false, mine: false })),
    one('to', at(0, 6, { id: 'party', kind: 'party' }), at(6, 6, { id: 'title', kind: 'title', align: 'RIGHT' })),
    one('ship', at(0, 6, { id: 'places', kind: 'places' })),
    one('facts', at(0, 12, facts)),
  ],
}

function afterOf(paper: Paper): Row[] {
  const layout = DOCUMENT_LAYOUTS[documentTypeOf(paper)]
  return [
    ...(layout.priced ? [one('sum', at(0, 6, { id: 'pay', kind: 'pay' }), at(6, 6, { id: 'totals', kind: 'totals' }))] : []),
    one('note', at(0, 12, { id: 'notes', kind: 'notes' })),
    one('fill', at(0, 12, { id: 'fill', kind: 'space', height: 'FILL' })),
    ...(layout.signatures ? [one('sign', at(0, 12, { id: 'signatures', kind: 'signatures' }))] : []),
    one('law', at(0, 12, { id: 'notices', kind: 'notices' })),
  ]
}

const FOOT: Row[] = [one('foot', at(0, 10, { id: 'legal', kind: 'legal' }), at(10, 2, { id: 'page', kind: 'page', align: 'RIGHT' }))]

/** A ready look, with the company's own colour. */
export const readyDesign = (style: ReadyLook): PaperDesign => ({
  v: 1,
  style,
  letters: style === 'LETTER' ? 'BOOK' : 'INTER',
  colour: null,
  edge: 'NORMAL',
  top: TOPS[style],
  foot: FOOT,
  papers: Object.fromEntries(PAPERS.map((paper) => [paper, { lines: READY_SHEETS[paper], after: afterOf(paper) }])) as PaperDesign['papers'],
})

/** JSON with its keys in order: the database keeps a stored design's keys in an order of its own. */
const ordered = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(ordered) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, entry]) => [key, ordered(entry)])) : value

/** Whether two designs are the same, whatever the order of their keys. */
export const sameDesign = (a: unknown, b: unknown): boolean => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b))

/**
 * A sheet with the columns a person fills in (Rider, Team) of another one: beside what the line is, as wide as they were or as the
 * words of the line can give.
 */
function withOwnColumns(paper: Paper, sheet: DesignLines, brought: readonly DesignColumn[]): DesignLines {
  const main = mainColumnOf(paper)
  const own = brought.slice(0, Math.max(0, DESIGN_LIMITS.columns - sheet.columns.length))
  if (own.length === 0) return sheet
  const room = (sheet.columns.find((entry) => entry.key === main)?.width ?? 0) - Math.max(150, smallestWidth(paper, main))
  const asked = own.reduce((total, entry) => total + entry.width, 0)
  const fitting = asked <= room ? own : own.map((entry) => ({ ...entry, width: Math.max(smallestWidth(paper, entry.key), Math.floor((entry.width * room) / asked)) }))
  const place = Math.max(...sheet.columns.map((entry, index) => (entry.key === 'size' || entry.key === main ? index : -1))) + 1
  return { ...sheet, columns: fittedWidths([...sheet.columns.slice(0, place), ...fitting, ...sheet.columns.slice(place)], main, (key) => smallestWidth(paper, key)) }
}
const ownColumnsOf = (design: PaperDesign, paper: Paper): DesignColumn[] => design.papers[paper].lines.columns.filter((entry) => isOwnColumn(entry.key))

/** The ready look a design still is: its places, sheets and letters untouched (the colour, words brought along and columns of one's own aside); else null. */
export function readyOf(design: PaperDesign): ReadyLook | null {
  const style = READY_LOOKS.find((ready) => ready === design.style)
  if (!style) return null
  const brought = (row: Row): boolean => /^[hft]w\d+x\d+$/.test(row.id)
  const bare = { ...design, colour: null, top: design.top.filter((row) => !brought(row)), foot: design.foot.filter((row) => !brought(row)), papers: Object.fromEntries(PAPERS.map((paper) => [paper, { ...design.papers[paper], after: design.papers[paper].after.filter((row) => !brought(row)) }])) }
  const ready = readyDesign(style)
  const expected = { ...ready, papers: Object.fromEntries(PAPERS.map((paper) => [paper, { ...ready.papers[paper], lines: withOwnColumns(paper, ready.papers[paper].lines, ownColumnsOf(design, paper)) }])) }
  return sameDesign(bare, expected) ? style : null
}

/** The paper as it was before there were looks, as a design: what prints while no look is in use. */
export const BEFORE_DESIGN: PaperDesign = Object.freeze({
  v: 1,
  style: 'BEFORE',
  letters: 'INTER',
  colour: null,
  edge: 'NORMAL',
  top: [
    one('head', at(0, 7, { id: 'company', kind: 'company', logo: true }), at(7, 5, { id: 'title', kind: 'title', align: 'RIGHT' })),
    one('to', at(0, 12, { id: 'parties', kind: 'parties' })),
    one('facts', at(0, 12, { id: 'facts', kind: 'facts', perRow: 3 })),
    one('intro', at(0, 12, { id: 'intro', kind: 'intro' })),
  ],
  foot: FOOT,
  papers: Object.fromEntries(
    PAPERS.map((paper) => {
      const layout = DOCUMENT_LAYOUTS[documentTypeOf(paper)]
      return [
        paper,
        {
          lines: sheetOf(layout.columns.map((entry) => [entry.key, entry.width] as const)),
          after: [
            ...(layout.priced ? [one('sum', at(0, 6, { id: 'pay', kind: 'pay' }), at(6, 6, { id: 'totals', kind: 'totals' }))] : []),
            one('terms', at(0, 12, { id: 'terms', kind: 'terms' })),
            one('note', at(0, 12, { id: 'notes', kind: 'notes' })),
            one('law', at(0, 12, { id: 'notices', kind: 'notices' })),
            ...(layout.signatures ? [one('sign', at(0, 12, { id: 'signatures', kind: 'signatures' }))] : []),
          ],
        },
      ]
    }),
  ) as PaperDesign['papers'],
})

/** Words in pieces a text can hold, cut between lines (a line longer than that between its letters). */
function textsOf(words: string): string[] {
  const max = DESIGN_LIMITS.words
  const texts: string[] = []
  let text = ''
  for (const line of words.trim().split('\n').flatMap((entry) => (entry.length <= max ? [entry] : (entry.match(new RegExp(`.{1,${max}}`, 'gu')) ?? [])))) {
    if (text !== '' && text.length + 1 + line.length > max) {
      texts.push(text)
      text = line
    } else text = text === '' ? line : `${text}\n${line}`
  }
  return text.trim() === '' ? texts : [...texts, text]
}

/** Where words brought along go: over the room that fills the page, else at the end. */
function underLines(after: readonly Row[], more: readonly Row[]): Row[] {
  const fill = after.findIndex((entry) => entry.cells.some((item) => item.thing.kind === 'space' && item.thing.height === 'FILL'))
  return fill < 0 ? [...after, ...more] : [...after.slice(0, fill), ...more, ...after.slice(fill)]
}

/**
 * A design with the words a company wrote before there were looks (its document templates in use: above the lines, the terms, the
 * foot), each on its own paper and in its own language, so nothing a customer was told is lost when a look comes into use. `papers`:
 * only those no look has dressed yet; a company's later papers bring the words of the look they have (withWordsOf).
 */
export function withTemplateWords(design: PaperDesign, templates: readonly LayoutTemplate[], only: readonly Paper[] = PAPERS): PaperDesign {
  /** Long terms go into as many texts as they need, cut between lines. */
  const wordsOf = (paper: Paper, key: 'header' | 'terms' | 'footer'): { it: string; en: string }[] => {
    const said = (language: 'it' | 'en'): string[] => textsOf(templates.find((entry) => entry.type === documentTypeOf(paper) && entry.language === language)?.[key] ?? '')
    const [it, en] = [said('it'), said('en')]
    return Array.from({ length: Math.max(it.length, en.length) }, (_, index) => ({ it: it[index] ?? '', en: en[index] ?? '' }))
  }
  const text = (name: string, value: { it: string; en: string }, on?: Paper[], size = 9): Row =>
    one(name, at(0, 12, { id: `${name}t`, kind: 'text', words: value, size, bold: false, italic: false, ink: 'TEXT', ...(on ? { only: on } : {}) }))
  const top: Row[] = []
  const foot: Row[] = []
  const papers = { ...design.papers }
  PAPERS.forEach((paper, index) => {
    if (!only.includes(paper)) return
    wordsOf(paper, 'header').forEach((words, part) => top.push(text(`hw${index}x${part}`, words, [paper])))
    wordsOf(paper, 'footer').forEach((words, part) => foot.push(text(`fw${index}x${part}`, words, [paper], 7)))
    const terms = wordsOf(paper, 'terms')
    if (terms.length > 0) papers[paper] = { ...papers[paper], after: underLines(papers[paper].after, terms.map((words, part) => text(`tw${index}x${part}`, words))) }
  })
  return top.length + foot.length === 0 && PAPERS.every((paper) => papers[paper] === design.papers[paper]) ? design : { ...design, top: [...design.top, ...top], foot: [...foot, ...design.foot], papers }
}

/**
 * A design with what people wrote into the look that dresses each paper now (`worn`: its design): their texts, at the same height and
 * on the same steps, and the columns they fill in. Another ready look changes how a paper looks, never what a customer is told. A
 * text several papers share stays one.
 */
export function withWordsOf(design: PaperDesign, worn: Readonly<Partial<Record<Paper, PaperDesign>>>): PaperDesign {
  const shared = (part: 'top' | 'foot', letter: 'h' | 'f'): Row[] => {
    const found = new Map<string, { cell: Cell; papers: Paper[] }>()
    for (const paper of PAPERS) {
      for (const cell of textCells(worn[paper] ? rowsOn(worn[paper][part], paper) : [])) {
        const { id: _id, only: _only, ...thing } = cell.thing
        const key = JSON.stringify(ordered({ ...cell, thing }))
        found.set(key, { cell, papers: [...(found.get(key)?.papers ?? []), paper] })
      }
    }
    return [...found.values()].map(({ cell, papers }, index) => {
      const { only: _only, ...thing } = cell.thing
      const name = `${letter}w${PAPERS.indexOf(papers[0]!)}x${index}`
      return one(name, { ...cell, thing: { ...thing, id: `${name}t`, ...(papers.length < PAPERS.length ? { only: papers } : {}) } })
    })
  }
  const papers = Object.fromEntries(
    PAPERS.map((paper, index) => {
      const said = textCells(worn[paper]?.papers[paper].after ?? []).map((cell, part) => one(`tw${index}x${part}`, { ...cell, thing: { ...cell.thing, id: `tw${index}x${part}t` } }))
      const own = worn[paper] ? ownColumnsOf(worn[paper], paper) : []
      if (said.length + own.length === 0) return [paper, design.papers[paper]]
      return [paper, { lines: withOwnColumns(paper, design.papers[paper].lines, own), after: underLines(design.papers[paper].after, said) }]
    }),
  ) as PaperDesign['papers']
  return { ...design, top: [...design.top, ...shared('top', 'h')], foot: [...shared('foot', 'f'), ...design.foot], papers }
}

type TextCell = Cell & { readonly thing: ThingOf<'text'> }
const textCells = (part: readonly Row[]): TextCell[] => part.flatMap((entry) => entry.cells.filter((item): item is TextCell => item.thing.kind === 'text'))

/** The words at the foot put under the lines of the papers they stand on: a foot holds a third of a page at most. */
export function footUnderLines(design: PaperDesign): PaperDesign {
  const papers = Object.fromEntries(
    PAPERS.map((paper) => {
      const said = rowsOn(design.foot, paper).flatMap((entry) => textCells([entry]).map((cell, index): Row => {
        const { only: _only, ...thing } = cell.thing
        return { id: index === 0 ? entry.id : `${entry.id}w${index}`, cells: [{ ...cell, thing }] }
      }))
      return [paper, said.length > 0 ? { ...design.papers[paper], after: underLines(design.papers[paper].after, said) } : design.papers[paper]]
    }),
  ) as PaperDesign['papers']
  const foot = design.foot.map((entry) => ({ ...entry, cells: entry.cells.filter((item) => item.thing.kind !== 'text') })).filter((entry) => entry.cells.length > 0)
  return { ...design, foot, papers }
}

/** A design whose sheets leave out what every template in use of a paper left out (never a column the law wants). */
export function withHiddenColumns(design: PaperDesign, templates: readonly LayoutTemplate[]): PaperDesign {
  const papers = Object.fromEntries(
    PAPERS.map((paper) => {
      const own = templates.filter((entry) => entry.type === documentTypeOf(paper))
      const { columns } = design.papers[paper].lines
      const shown = own.length === 0 ? columns : columns.filter((entry) => lockedColumn(paper, entry.key as LookColumnKey) || own.some((template) => template.fieldsShown.includes(entry.key)))
      return [paper, shown.length === columns.length ? design.papers[paper] : { ...design.papers[paper], lines: { ...design.papers[paper].lines, columns: fittedWidths(shown, mainColumnOf(paper), (key) => smallestWidth(paper, key)) } }]
    }),
  ) as PaperDesign['papers']
  return { ...design, papers }
}
