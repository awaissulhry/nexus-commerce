import { BRANDING_RECORD_TYPE, LOGO_CONTENT_TYPES, LOGO_MAX_BYTES } from '../../branding/rules'
import { saidAlways, inWords, type Issue } from '../../core/errors'
import { fitsDecimal, isCurrencyCode } from '../../core/money'
import { parseDecimal } from '../../tax/decimal'

/**
 * Packaging and carton marks (B-W2b-384; LOG-008, LOG-013; design warehouse.shipping "Packaging", floor.pack "Close
 * carton"), pure. The database (…_packing_w2b_guards) holds the same rules for every login; the API says them in words
 * first, at their fields.
 *
 *   PackagingType         a company's carton, box, pallet, polybag or hanger: inner size (cm, all three or none), tare and
 *                         most weight (kg, the most above the tare), a pallet's kind (exactly on a PALLET), the cost per
 *                         unit with its currency (both or neither; a cost); switched off, never deleted
 *   PackagingDefault      which type a style, or a run of sizes of a size scale, takes by default: one live default per
 *                         company, kind and scope; the most precise one wins (bestDefault)
 *   ShippingMarkTemplate  what a box label shows, in order: rows (0 or more: the mark fields, each at most once, and own
 *                         rows), up to 2 logos, the QR code on or off, and the language. A template kept before the rows
 *                         existed has only its fields (1 to 16, each once): it reads as those rows
 */

export const PACKAGING_KINDS = ['CARTON', 'PALLET', 'POLYBAG', 'HANGER', 'BOX'] as const
export type PackagingKind = (typeof PACKAGING_KINDS)[number]

/** What a parcel (a carton of a shipment) is packed in; a polybag and a hanger go with each garment. */
export const PARCEL_PACKAGING_KINDS = ['CARTON', 'BOX', 'PALLET'] as const satisfies readonly PackagingKind[]
export const isParcelPackaging = (kind: PackagingKind): boolean => (PARCEL_PACKAGING_KINDS as readonly string[]).includes(kind)

export const PALLET_KINDS = ['EUR', 'OTHER'] as const
export type PalletKind = (typeof PALLET_KINDS)[number]

export const PACKAGING_NAME_MAX = 100

/** A packaging type's values as stored or sent: decimals as strings, null when not given. */
export interface PackagingTypeValues {
  readonly name: string
  readonly innerLengthCm: string | null
  readonly innerWidthCm: string | null
  readonly innerHeightCm: string | null
  readonly tareKg: string | null
  readonly maxWeightKg: string | null
  readonly palletKind: PalletKind | null
  readonly costPerUnit: string | null
  readonly costCurrency: string | null
}

const decimalIn = (value: string, precision: number, scale: number) => (fitsDecimal(value, precision, scale) ? parseDecimal(value) : null)

