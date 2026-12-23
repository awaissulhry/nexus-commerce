import { cartonMarks, isAddress, DEFAULT_MARK_ROWS, type BoxSignIn, type CartonMarks, type MarkRow } from '@nexus/factory-domain/shipping/cartons/marks'
import { sampleMarkFacts, sampleMarkValues } from '@nexus/factory-domain/shipping/cartons/sample'
import { cleanMarkRow, MARK_LOGOS_MAX, MARK_OWN_ROWS_MAX, markTemplateProblems, SHIPPING_MARK_FIELDS, type MarkOwnRow, type MarkTemplateRow, type ShippingMarkField } from '@nexus/factory-domain/shipping/packaging/rules'
import { LOGO_CONTENT_TYPES, LOGO_MAX_BYTES } from '@nexus/factory-domain/branding/rules'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { words, type Read, type Words } from '../shipments/queue/shared/depth'
import type { Customer, LabelBody, LabelTemplate, OurLogo } from './api'

/**
 * Shipping › Box labels, the page's rules (design 2, chosen 2026-12-22): the label being changed, what may be added to it, which part of
 * the live label is which row of the list, and what the picture shows. Pure. The label's own rules (names, lengths, what prints, in which
 * words) are factory-domain's — the same the API and the printer use — so the picture cannot say something else than the paper.
 */

// ---- the label being changed ---------------------------------------------------------------------------------------------------

export interface LabelLogo {
  readonly fileId: string
  readonly name: string
}
export interface LabelForm {
  readonly rows: readonly MarkTemplateRow[]
  readonly logos: readonly LabelLogo[]
  readonly showCode: boolean
  readonly language: string
}

/** The label a company starts from: what prints today when nobody set one up. */
export const startForm = (language: string): LabelForm => ({ rows: DEFAULT_MARK_ROWS, logos: [], showCode: true, language })
export const formOf = (template: Pick<LabelTemplate, 'rows' | 'logos' | 'showCode' | 'language'>): LabelForm => ({ rows: template.rows, logos: template.logos, showCode: template.showCode, language: template.language })

/** An own row that says nothing at all is not a row yet: it is not saved. */
const said = (row: MarkTemplateRow): boolean => row.kind === 'FIELD' || row.perShipment || row.name !== '' || row.text !== null
/** An own row that could be saved as it is: named when it is typed on each shipment, else with its text. */
const whole = (row: MarkTemplateRow): boolean => row.kind === 'FIELD' || (row.perShipment ? row.name !== '' : row.text !== null)

export const bodyOf = (form: LabelForm): LabelBody => ({
  rows: form.rows.map(cleanMarkRow).filter(said),
  logos: form.logos.map(({ fileId }) => ({ fileId })),
  showCode: form.showCode,
  language: form.language,
})
/** The same label on paper (an edit taken back is no edit). */
export const sameLabel = (a: LabelForm, b: LabelForm): boolean => JSON.stringify(bodyOf(a)) === JSON.stringify(bodyOf(b))

export const rowsOn = (form: LabelForm): readonly MarkTemplateRow[] => form.rows.filter((row) => row.on)
const rowsOff = (form: LabelForm): readonly MarkTemplateRow[] => form.rows.filter((row) => !row.on)
/** The rows on the label first, in their order; those taken off after them (they keep their name and size). */
const arranged = (form: LabelForm, on: readonly MarkTemplateRow[], off: readonly MarkTemplateRow[]): LabelForm => ({ ...form, rows: [...on, ...off] })

const changed = (form: LabelForm, id: string, change: (row: MarkTemplateRow) => MarkTemplateRow): LabelForm => ({ ...form, rows: form.rows.map((row) => (row.id === id ? change(row) : row)) })

export function addField(form: LabelForm, field: ShippingMarkField): LabelForm {
  if (form.rows.some((row) => row.kind === 'FIELD' && row.field === field && row.on)) return form
  const kept = form.rows.find((row) => row.kind === 'FIELD' && row.field === field)
  const row: MarkTemplateRow = kept ? { ...kept, on: true } : { id: field, kind: 'FIELD', field, on: true, name: null, big: false }
  return arranged(form, [...rowsOn(form), row], rowsOff(form).filter((entry) => entry !== kept))
}

