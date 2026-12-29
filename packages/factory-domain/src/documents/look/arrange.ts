import type { ComposedBlock, ComposedDocument } from '../compose'
import { fillPlaceholders, placeholdersIn } from '../../templates/placeholders'
import { BEFORE_DESIGN, DEFAULT_COLOUR, EDGE_MM, lockOf, withRequired, type Align, type Cell, type DesignLines, type Letters, type Row, type Style, type Thing } from './design'
import type { LookColumnKey, Paper } from './papers'
import { inkOn, PAGE, POINTS_PER_MM, readableOnWhite, THEMES, type Frame, type PaperTheme, type Type } from './theme'

/**
 * arrangePaper: a composed document (documents/compose.ts: every word and number decided) and its look (design.ts) → what stands
 * where, with its size and its colour: rows of cells above the sheet, the sheet, rows under it, the foot. Both painters read this
 * one arrangement: the PDF (apps/factory-api platform/documents/pdf.ts) and the paper on the screen (apps/factory-web
 * areas/admin/documents/looks), so what a person sees is what is printed. A document that carries no look prints as papers did
 * before there were looks (BEFORE_DESIGN). A thing with nothing to say on this paper takes no room. Pure: every text in it comes
 * from the composition, or from the look's own words with the document's values filled in.
 */

export interface TextLine {
  readonly text: string
  /** Printed after the text, bold ("Number" INV-0046). */
  readonly value?: string
  readonly size: number
  readonly bold: boolean
  readonly italic: boolean
  readonly ink: string
  /** Room above it, points. */
  readonly before: number
  /** One line whatever its length: condensed to its box, never wrapped. */
  readonly oneLine?: boolean
}

/** A picture's place: the company's logo (LOGO, or the one for dark grounds) or a stored file. */
export interface PictureBox {
  readonly source: 'LOGO' | 'LOGO_DARK' | { readonly fileId: string }
  /** Points; the width follows the picture's proportions, at most `maxWidth` or its cell. */
  readonly height: number
  readonly maxWidth: number | null
  /** On a white plate (a logo without a version for dark grounds, on a band). */
  readonly plate: boolean
}

/** A row of the totals: the label may take several lines, the amount stands on one, always whole. */
export interface TotalRow {
  readonly label: string
  readonly value: string
  readonly strong: boolean
  /** Points: smaller than the look asks only when the amount would not fit its line. `bold`: the label (with a look an amount always is). */
  readonly size: number
  readonly bold: boolean
  readonly ink: string
  /** Its height while the label needs one line. */
  readonly height: number
}

export type Content =
  | { readonly type: 'words'; readonly picture: PictureBox | null; readonly lines: readonly TextLine[]; readonly frame: Frame; readonly frameInk: string; /** May break over two pages, line by line. */ readonly splits: boolean }
  | { readonly type: 'boxes'; readonly blocks: readonly (readonly TextLine[])[] }
  | { readonly type: 'facts'; readonly rows: readonly (readonly { readonly label: TextLine; readonly value: TextLine }[])[]; /** Cells of one width whatever a row holds; null: each row fills the width. */ readonly fixed: number | null }
  | { readonly type: 'totals'; readonly width: number; readonly rows: readonly TotalRow[]; readonly reasons: readonly TextLine[]; readonly ruleInk: string }
  | { readonly type: 'notices'; readonly notices: readonly TextLine[] }
  | { readonly type: 'signatures'; readonly captions: readonly TextLine[] }
  | { readonly type: 'picture'; readonly picture: PictureBox }
  | { readonly type: 'rule'; readonly width: number; readonly ink: string }
  | { readonly type: 'space'; readonly height: number | 'FILL' }
  | { readonly type: 'page'; readonly template: string; readonly line: TextLine }

export interface ArrangedCell {
  /** The thing's id and kind in the design (the designer's clicks). */
  readonly id: string
  readonly kind: Thing['kind']
  readonly locked: boolean
  readonly at: number
  readonly span: number
  readonly align: Align
  /** null: nothing to say on this paper. */
  readonly content: Content | null
}

export interface ArrangedRow {
  readonly id: string
  readonly band: boolean
  readonly cells: readonly ArrangedCell[]
  readonly gapAfter: number
}