/** Every reason the type cannot be kept as it stands (path `<at>/<field>`). */
export function packagingTypeProblems(kind: PackagingKind, values: PackagingTypeValues, at = 'body'): Issue[] {
  const problems: Issue[] = []
  const name = values.name.trim()
  if (name === '' || [...name].length > PACKAGING_NAME_MAX || /[\r\n]/.test(values.name)) problems.push({ path: `${at}/name`, ...inWords(`A name of 1 to ${PACKAGING_NAME_MAX} characters on one line.`, `Un nome da 1 a ${PACKAGING_NAME_MAX} caratteri su una riga.`) })
  const inner = [values.innerLengthCm, values.innerWidthCm, values.innerHeightCm]
  const given = inner.filter((value) => value !== null)
  if (given.length > 0 && given.length < 3) problems.push({ path: `${at}/innerLengthCm`, ...inWords('The inner length, width and height: all three or none.', 'Lunghezza, larghezza e altezza interne: tutte e tre, oppure nessuna.') })
  for (const [key, value] of [['innerLengthCm', values.innerLengthCm], ['innerWidthCm', values.innerWidthCm], ['innerHeightCm', values.innerHeightCm]] as const) {
    if (value !== null && !(decimalIn(value, 10, 2)?.greaterThan(0) ?? false)) problems.push({ path: `${at}/${key}`, ...inWords('Expected centimetres above 0, with at most 2 decimals.', 'Servono centimetri sopra 0, con al massimo 2 decimali.') })
  }
  const tare = values.tareKg === null ? null : decimalIn(values.tareKg, 18, 4)
  if (values.tareKg !== null && (tare === null || tare.isNegative())) problems.push({ path: `${at}/tareKg`, ...inWords('Expected its own weight in kilograms, 0 or more, with at most 4 decimals.', 'Serve il suo peso da vuoto in chilogrammi, 0 o più, con al massimo 4 decimali.') })
  const most = values.maxWeightKg === null ? null : decimalIn(values.maxWeightKg, 18, 4)
  if (values.maxWeightKg !== null && (most === null || !most.greaterThan(0))) problems.push({ path: `${at}/maxWeightKg`, ...inWords('Expected the most it may weigh full, in kilograms above 0, with at most 4 decimals.', 'Serve il peso massimo da pieno in chilogrammi, sopra 0, con al massimo 4 decimali.') })
  else if (most !== null && tare !== null && !tare.isNegative() && !most.greaterThan(tare)) problems.push({ path: `${at}/maxWeightKg`, ...inWords('The most it may weigh full is more than its own weight.', 'Il peso massimo da pieno è più del suo peso da vuoto.') })
  if (kind === 'PALLET' && values.palletKind === null) problems.push({ path: `${at}/palletKind`, ...inWords('A pallet says its kind (EUR or OTHER).', 'Per un pallet indica il tipo: EUR o altro.') })
  if (kind !== 'PALLET' && values.palletKind !== null) problems.push({ path: `${at}/palletKind`, ...inWords('Only a pallet has a pallet kind.', 'Solo un pallet ha un tipo di pallet.') })
  if ((values.costPerUnit === null) !== (values.costCurrency === null)) problems.push({ path: `${at}/costPerUnit`, ...inWords('The cost per unit and its currency: both or neither.', 'Il costo per unità e la sua valuta: tutti e due, oppure nessuno.') })
  if (values.costPerUnit !== null && (decimalIn(values.costPerUnit, 18, 6)?.isNegative() ?? true)) problems.push({ path: `${at}/costPerUnit`, ...inWords('Expected a cost per unit of 0 or more, with at most 6 decimals.', 'Serve un costo per unità di 0 o più, con al massimo 6 decimali.') })
  if (values.costCurrency !== null && !isCurrencyCode(values.costCurrency)) problems.push({ path: `${at}/costCurrency`, ...inWords('Expected an ISO 4217 currency code.', 'Serve il codice di una valuta, ad esempio EUR.') })
  return problems
}

/**
 * The weight of a carton's goods: its gross weight less the tare of its packaging, when both are known and the gross
 * weighs more; null otherwise. Kilograms, 4 decimals.
 */
export function netWeightKg(grossWeightKg: string | null, tareKg: string | null): string | null {
  const gross = grossWeightKg === null ? null : parseDecimal(grossWeightKg)
  const tare = tareKg === null ? null : parseDecimal(tareKg)
  if (!gross || !tare || !gross.greaterThan(tare)) return null
  return gross.minus(tare).toFixed(4)
}

/** The gross weight is above what the packaging may hold (null when either is not known). */
export function overweight(grossWeightKg: string | null, maxWeightKg: string | null): boolean {
  const gross = grossWeightKg === null ? null : parseDecimal(grossWeightKg)
  const most = maxWeightKg === null ? null : parseDecimal(maxWeightKg)
  return gross !== null && most !== null && gross.greaterThan(most)
}

// ---- defaults per style or size run --------------------------------------------------------------------------------

/** What a default is for: a style, a size scale, or both, with an optional run of sizes of the scale. */
export interface DefaultScope {
  readonly styleId: string | null
  readonly sizeScaleId: string | null
  readonly fromSize: string | null
  readonly toSize: string | null
}