export const ownRowsLeft = (form: LabelForm): number => MARK_OWN_ROWS_MAX - rowsOn(form).filter((row) => row.kind === 'OWN').length

/** A new row of the Owner's own, empty. Rows of his taken off earlier make room when the label holds as many as it can. */
export function addOwn(form: LabelForm, id: string): LabelForm {
  if (ownRowsLeft(form) <= 0) return form
  const row: MarkOwnRow = { id, kind: 'OWN', on: true, name: '', text: '', perShipment: false, big: false }
  const spare = ownRowsLeft(form) - 1
  let kept = 0
  return arranged(form, [...rowsOn(form), row], rowsOff(form).filter((entry) => entry.kind === 'FIELD' || kept++ < spare))
}

/** A row of the Owner's own put back as it was. */
export function putBack(form: LabelForm, id: string): LabelForm {
  const row = rowsOff(form).find((entry) => entry.id === id)
  return row ? arranged(form, [...rowsOn(form), { ...row, on: true }], rowsOff(form).filter((entry) => entry !== row)) : form
}

/** Off the label: it moves to "Add to the label" with its name and size. An own row not finished is gone. */
export function takeOff(form: LabelForm, id: string): LabelForm {
  const row = rowsOn(form).find((entry) => entry.id === id)
  if (!row) return form
  const on = rowsOn(form).filter((entry) => entry !== row)
  return arranged(form, on, whole(cleanMarkRow(row)) ? [...rowsOff(form), { ...row, on: false }] : rowsOff(form))
}

/** The rows on the label in the order asked (ids it does not know are ignored, rows left out stay last). */
export function moveRows(form: LabelForm, ids: readonly string[]): LabelForm {
  const on = rowsOn(form)
  const placed = ids.flatMap((id) => on.find((row) => row.id === id) ?? [])
  return arranged(form, [...placed, ...on.filter((row) => !placed.includes(row))], rowsOff(form))
}

/** `usual`: the word the label prints by itself — typing it is not a name of his own. */
export const rename = (form: LabelForm, id: string, name: string, usual: string | null = null): LabelForm => changed(form, id, (row) => (row.kind === 'FIELD' ? { ...row, name: name === usual ? null : name } : { ...row, name }))
export const setBig = (form: LabelForm, id: string, big: boolean): LabelForm => changed(form, id, (row) => ({ ...row, big }))
export const setText = (form: LabelForm, id: string, text: string): LabelForm => changed(form, id, (row) => (row.kind === 'OWN' ? { ...row, text } : row))
/** The text is kept while the page is open, so switching back and forth loses nothing (a typed row is saved without it). */
export const setPerShipment = (form: LabelForm, id: string, perShipment: boolean): LabelForm => changed(form, id, (row) => (row.kind === 'OWN' ? { ...row, perShipment } : row))

export const setLogo = (form: LabelForm, at: number, logo: LabelLogo): LabelForm => {
  if (form.logos.some((entry, index) => entry.fileId === logo.fileId && index !== at)) return form
  if (at >= form.logos.length) return form.logos.length >= MARK_LOGOS_MAX ? form : { ...form, logos: [...form.logos, logo] }
  return { ...form, logos: form.logos.map((entry, index) => (index === at ? logo : entry)) }
}
export const removeLogo = (form: LabelForm, at: number): LabelForm => ({ ...form, logos: form.logos.filter((_, index) => index !== at) })
export const setCode = (form: LabelForm, showCode: boolean): LabelForm => ({ ...form, showCode })
export const setLanguage = (form: LabelForm, language: string): LabelForm => ({ ...form, language })

/** What a picked file is refused for before it is sent. */
export function logoProblem(file: { readonly type: string; readonly size: number }): Words | null {
  if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(file.type)) return words('logo.problem.type')
  return file.size > LOGO_MAX_BYTES || file.size === 0 ? words('logo.problem.size') : null
}

