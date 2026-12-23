import { countryNameAnywhere } from '../../documents/i18n'
import { parseDecimal } from '../../tax/decimal'
import { bySizeRange } from '../size-order'
import { rowsOfFields, type MarkTemplate, type MarkTemplateRow, type ShippingMarkField } from '../packaging/rules'
import { sizeOnPaper } from '../../product/styles/to-measure'

/**
 * A carton's shipping marks (B-W2b-384; LOG-013: carton marks per customer for brand orders; design floor.pack "Close carton
 * … prints its marks"), pure: the rows of the customer's template (else the company's default), in its order, worded in
 * its language (Italian or English; another language prints in English), each a row of a label and one or more lines; the
 * logos, the box's place and pieces, its products with their sizes, and the link its QR code opens.
 * apps/factory-api platform/print/layouts/shipping-marks.ts lays them out as ZPL for a label printer and as a PDF.
 *
 * Words from codes only. The country of origin is printed as recorded for customs ("Country of origin: Italy"), never as
 * a "Made in Italy" claim (that claim has its own check, compliance/textile-rules/origin.ts). A field with nothing to show
 * (no customer order number, a carton not weighed, no batch) is left out; CUSTOMER_STYLE has no record yet (no column for
 * a customer's own style code): it is left out until there is one.
 */

export const MARK_LANGUAGES = ['it', 'en'] as const
export type MarkLanguage = (typeof MARK_LANGUAGES)[number]

/** The longest line a box label keeps (an own text holds 120; the layout wraps and shortens what does not fit). */
const MARK_TEXT_MAX = 200
/** Text as the label holds it: no control characters, spaces collapsed. */
const markText = (value: string): string => [...value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, MARK_TEXT_MAX).join('')

/** The language the marks are printed in: the template's when it is Italian or English, else English. */
export const markLanguageOf = (language: string): MarkLanguage => (language === 'it' ? 'it' : 'en')

const WORDS = Object.freeze({
  it: {
    fields: {
      SHIP_TO: 'Consegnare a',
      SENDER: 'Mittente',
      CUSTOMER_ORDER: 'PO',
      ORDER_NUMBER: 'Nostro ordine',
      SHIPMENT_NUMBER: 'Spedizione',
      STYLE: 'Modello',
      CUSTOMER_STYLE: 'Vostro modello',
      COLOUR: 'Colore',
      SIZES: 'Taglie',
      QUANTITY: 'Pezzi',
      CARTON_NUMBER: 'Collo',
      GROSS_WEIGHT: 'Peso lordo',
      NET_WEIGHT: 'Peso netto',
      DIMENSIONS: 'Misure del collo',
      BATCH: 'Lotto',
      ORIGIN: 'Paese di origine',
    },
  },
  en: {
    fields: {
      SHIP_TO: 'Deliver to',
      SENDER: 'From',
      CUSTOMER_ORDER: 'PO',
      ORDER_NUMBER: 'Our order',
      SHIPMENT_NUMBER: 'Shipment',
      STYLE: 'Style',
      CUSTOMER_STYLE: 'Your style',
      COLOUR: 'Colour',
      SIZES: 'Sizes',
      QUANTITY: 'Pieces',
      CARTON_NUMBER: 'Box',
      GROSS_WEIGHT: 'Gross weight',
      NET_WEIGHT: 'Net weight',
      DIMENSIONS: 'Box size',
      BATCH: 'Batch',
      ORIGIN: 'Country of origin',
    },
  },
} as const satisfies Record<MarkLanguage, { fields: Record<ShippingMarkField, string> }>)

/**
 * The label of a customer with no template and a company with no default: the box and its pieces big on top, then the ship-to, the customer's
 * order number, the colour and the sizes with the batch. Never the product: every stranger on the way reads a box, and need not know what is in
 * it. A template that names the product was chosen, and keeps it.
 */
export const DEFAULT_MARK_FIELDS: readonly ShippingMarkField[] = Object.freeze(['CARTON_NUMBER', 'QUANTITY', 'SHIP_TO', 'CUSTOMER_ORDER', 'COLOUR', 'SIZES', 'BATCH'])
const DEFAULT_BIG: readonly ShippingMarkField[] = ['CARTON_NUMBER', 'QUANTITY', 'SHIP_TO']
export const DEFAULT_MARK_ROWS: readonly MarkTemplateRow[] = Object.freeze(rowsOfFields(DEFAULT_MARK_FIELDS).map((row) => ({ ...row, big: DEFAULT_BIG.includes(row.field) })))