export interface ArrangedColumn {
  readonly key: LookColumnKey
  readonly label: string
  /** Per mille. */
  readonly width: number
  readonly align: 'left' | 'center' | 'right'
}

export interface ArrangedPaper {
  readonly paper: Paper
  readonly style: Style
  readonly letters: Letters
  readonly theme: PaperTheme
  /** The look's colour as given; as letters on white; the letters on it. */
  readonly colour: string
  readonly inkMine: string
  readonly inkOnMine: string
  /** The edge, in points (a paper no look dresses keeps its own page: pdf.ts BEFORE_PAGE). */
  readonly edge: number
  readonly top: readonly ArrangedRow[]
  readonly banner: string | null
  readonly sheet: {
    readonly columns: readonly ArrangedColumn[]
    readonly rows: readonly { readonly cells: readonly string[]; readonly detail: string | null }[]
    readonly main: number
    readonly stripes: boolean
    readonly sums: readonly { readonly after: number; readonly label: string; readonly value: string }[]
    readonly count: { readonly label: string; readonly value: string } | null
  }
  readonly after: readonly ArrangedRow[]
  readonly foot: readonly ArrangedRow[]
  /** The reminder on top of every further page. */
  readonly continued: string
  /** The company has no logo: its name stands in its place, big. */
  readonly nameAsLogo: boolean
}

interface Context {
  readonly document: ComposedDocument
  readonly paper: Paper
  /** The page inside its edges, in points. */
  readonly width: number
  readonly theme: PaperTheme
  readonly before: boolean
  readonly inkMine: string
  readonly inkOnMine: string
  readonly hasLogo: boolean
  readonly hasDarkLogo: boolean
  readonly nameAsLogo: boolean
}

const filled = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== ''

/** Today's gaps under the rows of a paper without a look, by what stands in them. */
const BEFORE_GAPS: Readonly<Partial<Record<Thing['kind'], number>>> = { company: 10, title: 10, parties: 8, facts: 10, intro: 8, pay: 6, totals: 6, terms: 8, notes: 8, notices: 8, signatures: 0 }
const LOGO_ABOVE = { width: 150, height: 42 } as const

export function arrangePaper(document: ComposedDocument): ArrangedPaper {
  const look = document.look ?? null
  const design = look?.design ?? BEFORE_DESIGN
  const paper = document.paper ?? 'INVOICE'
  const theme = THEMES[design.style]
  const colour = design.colour ?? look?.colour ?? DEFAULT_COLOUR
  // A document that is none of the nine papers (a statement, a certificate) is a BEFORE paper whose sheet is its own.
  const parts = document.paper ? withRequired(design, paper) : { top: BEFORE_DESIGN.top, after: withoutLook, foot: BEFORE_DESIGN.foot, lines: { columns: [], stripes: false, count: false, sums: [] } as DesignLines }
  const hasLogo = !!document.issuer.logo
  const logoStands = parts.top.some((row) => row.cells.some((cell) => cell.thing.kind === 'logo'))
  const context: Context = {
    document,
    paper,
    width: PAGE.width - 2 * EDGE_MM[design.edge] * POINTS_PER_MM,
    theme,
    before: design.style === 'BEFORE',
    inkMine: readableOnWhite(colour, theme.text),
    inkOnMine: inkOn(colour, theme.text),
    hasLogo,
    hasDarkLogo: !!look?.logoDark,
    nameAsLogo: logoStands && !hasLogo,
  }
  const columns = document.table.columns
  const main = columns.findIndex((column) => column.key === 'description' || column.key === 'goods')
  return {
    paper,
    style: design.style,
    letters: design.letters,
    theme,
    colour,
    inkMine: context.inkMine,
    inkOnMine: context.inkOnMine,
    edge: EDGE_MM[design.edge] * POINTS_PER_MM,
    top: arrangeRows(parts.top, context),
    banner: document.banner,
    sheet: {
      columns: columns.map((column) => ({ key: column.key, label: column.label, width: column.width, align: column.align })),
      rows: document.table.rows.map((cells, index) => ({ cells, detail: document.table.details?.[index] ?? null })),
      main,
      stripes: parts.lines.stripes,
      sums: document.table.sums ?? [],
      count: document.table.count ?? null,
    },
    after: arrangeRows(parts.after, context),
    foot: arrangeRows(parts.foot, context),
    continued: `${document.issuer.name} · ${document.title} ${document.identity[0]?.value ?? ''} (${document.footer.continued})`,
    nameAsLogo: context.nameAsLogo,
  }
}