// ---- one part chosen, on the label or in the list --------------------------------------------------------------------------------

/** A row's id, a logo's place, the place of a logo to add, or the QR code. */
export const logoPart = (at: number): string => `logo:${at}`
export const CODE_PART = 'code'
export const logoAt = (part: string | null): number | null => (part && /^logo:\d$/.test(part) ? Number(part.slice(5)) : null)

/** The chosen part, while the label (or the place of the logo being added) still holds it. */
export function chosenOf(form: LabelForm, part: string | null): string | null {
  if (part === null) return null
  if (part === CODE_PART) return form.showCode ? part : null
  const at = logoAt(part)
  if (at !== null) return at <= form.logos.length && at < MARK_LOGOS_MAX ? part : null
  return rowsOn(form).some((row) => row.id === part) ? part : null
}

export interface Problem {
  readonly name?: Words
  readonly text?: Words
}
/** What stops each row from being saved, by row id (factory-domain markTemplateProblems, in this page's words). */
export function rowProblems(form: LabelForm): Readonly<Record<string, Problem>> {
  const body = bodyOf(form)
  const out: Record<string, { name?: Words; text?: Words }> = {}
  for (const issue of markTemplateProblems(body)) {
    const match = /^body\/rows\/(\d+)\/(name|text)$/.exec(issue.path)
    const row = match ? body.rows[Number(match[1])] : undefined
    if (!match || !row) continue
    const at = (out[row.id] ??= {})
    if (match[2] === 'text') at.text = words(row.kind === 'OWN' && row.text === null ? 'row.problem.text' : 'row.problem.textLong')
    else at.name = words(row.kind === 'OWN' && row.perShipment && row.name === '' ? 'row.problem.name' : 'row.problem.nameLong')
  }
  return out
}

/** Nexus keeps no customer's own style code yet: that row prints nothing. It is not offered; a label that has it says so. */
export const PRINTS_NOTHING: readonly ShippingMarkField[] = ['CUSTOMER_STYLE']

export interface Refused {
  readonly id: string
  readonly field: 'name' | 'text'
}
/** The first row, as the list has them, that stops Save. */
export function firstRefused(form: LabelForm): Refused | null {
  const problems = rowProblems(form)
  const row = rowsOn(form).find((entry) => problems[entry.id]) ?? form.rows.find((entry) => problems[entry.id])
  return row ? { id: row.id, field: problems[row.id]!.name ? 'name' : 'text' } : null
}

/** Style and Colour stand together over the table of sizes while Sizes is on the label: their names are then not printed. */
export const nameNotPrinted = (form: LabelForm, row: MarkTemplateRow): boolean =>
  row.kind === 'FIELD' && (row.field === 'STYLE' || row.field === 'COLOUR') && rowsOn(form).some((entry) => entry.kind === 'FIELD' && entry.field === 'SIZES')

/** What "Label for a customer…" offers: the customers without a label of their own, or why there is none to choose. */
export type Choice = { readonly state: 'loading' | 'nobody' | 'none' } | { readonly state: 'error'; readonly problem: Words } | { readonly state: 'choose'; readonly customers: readonly Customer[] }
export function choiceOf(model: Pick<BoxLabelsModel, 'customers' | 'templates'>): Choice {
  if (model.customers.state === 'loading') return { state: 'loading' }
  if (model.customers.state === 'error') return { state: 'error', problem: model.customers.problem }
  if (model.customers.value.length === 0) return { state: 'nobody' }
  const taken = new Set(model.templates.state === 'ready' ? ownLabels(model.templates.value).map((template) => template.partyId) : [])
  const customers = model.customers.value.filter((customer) => !taken.has(customer.id))
  return customers.length === 0 ? { state: 'none' } : { state: 'choose', customers }
}