/** The shape of a default's scope (the database checks the sizes, the style and the scale against their records). */
export function defaultScopeProblems(scope: DefaultScope, at = 'body'): Issue[] {
  const problems: Issue[] = []
  if (scope.styleId === null && scope.sizeScaleId === null) problems.push({ path: `${at}/styleId`, ...inWords('A default is for a style or a size run (a size scale), at least one.', 'Un valore usuale vale per un modello o per un gruppo di taglie: almeno uno dei due.') })
  if ((scope.fromSize === null) !== (scope.toSize === null)) problems.push({ path: `${at}/fromSize`, ...inWords('A size run goes from one size to another: both or neither.', 'Un gruppo di taglie va da una taglia a un’altra: tutte e due, oppure nessuna.') })
  else if (scope.fromSize !== null && scope.sizeScaleId === null) problems.push({ path: `${at}/sizeScaleId`, ...inWords('A size run names its size scale.', 'Un gruppo di taglie indica la sua scala taglie.') })
  return problems
}

/** A live default, its run as the positions of its sizes in the scale (null: every size). */
export interface LiveDefault {
  readonly id: string
  readonly packagingTypeId: string
  readonly kind: PackagingKind
  readonly styleId: string | null
  readonly sizeScaleId: string | null
  readonly fromSeq: number | null
  readonly toSeq: number | null
  /** owb-pd-f5: a CARTON default's garments per carton (PackagingDefault.garmentsPerCarton); null or left out: not said. */
  readonly garmentsPerCarton?: number | null
}

/** The garment a default is looked for: its style, the style's size scale, its size's position in that scale. */
export interface DefaultFor {
  readonly styleId: string
  readonly sizeScaleId: string
  readonly sizeSeq: number | null
}

/**
 * How precise a default is for a garment, or null when it is not for it: a style's run 3, the style 2, a scale's run 1,
 * the whole scale 0.
 */
function precisionOf(entry: LiveDefault, garment: DefaultFor): number | null {
  if (entry.styleId !== null && entry.styleId !== garment.styleId) return null
  if (entry.sizeScaleId !== null && entry.sizeScaleId !== garment.sizeScaleId) return null
  const run = entry.fromSeq !== null && entry.toSeq !== null
  if (run && (garment.sizeSeq === null || garment.sizeSeq < entry.fromSeq! || garment.sizeSeq > entry.toSeq!)) return null
  return (entry.styleId !== null ? 2 : 0) + (run ? 1 : 0)
}

/** The live default of a kind that fits the garment best (most precise; on a tie the first given), or null. */
export function bestDefault(defaults: readonly LiveDefault[], kind: PackagingKind, garment: DefaultFor): LiveDefault | null {
  let best: { entry: LiveDefault; precision: number } | null = null
  for (const entry of defaults) {
    if (entry.kind !== kind) continue
    const precision = precisionOf(entry, garment)
    if (precision !== null && (best === null || precision > best.precision)) best = { entry, precision }
  }
  return best?.entry ?? null
}

// ---- shipping-mark templates ---------------------------------------------------------------------------------------

/** What a carton's marks can show, each in the template's language (factory-db ShippingMarkField). */
export const SHIPPING_MARK_FIELDS = [
  'SHIP_TO',
  'SENDER',
  'CUSTOMER_ORDER',
  'ORDER_NUMBER',
  'SHIPMENT_NUMBER',
  'STYLE',
  'CUSTOMER_STYLE',
  'COLOUR',
  'SIZES',
  'QUANTITY',
  'CARTON_NUMBER',
  'GROSS_WEIGHT',
  'NET_WEIGHT',
  'DIMENSIONS',
  'BATCH',
  'ORIGIN',
] as const
export type ShippingMarkField = (typeof SHIPPING_MARK_FIELDS)[number]

export const MARK_LANGUAGE = /^[a-z]{2}$/

/** One of the 16 mark fields on a template. */
export interface MarkFieldRow {
  readonly id: string
  readonly kind: 'FIELD'
  readonly field: ShippingMarkField
  readonly on: boolean
  /** The Owner's own words; null: the default words in the template's language. */
  readonly name: string | null
  readonly big: boolean
}