/** Under the sheet of a document that is none of the nine papers: everything it may say, as every paper printed it. */
const withoutLook: Row[] = [
  { id: 'sum', cells: [{ at: 0, span: 6, thing: { id: 'pay', kind: 'pay' } }, { at: 6, span: 6, thing: { id: 'totals', kind: 'totals' } }] },
  { id: 'terms', cells: [{ at: 0, span: 12, thing: { id: 'terms', kind: 'terms' } }] },
  { id: 'note', cells: [{ at: 0, span: 12, thing: { id: 'notes', kind: 'notes' } }] },
  { id: 'law', cells: [{ at: 0, span: 12, thing: { id: 'notices', kind: 'notices' } }] },
  { id: 'sign', cells: [{ at: 0, span: 12, thing: { id: 'signatures', kind: 'signatures' } }] },
]

function arrangeRows(rows: readonly Row[], context: Context): ArrangedRow[] {
  return rows.flatMap((row) => {
    const band = row.band === true
    const cells = row.cells.map(
      (cell): ArrangedCell => ({ id: cell.thing.id, kind: cell.thing.kind, locked: lockOf(cell.thing.kind, [context.paper]) !== null, at: cell.at, span: cell.span, align: cell.thing.align ?? 'LEFT', content: contentOf(cell.thing, band, context, cell) }),
    )
    // The old page kept the room under the customer and the facts even when it had none to say.
    const kept = context.before && row.cells.some((cell) => cell.thing.kind === 'parties' || cell.thing.kind === 'facts')
    if (!kept && cells.every((cell) => cell.content === null)) return []
    return [{ id: row.id, band, cells, gapAfter: context.before ? (BEFORE_GAPS[row.cells[0]!.thing.kind] ?? context.theme.gapRow) : context.theme.gapRow }]
  })
}

/** A bank number is copied as one: its groups of four never part at the end of a line (spaces that do not break). */
const accountWhole = (text: string): string => text.replace(/\b[A-Z]{2}\d{2}(?: [A-Z0-9]{1,4})+\b/g, (account) => account.replaceAll(' ', '\u00a0'))

/** The smallest letters of a paper, points: what the law wants is printed to be read. */
const SMALLEST = 6
/** A letter is at most this many ems wide on the average of a number or a name, in both faces, bold too (measured); a "%" is wider. */
const EMS = 0.6
/** The size words are written in so that they stand on one line of `width` points: smaller than asked only when they must be. Both painters take it from here, so the screen shows what is printed. */
export const fittedSize = (size: number, words: string, width: number): number => Math.max(SMALLEST, Math.min(size, Math.floor((width * 10) / (Math.max(1, words.length + (words.split('%').length - 1) * 0.6) * EMS)) / 10))
/** An amount takes at most this share of the totals. */
const AMOUNT_SHARE = 0.7
/** The columns that hold a number: it stands on one line, never broken in two. */
export const NUMBER_COLUMNS: readonly string[] = ['no', 'quantity', 'unitPrice', 'discount', 'vat', 'amount']
/** Between a label and its amount. */
export const TOTALS_GAP = 8