/** The fields not on the label that can print, in the picture's order. */
const ADD_ORDER: readonly ShippingMarkField[] = ['CARTON_NUMBER', 'QUANTITY', 'SHIP_TO', 'SIZES', 'STYLE', 'COLOUR', 'CUSTOMER_ORDER', 'SENDER', 'ORDER_NUMBER', 'SHIPMENT_NUMBER', 'CUSTOMER_STYLE', 'GROSS_WEIGHT', 'NET_WEIGHT', 'DIMENSIONS', 'BATCH', 'ORIGIN']
export function addable(form: LabelForm): { readonly fields: readonly ShippingMarkField[]; readonly own: readonly MarkOwnRow[] } {
  const on = new Set(rowsOn(form).flatMap((row) => (row.kind === 'FIELD' ? [row.field] : [])))
  return { fields: ADD_ORDER.filter((field) => SHIPPING_MARK_FIELDS.includes(field) && !PRINTS_NOTHING.includes(field) && !on.has(field)), own: rowsOff(form).filter((row): row is MarkOwnRow => row.kind === 'OWN') }
}

// ---- the live label --------------------------------------------------------------------------------------------------------------

export interface LabelPart {
  /** The row it is (what a click on it chooses). */
  readonly id: string
  readonly label: string
  readonly text: string
}
export type LabelBlock =
  | { readonly kind: 'hero'; readonly box: LabelPart | null; readonly pieces: (LabelPart & { readonly named: boolean }) | null }
  | { readonly kind: 'big'; readonly part: LabelPart }
  /** An address: each of its lines on a line of its own, the first one large on a big row. */
  | { readonly kind: 'address'; readonly part: LabelPart; readonly lines: readonly string[]; readonly big: boolean; readonly deliverTo: boolean }
  | { readonly kind: 'tables'; readonly sizes: string; readonly title: string | null; readonly style: string | null; readonly colour: string | null; readonly bigHead: boolean; readonly big: boolean }
  | { readonly kind: 'facts'; readonly parts: readonly LabelPart[] }
  | { readonly kind: 'framed'; readonly part: LabelPart; readonly big: boolean }
/** What the picture draws: the API's marks and, above its foot, its blocks in the printer's order. */
export interface LabelPicture {
  readonly marks: CartonMarks
  readonly blocks: readonly LabelBlock[]
}

/** The made-up box the test label prints too (factory-domain cartons/sample.ts), for the customer the label is for. `sample`: what stands for a typed value. */
export function pictureOf(form: LabelForm, customer: string | null, sample: string): LabelPicture {
  const marks = cartonMarks({ ...form, rows: form.rows.map(cleanMarkRow) }, sampleMarkFacts({ customer, values: sampleMarkValues(form.rows, sample) }))
  const idOf = (row: MarkRow): string => (row.field === null ? row.key : (form.rows.find((entry) => entry.kind === 'FIELD' && entry.field === row.field)?.id ?? row.key))
  const part = (row: MarkRow, text = row.lines.join(', ')): LabelPart => ({ id: idOf(row), label: row.label, text })
  const of = (field: ShippingMarkField): MarkRow | undefined => marks.rows.find((row) => row.field === field)
  const sizes = of('SIZES')
  const blocks: LabelBlock[] = []
  let facts: LabelPart[] = []
  const flush = (): void => {
    if (facts.length > 0) blocks.push({ kind: 'facts', parts: facts })
    facts = []
  }
  let tables = false
  for (let at = 0; at < marks.rows.length; at++) {
    const row = marks.rows[at]!
    if (sizes && (row.field === 'STYLE' || row.field === 'COLOUR' || row.field === 'SIZES')) {
      if (tables) continue
      tables = true
      flush()
      const style = of('STYLE')
      const colour = of('COLOUR')
      blocks.push({ kind: 'tables', sizes: idOf(sizes), title: sizes.named ? sizes.label : null, style: style ? idOf(style) : null, colour: colour ? idOf(colour) : null, bigHead: !!(style?.big || colour?.big), big: sizes.big })
    } else if (row.source === 'TEXT') {
      flush()
      blocks.push({ kind: 'framed', part: part(row, row.lines.join(' ')), big: row.big })
    } else if (isAddress(row)) {
      flush()
      blocks.push({ kind: 'address', part: part(row), lines: row.lines, big: row.big, deliverTo: row.big && row.field === 'SHIP_TO' && !row.named })
    } else if (!row.big) {
      facts.push(part(row))
    } else if (row.field === 'CARTON_NUMBER' || row.field === 'QUANTITY') {
      flush()
      const next = marks.rows[at + 1]
      const both = !!next?.big && next.field === (row.field === 'QUANTITY' ? 'CARTON_NUMBER' : 'QUANTITY') ? next : null
      const box = row.field === 'CARTON_NUMBER' ? row : both
      const pieces = row.field === 'QUANTITY' ? row : both
      blocks.push({ kind: 'hero', box: box ? part(box) : null, pieces: pieces ? { ...part(pieces), named: pieces.named } : null })
      if (both) at++
    } else {
      flush()
      blocks.push({ kind: 'big', part: part(row) })
    }
  }
  flush()
  return { marks, blocks }
}