/** An address as the shipment's ship-to snapshot and the site's sender address keep it. */
export interface MarkAddress {
  readonly name?: string | null
  readonly line1?: string | null
  readonly line2?: string | null
  readonly postalCode?: string | null
  readonly city?: string | null
  readonly province?: string | null
  readonly country?: string | null
}

/** One kind of garment in the carton (its contents record). */
export interface MarkContent {
  readonly styleCode: string
  readonly styleName: string
  readonly colourwayCode: string
  readonly colourwayName: string
  readonly size: string
  readonly quantity: number
  readonly batchNumber: string | null
  /** The style's country of origin (ISO 3166-1 alpha-2), as recorded for customs. */
  readonly originCountry: string | null
  /** The style's size range, in its order; left out: the sizes stand by their names. */
  readonly range?: readonly string[]
}

/** The portal whose sign-in page the QR code's link names: what `/p/signin` takes. */
export interface BoxSignIn {
  /** The tenant's slug. */
  readonly tenant: string
  /** The company's code. */
  readonly company: string
}

/** What a carton's marks can show. */
export interface MarkFacts {
  readonly sender: MarkAddress | null
  readonly shipTo: MarkAddress
  readonly customerOrder: string | null
  readonly orderNumber: string
  readonly shipmentNumber: string
  readonly cartonNumber: number
  /** How many boxes there are; null while nobody knows it (another box follows): the label then says its own number only. */
  readonly cartonCount: number | null
  readonly contents: readonly MarkContent[]
  readonly grossWeightKg: string | null
  readonly netWeightKg: string | null
  readonly dimensionsCm: { readonly length: string; readonly width: string; readonly height: string } | null
  /** The own rows' values typed on the shipment, by row id (packaging/rules markValuesOf). */
  readonly values: Readonly<Record<string, string>>
  /** The factory web's public origin, for the QR code's link. */
  readonly webOrigin: string
  /** Null or left out: the link names no portal, and its page asks. */
  readonly signIn?: BoxSignIn | null
}

export interface MarkRow {
  /** The field's name, or the own row's id. */
  readonly key: string
  /** Null: a row of the Owner's own. */
  readonly field: ShippingMarkField | null
  /** The Owner's name for it, else the default words in the language; '' for an own row without a name (its text alone). */
  readonly label: string
  readonly lines: readonly string[]
  readonly big: boolean
  /** How the row came to its words: an own row's fixed text prints framed, a typed value as any small row. */
  readonly source: 'FIELD' | 'TEXT' | 'SHIPMENT'
  /** The Owner gave it a name (the default name of Sizes is not printed above its tables, his own is). */
  readonly named: boolean
}

/** One table of sizes: a product in a colour; '' for what the label does not say (then what it can not tell apart is one table). */
export interface MarkGroup {
  readonly style: string
  readonly colour: string
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
}

/** The marks of one box, ready to be laid out. */
export interface CartonMarks {
  readonly language: MarkLanguage
  /** The shipment's number and the box's ("SH-00012-2"). */
  readonly code: string
  /** What the QR code opens, `<web origin>/box/<code>?p=<tenant>~<company>`; null: the label shows no code. */
  readonly link: string | null
  /** 0 to 2, left then right. */
  readonly logos: readonly { readonly fileId: string }[]
  readonly box: { readonly number: number; readonly count: number | null }
  readonly pieces: number
  /** One per style and colour the label names, in the box's order. */
  readonly groups: readonly MarkGroup[]
  /** In the template's order: only rows that are on and have something to show. */
  readonly rows: readonly MarkRow[]
}

/** A row whose lines are an address: each stands on a line of its own, whole, over the label's width. */
export const isAddress = (row: Pick<MarkRow, 'field'>): boolean => row.field === 'SHIP_TO' || row.field === 'SENDER'

/**
 * Almost nothing on the label (the approved picture's third one): no address in large, no sizes, no other row in large, and at most
 * two lines of small rows (two of them to a line) and framed texts. Its box number is then printed very big with the pieces under it,
 * and its QR code bigger. One rule for the paper (platform/print/layouts/shipping-marks-layout.ts) and the page's live label.
 */
