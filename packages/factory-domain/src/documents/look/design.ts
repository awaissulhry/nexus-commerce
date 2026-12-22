import { z } from 'zod'
import type { Issue } from '../../core/errors'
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
 * What the law wants on a paper is required (`requiredThings`, `MANDATORY_COLUMNS`): it can be moved, not left out. A design is
 * checked when it is saved and when it is used (`designProblems`); the printer puts a lost one back at its usual place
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
const row = z.strictObject({ id, /** On a full-width band of the look's colour. */ band: z.boolean().optional(), cells: z.array(cell).min(1).max(DESIGN_LIMITS.beside) })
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

/** The colour of a look that names none for a company that has none. */
export const DEFAULT_COLOUR = '#134da3'

// ── what a paper must say ────────────────────────────────────────────────────────────────────────────────────────────

/** Why a thing cannot be taken off: the law wants it, or it carries what a person typed on this one paper. */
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
      const taken = new Set<number>()
      entry.cells.forEach((item, place) => {
        const here = `${path}/${index}/cells/${place}`
        if (item.at + item.span > 12) say(here, 'A row has twelve steps.')
        for (let step = item.at; step < item.at + item.span; step += 1) {
          if (taken.has(step)) say(here, 'Two things stand on the same place.')
          taken.add(step)
        }
        if (!mayStandIn(item.thing.kind, part)) say(`${here}/thing`, `This cannot stand here: ${item.thing.kind}.`)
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
    if (here.length > DESIGN_LIMITS.things) say(`papers/${paper}`, `At most ${DESIGN_LIMITS.things} things on one paper.`)
    if (here.filter((item) => item.kind === 'picture' || item.kind === 'logo').length > DESIGN_LIMITS.pictures) say(`papers/${paper}`, `At most ${DESIGN_LIMITS.pictures} pictures on one paper.`)
    for (const kind of DOCUMENT_THINGS) if (here.filter((item) => item.kind === kind).length > 1) say(`papers/${paper}`, `This stands on the paper twice: ${kind}.`)
    const all = [...ids, ...own.after.flatMap((entry) => entry.cells.map((item) => item.thing.id))]
    if (new Set(all).size !== all.length) say(`papers/${paper}`, 'Two things have the same id.')
    for (const lost of missingThings(design, paper)) say(`papers/${paper}/required/${lost.kind}`, `The law wants this on the paper: ${lost.kind}. It can be moved, not taken off.`)
    problems.push(...columnProblems(paper, own.lines, `${at}/papers/${paper}/lines`))
  }
  return problems
}

function columnProblems(paper: Paper, sheet: DesignLines, at: string): Issue[] {
  const problems: Issue[] = []
  const keys = sheet.columns.map((entry) => entry.key)
  if (new Set(keys).size !== keys.length) problems.push({ path: `${at}/columns`, message: 'Each column once.' })
  if (sheet.columns.reduce((sum, entry) => sum + entry.width, 0) !== 1000) problems.push({ path: `${at}/columns`, message: 'The widths of the columns together are the width of the sheet (1000).' })
  sheet.columns.forEach((entry, index) => {
    const own = isOwnColumn(entry.key)
    if (own ? !takesOwnColumns(paper) : !(OFFERED_COLUMNS[paper] as readonly string[]).includes(entry.key)) problems.push({ path: `${at}/columns/${index}/key`, message: `This paper has no such column: ${entry.key}.` })
    if (own && !entry.label?.it.trim() && !entry.label?.en.trim()) problems.push({ path: `${at}/columns/${index}/label`, message: 'A column of your own has a name.' })
    if (!own && entry.label && lockedColumn(paper, entry.key as ColumnKey)) problems.push({ path: `${at}/columns/${index}/label`, message: 'A column the law wants keeps its name.' })
  })
  for (const key of MANDATORY_COLUMNS[documentTypeOf(paper)]) if (!keys.includes(key)) problems.push({ path: `${at}/columns/required/${key}`, message: `The law wants this column on the paper: ${key}. It can be moved, not taken off.` })
  if (sheet.sums.length > 0 && !takesSums(paper)) problems.push({ path: `${at}/sums`, message: 'Only a bill has a sum for each order or delivery note.' })
  if (new Set(sheet.sums).size !== sheet.sums.length) problems.push({ path: `${at}/sums`, message: 'Each sum once.' })
  return problems
}

/** The files a design shows (its pictures; the logo is the company's own). */
export const pictureFiles = (design: PaperDesign): string[] => [
  ...new Set([...design.top, ...design.foot, ...PAPERS.flatMap((paper) => design.papers[paper].after)].flatMap((entry) => entry.cells.flatMap((item) => (item.thing.kind === 'picture' ? [item.thing.fileId] : [])))),
]

// ── the printer's repair ─────────────────────────────────────────────────────────────────────────────────────────────

/** Widths as given, made to add up to 1000 (the main column takes the rest). */
export function fittedWidths<T extends { readonly key: string; readonly width: number }>(columns: readonly T[], main: string): T[] {
  const sum = columns.reduce((total, entry) => total + entry.width, 0)
  if (sum === 1000 || columns.length === 0) return [...columns]
  const taker = columns.some((entry) => entry.key === main) ? main : columns[0]!.key
  const own = columns.find((entry) => entry.key === taker)!.width
  if (own + 1000 - sum >= 150) return columns.map((entry) => (entry.key === taker ? { ...entry, width: entry.width + 1000 - sum } : entry))
  // Not enough room in the main column: every column gives its share.
  const scaled = columns.map((entry) => ({ ...entry, width: Math.max(DESIGN_LIMITS.columnWidth.min, Math.round((entry.width * 1000) / sum)) }))
  const off = 1000 - scaled.reduce((total, entry) => total + entry.width, 0)
  return scaled.map((entry) => (entry.key === taker ? { ...entry, width: entry.width + off } : entry))
}