/** A row of the Owner's own: the same text on every box, or a value typed on each shipment (kept there under this id). */
export interface MarkOwnRow {
  readonly id: string
  readonly kind: 'OWN'
  readonly on: boolean
  /** May be empty only beside a fixed text (the label then shows the text alone). */
  readonly name: string
  /** The fixed text; null exactly when `perShipment`. */
  readonly text: string | null
  readonly perShipment: boolean
  readonly big: boolean
}
export type MarkTemplateRow = MarkFieldRow | MarkOwnRow

/** What prints a box label (ShippingMarkTemplate, its rows read by `markRowsOf`). */
export interface MarkTemplate {
  readonly rows: readonly MarkTemplateRow[]
  /** 0 to 2, the left one first. */
  readonly logos: readonly { readonly fileId: string }[]
  /** The QR code and the box code at the foot. */
  readonly showCode: boolean
  readonly language: string
}

export const MARK_ROW_NAME_MAX = 40
export const MARK_ROW_TEXT_MAX = 120
/** The value typed on a shipment for an own row. */
export const MARK_VALUE_MAX = 120
export const MARK_LOGOS_MAX = 2
/** Far more than a 100 × 150 mm label holds. */
export const MARK_OWN_ROWS_MAX = 20
export const MARK_ROWS_MAX = SHIPPING_MARK_FIELDS.length + MARK_OWN_ROWS_MAX
/** A row's id: made by the screen or the API, never changed (the shipments' values are kept under it). */
export const MARK_ROW_ID = /^[A-Za-z0-9_-]{1,40}$/

/** The rows a list of fields stands for: all on, in that order, default words, not big; each row's id its field. */
export const rowsOfFields = (fields: readonly ShippingMarkField[]): MarkFieldRow[] => fields.map((field) => ({ id: field, kind: 'FIELD', field, on: true, name: null, big: false }))

/** The fields that print, in order: what `ShippingMarkTemplate.fields` keeps beside the rows. */
export const fieldsOfRows = (rows: readonly MarkTemplateRow[]): ShippingMarkField[] => rows.flatMap((row) => (row.kind === 'FIELD' && row.on ? [row.field] : []))

/** A stored template's rows: its own (written through `markTemplateProblems`), else (kept before the rows existed) its fields'. */
export const markRowsOf = (stored: { readonly rows: unknown; readonly fields: readonly ShippingMarkField[] }): MarkTemplateRow[] => (Array.isArray(stored.rows) ? (stored.rows as MarkTemplateRow[]) : rowsOfFields(stored.fields))

/** The own rows whose value the office types on each shipment, in label order (a row switched off asks for nothing). */
export const perShipmentRowsOf = (rows: readonly MarkTemplateRow[]): MarkOwnRow[] => rows.filter((row): row is MarkOwnRow => row.kind === 'OWN' && row.on && row.perShipment)