/** The word a field's row prints by itself, in the label's language; null: it prints nothing yet (PRINTS_NOTHING). */
export const usualName = (field: ShippingMarkField, language: string): string | null =>
  cartonMarks({ rows: [{ id: field, kind: 'FIELD', field, on: true, name: null, big: false }], logos: [], showCode: false, language }, sampleMarkFacts({ customer: null, values: {} })).rows[0]?.label ?? null

/** The languages a label prints in, and the one kept if it is another (it prints in English). */
export const languagesFor = (language: string): readonly string[] => [...new Set(['en', 'it', language])]

// ---- whose label -----------------------------------------------------------------------------------------------------------------

/** The live label of a customer (null: of every customer); one switched off does not print and is not shown. */
export const templateOfParty = (templates: readonly LabelTemplate[], partyId: string | null): LabelTemplate | null => templates.find((template) => template.active && template.partyId === partyId) ?? null
export const ownLabels = (templates: readonly LabelTemplate[]): readonly LabelTemplate[] =>
  templates.filter((template) => template.active && template.partyId !== null).sort((a, b) => (a.party?.legalName ?? '').localeCompare(b.party?.legalName ?? ''))

/** The label a customer without one starts from: the company's, as it prints for them today. Their own logo stays theirs. */
export function openForm(templates: readonly LabelTemplate[], partyId: string | null, language: string): LabelForm {
  const template = templateOfParty(templates, partyId) ?? templateOfParty(templates, null)
  return template ? formOf(template) : startForm(language)
}

// ---- the screen ------------------------------------------------------------------------------------------------------------------

export interface LabelAbilities {
  readonly view: boolean
  readonly manage: boolean
  readonly upload: boolean
  readonly customers: boolean
}
export const labelAbilitiesOf = (permissions: readonly string[]): LabelAbilities => ({
  view: permissions.includes('shipping.settings.view'),
  manage: permissions.includes('shipping.packaging.manage'),
  upload: permissions.includes('files.upload'),
  customers: permissions.includes('parties.view'),
})

/** Where the person was going when the unsaved changes stopped them: another page, or another customer's label. */
export type Leaving = { readonly kind: 'page'; readonly href: string } | { readonly kind: 'label'; readonly partyId: string | null }

export interface BoxLabelsModel {
  readonly can: LabelAbilities
  readonly templates: Read<readonly LabelTemplate[]>
  /** The customers that may get a label of their own; not asked for without parties.view (`can.customers`). */
  readonly customers: Read<readonly Customer[]>
  readonly partyId: string | null
  readonly form: LabelForm
  readonly chosen: string | null
  readonly dirty: boolean
  /** Save was pressed: the rows that stop it say why. */
  readonly tried: boolean
  /** The row a press of Save or Print was refused for, and its field that says why: opened, brought into view, with the focus in it. */
  readonly refused: Refused | null
  readonly busy: 'save' | 'print' | 'logo' | 'remove' | null
  readonly problem: Words | null
  /** The label moved on the server: load it again (the changes here go). */
  readonly stale: boolean
  readonly pictures: Readonly<Record<string, string>>
  readonly ourLogo: OurLogo | null
  /** What the sample's QR code names, as a printed one does: this tenant and company. */
  readonly signIn: BoxSignIn | null
  /** "Label for a customer…" is open, with the customer picked in it. */
  readonly chooser: { readonly partyId: string | null } | null
  readonly leaving: Leaving | null
  /** "Use the label for all customers" was pressed: it asks first. */
  readonly removing: boolean
}