function contentOf(thing: Thing, band: boolean, context: Context, cell: Pick<Cell, 'at' | 'span'>): Content | null {
  const { document, theme } = context
  const scale = (thing.scale ?? 100) / 100
  const line = (type: Type, text: string, more: Partial<TextLine> = {}): TextLine => ({
    text: type.upper ? text.toUpperCase() : text,
    size: Math.max(SMALLEST, Math.round(type.size * scale * 10) / 10),
    bold: type.bold === true,
    italic: false,
    ink: band ? context.inkOnMine : type.mine ? context.inkMine : type.muted ? theme.muted : theme.text,
    before: type.before ?? 0,
    ...more,
  })
  const words = (lines: readonly TextLine[], more: Partial<Extract<Content, { type: 'words' }>> = {}): Content | null =>
    lines.length === 0 && !more.picture ? null : { type: 'words', picture: null, lines, frame: 'NONE', frameInk: theme.rule, splits: false, ...more }
  const block = (from: ComposedBlock): TextLine[] => [
    line(theme.party.heading, from.heading),
    ...from.lines.map((text, index) => line(index === 0 ? theme.party.first : theme.party.line, text, index === 0 ? { before: theme.party.afterHeading } : {})),
  ]
  const logo = (height: number, maxWidth: number | null): PictureBox => ({ source: band && context.hasDarkLogo ? 'LOGO_DARK' : 'LOGO', height, maxWidth, plate: band && !context.hasDarkLogo })
  const paragraphs = (value: string | null | undefined, type: Type): Content | null => (filled(value) ? words(value.split('\n').map((text) => line(type, text.trim() === '' ? ' ' : text)), { splits: true }) : null)

  switch (thing.kind) {
    case 'company': {
      const { issuer } = document
      const heading = theme.company.heading && issuer.heading ? [line(theme.company.heading, issuer.heading)] : []
      const name = context.nameAsLogo ? [] : [line(theme.company.name, issuer.name)]
      return words([...heading, ...name, ...issuer.lines.map((text) => line(theme.company.line, text))], thing.logo && context.hasLogo ? { picture: logo(LOGO_ABOVE.height, LOGO_ABOVE.width) } : {})
    }
    case 'title': {
      const identity = document.identity.map((fact) => (theme.title.boldValue ? line(theme.title.identity, fact.label, { value: fact.value }) : line(theme.title.identity, `${fact.label}: ${fact.value}`)))
      // A long name is written smaller, so it stands on its one line without being squeezed.
      const name = !context.before && document.title.length > 25 ? { ...theme.title.name, size: 14 } : theme.title.name
      const title = line(name, document.title, { oneLine: true })
      return words([document.look ? { ...title, size: fittedSize(title.size, document.title, cellBox(cell, context.width, theme.gapCell, context.before).width) } : title, ...identity])
    }
    case 'party':
      return document.blocks[0] ? words(block(document.blocks[0]), { frame: theme.party.frame }) : null
    case 'places': {
      const places = document.blocks.slice(1)
      return words(places.flatMap((place, index) => block(place).map((entry, at) => (index > 0 && at === 0 ? { ...entry, before: 6 } : entry))), { frame: theme.party.frame })
    }
    case 'parties':
      return document.blocks.length > 0 ? { type: 'boxes', blocks: document.blocks.map(block) } : null
    case 'facts': {
      if (document.facts.length === 0) return null
      const facts = document.facts.map((fact) => ({ label: line(theme.facts.label, fact.label), value: line(theme.facts.value, fact.value) }))
      return { type: 'facts', rows: factRows(facts, thing.perRow, !context.before), fixed: context.before ? thing.perRow : null }
    }
    case 'pay': {
      const pay = document.pay
      if (!pay) return null
      return words([line(theme.pay.heading, pay.heading), ...pay.lines.map((text, index) => line(index === 0 ? theme.pay.first : theme.pay.line, accountWhole(text)))], { frame: 'BAR', frameInk: theme.pay.ownBar ? context.inkMine : theme.rule })
    }
    case 'totals': {
      if (document.totals.length === 0) return null
      const width = Math.min(theme.totals.width, cellBox(cell, context.width, theme.gapCell, context.before).width)
      const rows = document.totals.map((total): TotalRow => {
        const type = total.strong ? theme.totals.big : theme.totals.row
        const { size: asked, bold, ink } = line(type, total.label)
        const size = document.look ? fittedSize(asked, total.value, width * AMOUNT_SHARE) : asked
        return { ...total, size, bold, ink, height: (total.strong ? theme.totals.bigHeight : theme.totals.rowHeight) * Math.max(1, size / type.size) }
      })
      return { type: 'totals', width, rows, reasons: (document.vatReasons ?? []).map((reason) => line(theme.reason, reason)), ruleInk: theme.totals.rule === 'OVER' ? context.inkMine : theme.rule }
    }
    case 'notes':
      if (!document.notes) return null
      if (document.notes.label === '') return words(document.notes.value.split(/\r?\n/).map((paragraph) => line(theme.note, paragraph.trim() === '' ? ' ' : paragraph)))
      return words([line(theme.note, `${document.notes.label}: ${document.notes.value}`)])
    case 'notices':
      return document.notices.length > 0 ? { type: 'notices', notices: document.notices.map((notice) => line(theme.notice.text, notice)) } : null
    case 'signatures':
      return document.signatures.length > 0 ? { type: 'signatures', captions: document.signatures.map((caption) => line(theme.signature, caption)) } : null
    case 'intro':
      return paragraphs(document.intro, theme.note)
    case 'terms':
      return paragraphs(document.terms, theme.note)
    case 'legal':
      return words([line(theme.foot.legal, document.footer.legal), ...(document.footer.text ? (context.before ? [document.footer.text] : document.footer.text.split('\n').filter(filled)).map((text, index) => line(theme.foot.words, text, index === 0 ? {} : { before: 0 })) : [])])
    case 'page':
      return { type: 'page', template: document.footer.page, line: line(theme.foot.page, document.footer.page) }
    case 'logo':
      // No logo yet: the company's name in big letters (the company's own block then leaves it out).
      return context.hasLogo ? { type: 'picture', picture: logo(thing.height * POINTS_PER_MM, null) } : words([line(theme.company.bigName, document.issuer.name)])
    case 'picture':
      return { type: 'picture', picture: { source: { fileId: thing.fileId }, height: thing.height * POINTS_PER_MM, maxWidth: null, plate: false } }
    case 'text': {
      const ink = band ? context.inkOnMine : thing.ink === 'TEXT' ? theme.text : thing.ink === 'MUTED' ? theme.muted : thing.ink === 'MINE' ? context.inkMine : thing.ink
      const said = sayWords(thing.words[document.language], document.values ?? {})
      if (said === null) return null
      return words(said.split('\n').map((text) => ({ text: text.trim() === '' ? ' ' : text, size: thing.size, bold: thing.bold, italic: thing.italic, ink, before: 0 })), { splits: true })
    }
    case 'line':
      return { type: 'rule', width: thing.thick ? 2.4 : 0.8, ink: band ? context.inkOnMine : thing.mine ? context.inkMine : theme.rule }
    case 'space':
      return { type: 'space', height: thing.height === 'FILL' ? 'FILL' : thing.height * POINTS_PER_MM }
    case 'signature': {
      const caption = thing.words[document.language].trim()
      return { type: 'signatures', captions: [line(theme.signature, caption || ' ')] }
    }
  }
}