/** A row as it is kept: text without spaces around it, an empty name of a field null, a typed row without a fixed text. */
export function cleanMarkRow(row: MarkTemplateRow): MarkTemplateRow {
  if (row.kind === 'FIELD') return { id: row.id, kind: 'FIELD', field: row.field, on: row.on, name: row.name?.trim() || null, big: row.big }
  return { id: row.id, kind: 'OWN', on: row.on, name: row.name.trim(), text: row.perShipment ? null : row.text?.trim() || null, perShipment: row.perShipment, big: row.big }
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/
/** One line of at most `max` characters. */
const oneLineOf = (value: string, max: number): boolean => [...value].length <= max && !CONTROL.test(value)

/** Every reason the rows (as `cleanMarkRow` gives them) cannot be kept (path `<at>/<index>/<key>`; none at all is fine). */
export function markRowsProblems(rows: readonly MarkTemplateRow[], at = 'body/rows'): Issue[] {
  const problems: Issue[] = []
  const ids = new Set<string>()
  const fields = new Set<string>()
  if (rows.filter((row) => row.kind === 'OWN').length > MARK_OWN_ROWS_MAX) problems.push({ path: at, ...inWords(`A label takes at most ${MARK_OWN_ROWS_MAX} rows of your own.`, `Un’etichetta ha al massimo ${MARK_OWN_ROWS_MAX} righe tue.`) })
  rows.forEach((row, index) => {
    const here = `${at}/${index}`
    if (!MARK_ROW_ID.test(row.id) || ids.has(row.id)) problems.push({ path: `${here}/id`, ...inWords('Each row has an id of its own: 1 to 40 letters, digits, - or _.', 'Ogni riga ha un codice suo: da 1 a 40 lettere, cifre, - o _.') })
    ids.add(row.id)
    if (row.kind === 'FIELD') {
      if (!(SHIPPING_MARK_FIELDS as readonly string[]).includes(row.field)) problems.push({ path: `${here}/field`, ...inWords('Choose one of the label fields.', 'Scegli uno dei campi dell’etichetta.') })
      else if (fields.has(row.field)) problems.push({ path: `${here}/field`, ...inWords('This field is on the label already: each one goes on it once.', 'Questo campo è già sull’etichetta: ognuno ci va una volta sola.') })
      fields.add(row.field)
      if (row.name !== null && !oneLineOf(row.name, MARK_ROW_NAME_MAX)) problems.push({ path: `${here}/name`, ...inWords(`A name of 1 to ${MARK_ROW_NAME_MAX} characters on one line.`, `Un nome da 1 a ${MARK_ROW_NAME_MAX} caratteri su una riga.`) })
      return
    }
    if ((SHIPPING_MARK_FIELDS as readonly string[]).includes(row.id)) problems.push({ path: `${here}/id`, ...inWords("A row of your own does not take a label field's id.", 'Una riga tua non prende il codice di un campo dell’etichetta.') })
    if (!oneLineOf(row.name, MARK_ROW_NAME_MAX)) problems.push({ path: `${here}/name`, ...inWords(`A name of at most ${MARK_ROW_NAME_MAX} characters on one line.`, `Un nome di al massimo ${MARK_ROW_NAME_MAX} caratteri su una riga.`) })
    if (row.perShipment) {
      if (row.name === '') problems.push({ path: `${here}/name`, ...inWords('A row typed on each shipment needs a name.', 'Una riga che si scrive su ogni spedizione ha bisogno di un nome.') })
    } else if (row.text === null) {
      problems.push({ path: `${here}/text`, ...inWords('Write the text it prints on every box, or choose "Typed on each shipment".', 'Scrivi il testo da stampare su ogni scatola, oppure scegli «Scritto su ogni spedizione».') })
    } else if (!oneLineOf(row.text, MARK_ROW_TEXT_MAX)) {
      problems.push({ path: `${here}/text`, ...inWords(`A text of 1 to ${MARK_ROW_TEXT_MAX} characters on one line.`, `Un testo da 1 a ${MARK_ROW_TEXT_MAX} caratteri su una riga.`) })
    }
  })
  return problems
}

/** Every reason the template cannot be kept: its rows, its logos (their files: `markLogoUsable`), its language (ISO 639-1). */
export function markTemplateProblems(template: { readonly rows: readonly MarkTemplateRow[]; readonly logos: readonly { readonly fileId: string }[]; readonly language: string }, at = 'body'): Issue[] {
  const problems = markRowsProblems(template.rows, `${at}/rows`)
  if (template.logos.length > MARK_LOGOS_MAX) problems.push({ path: `${at}/logos`, ...inWords(`A label takes at most ${MARK_LOGOS_MAX} logos.`, `Un’etichetta ha al massimo ${MARK_LOGOS_MAX} loghi.`) })
  if (!MARK_LANGUAGE.test(template.language)) problems.push({ path: `${at}/language`, ...inWords('Expected a language of two lower-case letters (ISO 639-1), such as it or en.', 'Serve una lingua di due lettere minuscole, ad esempio it o en.') })
  return problems
}

/** What decides whether a stored file may be a label's logo. */
export interface MarkLogoFile {
  readonly status: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly companyId: string | null
  readonly recordType: string
  readonly recordId: string
  /** The party it is shared with, when it is. */
  readonly partyId: string | null
}

export const MARK_LOGO_WORDS = saidAlways("Choose a PNG or JPEG picture of at most 1 MiB: the company's own, or this customer's on its own label.", 'Scegli un’immagine PNG o JPEG di al massimo 1 MiB: della società, oppure di questo cliente sulla sua etichetta.')

/**
 * A file may be the logo of this company's label for this customer (null: the company's default): a stored PNG or JPEG of at
 * most 1 MiB, the company's own (a file of the Company, or its branding's logo) or, only on that customer's label, a file of
 * the customer (record Party). The brand wall: another customer's picture never is.
 */
export function markLogoUsable(file: MarkLogoFile, companyId: string, partyId: string | null): boolean {
  if (file.status !== 'AVAILABLE' || !(LOGO_CONTENT_TYPES as readonly string[]).includes(file.contentType) || file.sizeBytes > LOGO_MAX_BYTES) return false
  if (file.companyId !== null && file.companyId !== companyId) return false
  if (file.partyId !== null && file.partyId !== partyId) return false
  if (file.recordType === 'Company' || file.recordType === BRANDING_RECORD_TYPE) return file.recordId === companyId
  return file.recordType === 'Party' && partyId !== null && file.recordId === partyId
}

// ---- the values typed on a shipment (its template's own rows "Typed on each shipment") ------------------------------

/** Shipment.markValues as stored: own-row id → typed value. */
export const markValuesOf = (stored: unknown): Readonly<Record<string, string>> =>
  stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}