export function fewMarks({ rows }: Pick<CartonMarks, 'rows'>): boolean {
  const others = rows.filter((row) => !(row.big && (row.field === 'CARTON_NUMBER' || row.field === 'QUANTITY')))
  const texts = others.filter((row) => row.source === 'TEXT').length
  return others.every((row) => !row.big && row.field !== 'SIZES') && texts + Math.ceil((others.length - texts) / 2) <= 2
}

/** The code a carton's marks carry: its shipment's number and its number, printable ASCII only. */
export const cartonMarkCode = (shipmentNumber: string, cartonNumber: number): string => `${shipmentNumber.replace(/[^\x21-\x7e]/g, '')}-${cartonNumber}`

/**
 * The address a box's QR code opens. `p` only picks the sign-in page a person without a session is sent to; it never decides who may
 * see the box, and a label printed without it keeps working.
 */
export const boxLink = (webOrigin: string, code: string, signIn?: BoxSignIn | null): string =>
  `${webOrigin.replace(/\/+$/, '')}/box/${encodeURIComponent(code)}${signIn ? `?p=${encodeURIComponent(signIn.tenant)}~${encodeURIComponent(signIn.company)}` : ''}`

/** A decimal as people read it in the language: no trailing zeros, a comma in Italian. */
function decimalWords(value: string, language: MarkLanguage): string {
  const parsed = parseDecimal(value)
  const text = parsed ? parsed.toFixed() : value
  return language === 'it' ? text.replace('.', ',') : text
}

const distinct = (values: readonly string[]): string[] => [...new Set(values.filter((value) => value !== ''))]

/** The lines of an address as the post reads them: the country last, in capitals. */
const addressLines = (address: MarkAddress, language: MarkLanguage): string[] =>
  [
    address.name ?? '',
    address.line1 ?? '',
    address.line2 ?? '',
    [address.postalCode, address.city, address.province ? `(${address.province})` : null].filter((part) => part).join(' '),
    address.country ? countryNameAnywhere(address.country, language).toLocaleUpperCase(language) : '',
  ]
    .map(markText)
    .filter((line) => line !== '')

const styleOf = (content: MarkContent): string => markText(`${content.styleCode} ${content.styleName}`)
const colourOf = (content: MarkContent): string => markText(content.colourwayName) || markText(content.colourwayCode)

/** What a label says of a product: a row that is switched on. */
export interface MarkNames {
  readonly style: boolean
  readonly colour: boolean
}
const EVERYTHING: MarkNames = { style: true, colour: true }

/**
 * The products in the box, each size once (two batches of a size add up), in the style's size order. What the label does not name is not in it:
 * two products of one colour on a label without the product are one table, never two that look the same, and never a name slipped in.
 */
export function markGroups(contents: readonly MarkContent[], says: MarkNames = EVERYTHING): MarkGroup[] {
  const groups = new Map<string, { style: string; colour: string; range: string[]; sizes: Map<string, number> }>()
  for (const content of contents) {
    const colour = says.colour ? colourOf(content) : ''
    const key = says.style ? JSON.stringify([content.styleCode, says.colour ? content.colourwayCode : '']) : colour
    const group = groups.get(key) ?? { style: says.style ? styleOf(content) : '', colour, range: [], sizes: new Map<string, number>() }
    for (const size of content.range ?? []) if (!group.range.includes(size)) group.range.push(size)
    group.sizes.set(content.size, (group.sizes.get(content.size) ?? 0) + content.quantity)
    groups.set(key, group)
  }
  return [...groups.values()].map((group) => ({ style: group.style, colour: group.colour, sizes: [...group.sizes].sort(([a], [b]) => bySizeRange(group.range)(a, b)).map(([size, quantity]) => ({ size: markText(size), quantity })) }))
}

const piecesOf = (contents: readonly MarkContent[]): number => contents.reduce((sum, content) => sum + content.quantity, 0)

/** The sizes in words, "50 × 2 · 52 × 3", with the product before them when the box holds more than one. */
function sizesLines(contents: readonly MarkContent[], says: MarkNames, language: MarkLanguage): string[] {
  const groups = markGroups(contents, says)
  const sizes = (group: MarkGroup) => group.sizes.map((entry) => `${sizeOnPaper(entry.size, language)} × ${entry.quantity}`).join(' · ')
  return groups.map((group) => (groups.length === 1 ? sizes(group) : `${[group.style, group.colour].filter((part) => part !== '').join(', ')}: ${sizes(group)}`))
}