/** Facts in rows of at most `perRow`; `even`: as even as they go (5 in rows of 4: 3 and 2), so no row is nearly empty. */
export function factRows<T>(facts: readonly T[], perRow: number, even: boolean): T[][] {
  const count = Math.ceil(facts.length / perRow)
  const rows: T[][] = []
  let from = 0
  for (let index = 0; index < count; index += 1) {
    const size = even ? Math.ceil((facts.length - from) / (count - index)) : perRow
    rows.push(facts.slice(from, from + size))
    from += size
  }
  return rows
}

/**
 * A look's words on one paper: each value of the document in its place; a line that names a value this paper does not have is left
 * out whole (never "sent with  ."). Null: nothing to say in this language.
 */
export function sayWords(words: string, values: Readonly<Record<string, string | null | undefined>>): string | null {
  const lines = words.split('\n').filter((line) => placeholdersIn(line).every((name) => filled(values[name])))
  const said = lines.map((line) => fillPlaceholders(line, values)).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return said === '' ? null : said
}

/** The page's width inside the edges, in points. */
export const paperWidth = (arranged: Pick<ArrangedPaper, 'edge'>): number => PAGE.width - 2 * arranged.edge

/** Where a cell stands in a row: twelve steps with the theme's gap between them (the old header's own share of the page). */
export function cellBox(cell: { readonly at: number; readonly span: number }, width: number, gap: number, before: boolean): { readonly left: number; readonly width: number } {
  if (before) {
    if (cell.span === 12) return { left: 0, width }
    const company = Math.round(width * 0.58)
    if (cell.at === 0 && cell.span === 7) return { left: 0, width: company }
    if (cell.at === 7) return { left: company + gap, width: width - company - gap }
  }
  const step = (width - 11 * gap) / 12
  return { left: cell.at * (step + gap), width: cell.span * step + (cell.span - 1) * gap }
}