export interface MarkValueInput {
  readonly rowId: string
  readonly value: string | null
}

/** Every reason the values cannot be kept: each for a per-shipment row of the template, once, on one line. */
export function markValueProblems(rows: readonly MarkTemplateRow[], values: readonly MarkValueInput[], at = 'body/values'): Issue[] {
  const known = new Set(perShipmentRowsOf(rows).map((row) => row.id))
  const seen = new Set<string>()
  return values.flatMap((entry, index): Issue[] => {
    const again = seen.has(entry.rowId)
    seen.add(entry.rowId)
    if (!known.has(entry.rowId) || again) return [{ path: `${at}/${index}/rowId`, ...inWords(again ? 'This row is given twice.' : "Not a row of this shipment's label that is typed on each shipment: load the label again.", again ? 'Questa riga è indicata due volte.' : 'Questa riga non si scrive sull’etichetta di questa spedizione: ricarica l’etichetta.') }]
    return entry.value !== null && !oneLineOf(entry.value.trim(), MARK_VALUE_MAX) ? [{ path: `${at}/${index}/value`, ...inWords(`At most ${MARK_VALUE_MAX} characters on one line.`, `Al massimo ${MARK_VALUE_MAX} caratteri su una riga.`) }] : []
  })
}

/** The values of a shipment that takes garments over from another: its own stay, and one it does not have comes along. */
export function takenOverMarkValues(own: Readonly<Record<string, string>>, from: Readonly<Record<string, string>>): { readonly values: Record<string, string>; readonly taken: string[] } {
  return { values: { ...from, ...own }, taken: Object.keys(from).filter((id) => !Object.hasOwn(own, id)) }
}

/** The stored values with the typed ones over them (an empty one is taken away), and the rows whose value changed. */
export function mergedMarkValues(before: Readonly<Record<string, string>>, typed: readonly MarkValueInput[]): { readonly values: Record<string, string>; readonly changed: string[] } {
  const values = { ...before }
  for (const entry of typed) {
    const value = entry.value?.trim() ?? ''
    if (value === '') delete values[entry.rowId]
    else values[entry.rowId] = value
  }
  return { values, changed: typed.map((entry) => entry.rowId).filter((id) => (before[id] ?? '') !== (values[id] ?? '')) }
}

/** The template that prints a carton's marks: the customer's own live one, else the company's live default, else none. */
export function templateFor<Template extends { readonly partyId: string | null; readonly active: boolean }>(templates: readonly Template[], partyId: string): Template | null {
  return templates.find((template) => template.active && template.partyId === partyId) ?? templates.find((template) => template.active && template.partyId === null) ?? null
}