/** The value lines of a field, empty when it has nothing to show. */
function linesOf(field: ShippingMarkField, facts: MarkFacts, language: MarkLanguage, says: MarkNames): string[] {
  switch (field) {
    case 'SHIP_TO':
      return addressLines(facts.shipTo, language)
    case 'SENDER':
      return facts.sender ? addressLines(facts.sender, language) : []
    case 'CUSTOMER_ORDER':
      return facts.customerOrder ? [facts.customerOrder] : []
    case 'ORDER_NUMBER':
      return [facts.orderNumber]
    case 'SHIPMENT_NUMBER':
      return [facts.shipmentNumber]
    case 'STYLE':
      return distinct(facts.contents.map(styleOf))
    case 'CUSTOMER_STYLE':
      return []
    case 'COLOUR':
      return distinct(facts.contents.map(colourOf))
    case 'SIZES':
      return sizesLines(facts.contents, says, language)
    case 'QUANTITY':
      return [String(piecesOf(facts.contents))]
    case 'CARTON_NUMBER':
      return [facts.cartonCount === null ? String(facts.cartonNumber) : `${facts.cartonNumber} / ${facts.cartonCount}`]
    case 'GROSS_WEIGHT':
      return facts.grossWeightKg ? [`${decimalWords(facts.grossWeightKg, language)} kg`] : []
    case 'NET_WEIGHT':
      return facts.netWeightKg ? [`${decimalWords(facts.netWeightKg, language)} kg`] : []
    case 'DIMENSIONS': {
      const size = facts.dimensionsCm
      return size ? [`${decimalWords(size.length, language)} × ${decimalWords(size.width, language)} × ${decimalWords(size.height, language)} cm`] : []
    }
    case 'BATCH': {
      const batches = distinct(facts.contents.map((content) => content.batchNumber ?? ''))
      return batches.length > 0 ? [batches.join(', ')] : []
    }
    case 'ORIGIN': {
      const origins = distinct(facts.contents.map((content) => content.originCountry ?? ''))
      return origins.length > 0 ? [origins.map((code) => countryNameAnywhere(code, language)).join(', ')] : []
    }
  }
}

/** A template's row as it prints, or null: switched off, or nothing to show (no value typed on the shipment included). */
function rowOf(row: MarkTemplateRow, facts: MarkFacts, language: MarkLanguage, says: MarkNames): MarkRow | null {
  if (!row.on) return null
  const own = row.kind === 'OWN'
  const lines = (own ? [(row.perShipment ? facts.values[row.id] : row.text) ?? ''] : linesOf(row.field, facts, language, says)).map(markText).filter((line) => line !== '')
  if (lines.length === 0) return null
  const name = markText(row.name ?? '')
  return {
    key: own ? row.id : row.field,
    field: own ? null : row.field,
    label: own || name !== '' ? name : WORDS[language].fields[row.field],
    lines,
    big: row.big,
    source: own ? (row.perShipment ? 'SHIPMENT' : 'TEXT') : 'FIELD',
    named: name !== '',
  }
}

/** Whether a label says this: its row is there and switched on. */
export const saysField = (rows: readonly MarkTemplateRow[], field: ShippingMarkField): boolean => rows.some((row) => row.kind === 'FIELD' && row.field === field && row.on)

/** The marks of a carton from the template that prints them (packaging/rules templateFor, markRowsOf). */
export function cartonMarks(template: MarkTemplate, facts: MarkFacts): CartonMarks {
  const language = markLanguageOf(template.language)
  const code = cartonMarkCode(facts.shipmentNumber, facts.cartonNumber)
  const says: MarkNames = { style: saysField(template.rows, 'STYLE'), colour: saysField(template.rows, 'COLOUR') }
  return {
    language,
    code,
    link: template.showCode ? boxLink(facts.webOrigin, code, facts.signIn) : null,
    logos: template.logos.map((logo) => ({ fileId: logo.fileId })),
    box: { number: facts.cartonNumber, count: facts.cartonCount },
    pieces: piecesOf(facts.contents),
    groups: markGroups(facts.contents, says).map((group) => ({ ...group, sizes: group.sizes.map((entry) => ({ ...entry, size: sizeOnPaper(entry.size, language) })) })),
    rows: template.rows.flatMap((row) => rowOf(row, facts, language, says) ?? []),
  }
}