export interface BoxLabelsActions {
  readonly onRetry?: () => void
  readonly onReadCustomers?: () => void
  readonly onForm?: (form: LabelForm) => void
  readonly onChoose?: (part: string | null) => void
  readonly onOpenLabel?: (partyId: string | null) => void
  readonly onChooser?: (chooser: BoxLabelsModel['chooser']) => void
  readonly onLogoFile?: (at: number, file: File) => void
  readonly onOurLogo?: (at: number) => void
  readonly onPrint?: () => void
  readonly onSave?: () => void
  readonly onLoadAgain?: () => void
  /** Open or close the question. */
  readonly onRemoving?: (open: boolean) => void
  readonly onRemove?: () => void
  readonly onLeaveStay?: () => void
  readonly onLeaveDiscard?: () => void
  readonly onLeaveSave?: () => void
}

/** Whose label it is, by name; null: every customer's. */
export function customerName(model: Pick<BoxLabelsModel, 'partyId' | 'customers' | 'templates'>): string | null {
  if (model.partyId === null) return null
  const party = model.templates.state === 'ready' ? model.templates.value.find((template) => template.partyId === model.partyId)?.party : null
  return party?.legalName ?? (model.customers.state === 'ready' ? model.customers.value : []).find((customer) => customer.id === model.partyId)?.legalName ?? null
}
/** This customer has no label of their own yet: Save makes it. */
export const isNew = (model: Pick<BoxLabelsModel, 'partyId' | 'templates'>): boolean => model.templates.state === 'ready' && templateOfParty(model.templates.value, model.partyId) === null

/** This customer's own label may be switched off here: they have one, and this person may change it. */
export const mayRemove = (model: Pick<BoxLabelsModel, 'can' | 'partyId' | 'templates'>): boolean => model.can.manage && model.partyId !== null && !isNew(model)
export const removeHeld = (model: Pick<BoxLabelsModel, 'busy'>): Words | null => (model.busy ? words(model.busy === 'logo' ? 'held.logo' : 'held.busy') : null)
/** The labels after one was switched off. */
export const withoutLabel = (templates: readonly LabelTemplate[], id: string): readonly LabelTemplate[] => templates.filter((template) => template.id !== id)

/** Why Save waits; null: it saves. */
export function saveHeld(model: BoxLabelsModel): Words | null {
  if (!model.can.manage) return words('held.readOnly')
  if (model.busy === 'logo') return words('held.logo')
  if (model.busy) return words('held.busy')
  return !model.dirty && !isNew(model) ? words('held.nothing') : null
}
export function printHeld(model: BoxLabelsModel): Words | null {
  if (!model.can.manage) return words('held.readOnly')
  return model.busy ? words(model.busy === 'logo' ? 'held.logo' : 'held.busy') : null
}

/** A failed save, print or picture in this page's words. `stale`: the label changed meanwhile, elsewhere. */
export function labelProblem(error: unknown): { readonly words: Words; readonly stale: boolean } {
  const at = (key: string, stale = false) => ({ words: words(`problem.${key}`), stale })
  if (!isApiError(error)) return at('internal')
  if (error.kind === 'conflict') return at('moved', true)
  if (error.kind === 'invalid') return at(error.issues.some((issue) => issuePath(issue).replace(/\./g, '/').startsWith('body/logos')) ? 'logo' : 'invalid')
  return at(['signed_out', 'forbidden', 'not_found', 'rate_limited', 'unavailable', 'step_up'].includes(error.kind) ? error.kind : 'internal')
}