/**
 * The design of one paper as the printer takes it: with every thing and column the paper must have. A lost one (a version older
 * than a rule) comes back at its usual place; columns the paper no longer has are left out.
 */
export function withRequired(design: PaperDesign, paper: Paper): { readonly top: Row[]; readonly lines: DesignLines; readonly after: Row[]; readonly foot: Row[] } {
  const parts = { top: rowsOn(design.top, paper), after: rowsOn(design.papers[paper].after, paper), foot: rowsOn(design.foot, paper) }
  for (const lost of missingThings(design, paper)) {
    const item = { id: `back${lost.kind}`.slice(0, 12), kind: lost.kind, ...(lost.kind === 'facts' ? { perRow: 4 } : {}) } as Thing
    const back: Row = { id: `row${lost.kind}`.slice(0, 12), cells: [{ at: 0, span: 12, thing: item }] }
    if (lost.kind === 'company' || lost.kind === 'title') parts.top.unshift(back)
    else parts[lost.part].push(back)
  }
  const offered = OFFERED_COLUMNS[paper] as readonly string[]
  const sheet = design.papers[paper].lines
  const kept = sheet.columns.filter((entry) => (isOwnColumn(entry.key) ? takesOwnColumns(paper) : offered.includes(entry.key)))
  const lost = DOCUMENT_LAYOUTS[documentTypeOf(paper)].columns.filter((entry) => MANDATORY_COLUMNS[documentTypeOf(paper)].includes(entry.key) && !kept.some((have) => have.key === entry.key)).map((entry) => ({ key: entry.key as string, width: entry.width }))
  return { ...parts, lines: { ...sheet, columns: fittedWidths<DesignColumn>([...kept, ...lost], mainColumnOf(paper)), sums: takesSums(paper) ? sheet.sums : [] } }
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
  PURCHASE_ORDER: sheetOf([['code', 110], ['description', 380], ['quantity', 100], ['unitPrice', 120], ['delivery', 110], ['amount', 180]]),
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

/** The ready look a design still is: its places, sheets and letters untouched (the colour, and words a company wrote before, aside); else null. */
export function readyOf(design: PaperDesign): ReadyLook | null {
  const style = READY_LOOKS.find((ready) => ready === design.style)
  if (!style) return null
  const brought = (row: Row): boolean => /^[hft]w\d+x\d+$/.test(row.id)
  const bare = { ...design, colour: null, top: design.top.filter((row) => !brought(row)), foot: design.foot.filter((row) => !brought(row)), papers: Object.fromEntries(PAPERS.map((paper) => [paper, { ...design.papers[paper], after: design.papers[paper].after.filter((row) => !brought(row)) }])) }
  return sameDesign(bare, readyDesign(style)) ? style : null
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

/**
 * A design with the words a company wrote before there were looks (its document templates in use: above the lines, the terms, the
 * foot), each on its own paper and in its own language, so nothing a customer was told is lost when a look comes into use.
 */
export function withTemplateWords(design: PaperDesign, templates: readonly LayoutTemplate[]): PaperDesign {
  /** Long terms go into as many texts as they need, cut between lines. */
  const wordsOf = (paper: Paper, key: 'header' | 'terms' | 'footer'): { it: string; en: string }[] => {
    const said = (language: 'it' | 'en'): string[] => textsOf(templates.find((entry) => entry.type === documentTypeOf(paper) && entry.language === language)?.[key] ?? '')
    const [it, en] = [said('it'), said('en')]
    return Array.from({ length: Math.max(it.length, en.length) }, (_, index) => ({ it: it[index] ?? '', en: en[index] ?? '' }))
  }
  const text = (name: string, value: { it: string; en: string }, only?: Paper[], size = 9): Row =>
    one(name, at(0, 12, { id: `${name}t`, kind: 'text', words: value, size, bold: false, italic: false, ink: 'TEXT', ...(only ? { only } : {}) }))
  const top: Row[] = []
  const foot: Row[] = []
  const papers = { ...design.papers }
  PAPERS.forEach((paper, index) => {
    wordsOf(paper, 'header').forEach((words, part) => top.push(text(`hw${index}x${part}`, words, [paper])))
    wordsOf(paper, 'footer').forEach((words, part) => foot.push(text(`fw${index}x${part}`, words, [paper], 7)))
    const terms = wordsOf(paper, 'terms')
    if (terms.length > 0) {
      const after = [...papers[paper].after]
      const fill = after.findIndex((entry) => entry.cells.some((item) => item.thing.kind === 'space' && item.thing.height === 'FILL'))
      after.splice(fill < 0 ? after.length : fill, 0, ...terms.map((words, part) => text(`tw${index}x${part}`, words)))
      papers[paper] = { ...papers[paper], after }
    }
  })
  return top.length + foot.length === 0 && PAPERS.every((paper) => papers[paper] === design.papers[paper]) ? design : { ...design, top: [...design.top, ...top], foot: [...foot, ...design.foot], papers }
}
