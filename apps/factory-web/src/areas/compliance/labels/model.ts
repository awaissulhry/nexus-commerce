import { activationProblems, renderLabel, type LabelQr, type LabelTemplateFacts, type LabelValues } from '@nexus/factory-domain/compliance/labels/render'
import {
  CARE_CATEGORIES,
  CARE_SYMBOLS,
  LAYOUT_PRESETS,
  LISTED_ONLY_FIELDS,
  printedFields,
  type CareCategory,
  type LabelContent,
  type LabelField,
  type LabelLayout,
  type LayoutPreset,
  type ManufactureDateFormat,
} from '@nexus/factory-domain/compliance/labels/rules'
import { classificationOf } from '@nexus/factory-domain/product/compliance/rules'
import { LABEL_FILTERS, labelTest } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import type { FilterChoice } from '../../../list-frame/filters/host'
import { addressBar, codeChoice, rowChoices, termOfAddress } from '../../../list-frame/filters/model'
import { isApiError, issuePath } from '../../../lib/api/errors' // owr-s4-37: a refused Create in words
import type { PpeCategory, ProductType } from '@nexus/factory-domain/product/styles/rules'
import type { LabelBlock, LabelLayout as SheetLayout, LabelPrintState } from '@nexus/ui/components/LabelPreview/index'
import type { CellValues, ContentPatch, LabelDetail, LabelIssue, LabelTemplate, PrintJob, Rendered } from './api'
import { NO_DEPTH, type ListDepth, type MarkingDraft } from './depth/model'

/**
 * The rules of Labels & marking (SCR-053), pure — no React, no API client: who may do what, the list's views and tiles,
 * the builder's draft and what Save sends, the browser's own render of a draft being typed (factory-domain renderLabel
 * with the cell values the server rendered with: the same blocks, the same problems), the rendered blocks drawn as the
 * DS LabelPreview's layout with the CE mark, the pictogram and the care symbols as named stand-ins, the rule checks in
 * our words by the field they are about, and the held reasons said before the click.
 */

// ---- rights -------------------------------------------------------------------------------------------------------------------

export interface LabelsCan {
  /** Read labels (the certificate register's view, as the API asks). */
  view: boolean
  /** Create, edit, activate, retire, revise, test-print. */
  manage: boolean
  /** Send a label to a label printer. */
  printLabels: boolean
  /** Read printers and print jobs. */
  printView: boolean
  /** Find styles (a style's label; the preview's colourways and sizes). */
  styles: boolean
  /** Open work orders (the Versions tab's links). */
  workOrders: boolean
}

export function labelsCan(permissions: readonly string[]): LabelsCan {
  const held = new Set(permissions)
  return {
    view: held.has('compliance.certificates.view'),
    manage: held.has('compliance.labels.manage'),
    printLabels: held.has('print.labels'),
    printView: held.has('print.view'),
    styles: held.has('product.styles.view'),
    workOrders: held.has('workorders.view'),
  }
}

// ---- the list -----------------------------------------------------------------------------------------------------------------

/** The live events that change labels (the label builder's, B-W1-19): a hint to read again, never data. */
export const LABEL_EVENTS: readonly string[] = ['compliance.label_template_', 'compliance.label_assigned']

// B-W2b-270: 'artwork' (a proof waits for a second person's approval) and 'translations' (a market it cannot print for).
export const LABEL_VIEWS = ['all', 'active', 'drafts', 'artwork', 'translations', 'retired'] as const
export type LabelView = (typeof LABEL_VIEWS)[number]
/** The tiles: each a saved view (pressing it sets the view: one filter model). */
export const LABEL_TILES = ['active', 'drafts', 'artwork', 'translations', 'retired'] as const satisfies readonly LabelView[]
/** What the list shows: its view, the filter bar's term (N33, LABEL_FILTERS) and the search, all in the address. */
export interface LabelFilters {
  view: LabelView
  f: string
  q: string
}

/** N33: Active, Drafts and Retired are the bar's own Status; the two others stand beside it (both leave the retired labels out). */
export const LABEL_BAR = addressBar<typeof LABEL_FILTERS, LabelFilters>(LABEL_FILTERS, {
  views: { key: 'view', field: 'status', states: { active: 'ACTIVE', drafts: 'DRAFT', retired: 'RETIRED' }, all: 'all', base: 'all', excludes: { artwork: ['RETIRED'], translations: ['RETIRED'] } },
})

export const labelFiltersOf = (params: { get(name: string): string | null } | null | undefined): LabelFilters => ({ view: viewOf(params?.get('view')), f: termOfAddress(params), q: params?.get('q') ?? '' })

export function labelsQuery(filters: LabelFilters): string {
  const search = new URLSearchParams()
  if (filters.view !== 'all') search.set('view', filters.view)
  if (filters.f) search.set('f', filters.f)
  if (filters.q.trim()) search.set('q', filters.q.trim())
  return search.size > 0 ? `?${search}` : ''
}

export function viewOf(value: string | null | undefined): LabelView {
  return (LABEL_VIEWS as readonly string[]).includes(value ?? '') ? (value as LabelView) : 'all'
}

type StatusView = Exclude<LabelView, 'all' | 'artwork' | 'translations'>
const VIEW_STATUS: Record<StatusView, LabelTemplate['status']> = { active: 'ACTIVE', drafts: 'DRAFT', retired: 'RETIRED' }

/** Whether a row is in a view: by status, or (B-W2b-270) by a proof waiting / a market it cannot print for. */
function inView(row: LabelTemplate, view: LabelView, depth: ListDepth): boolean {
  if (view === 'all') return true
  if (view === 'artwork') return depth.waiting?.has(row.id) ?? false
  if (view === 'translations') return depth.gaps?.has(row.id) ?? false
  return row.status === VIEW_STATUS[view]
}

/** The rows a view shows under the filter bar, searched over code, name, style and maker. */
export function viewRows(rows: readonly LabelTemplate[], filters: LabelFilters, depth: ListDepth = NO_DEPTH): LabelTemplate[] {
  const words = filters.q.trim().toLowerCase()
  const passes = labelTest(readTerm(LABEL_FILTERS, filters.f, () => true).asks)
  return rows.filter((row) => {
    if (!inView(row, filters.view, depth) || !passes(row)) return false
    if (!words) return true
    return [row.code, row.name, row.style?.code ?? '', row.style?.name ?? '', row.makerName].some((text) => text.toLowerCase().includes(words))
  })
}

/** The bar's choices: what the labels say (the page reads them all). */
export function labelChoices(rows: readonly LabelTemplate[] | null): Readonly<Record<'product' | 'language' | 'maker', readonly FilterChoice[] | null>> {
  return {
    product: rowChoices(rows, (row) => (row.style ? { value: row.style.id, label: `${row.style.code} · ${row.style.name}` } : null)),
    language: rowChoices(rows, (row) => row.languages.map((code) => codeChoice('language', code))),
    maker: rowChoices(rows, (row) => (row.makerName ? { value: row.makerName, label: row.makerName } : null)),
  }
}

/** null: unknown ("—"); undefined: being read. */
export type TileCount = number | null | undefined

/** The tiles' numbers, under the bar and the search: what each tile shows when it is pressed. */
export function tileCounts(rows: readonly LabelTemplate[] | null, failed: boolean, depth: ListDepth = NO_DEPTH, filters: LabelFilters = { view: 'all', f: '', q: '' }): Record<(typeof LABEL_TILES)[number], TileCount> {
  const count = (view: LabelView): TileCount => (failed ? null : rows === null ? undefined : viewRows(rows, { ...filters, ...LABEL_BAR.view(filters, view) }, depth).length)
  // B-W2b-270: counted from their own reads; unknown ("—") when the read failed, being read while it runs.
  const counted = (view: 'artwork' | 'translations', known: boolean, readFailed: boolean): TileCount => (failed || readFailed ? null : known ? count(view) : undefined)
  return {
    active: count('active'),
    drafts: count('drafts'),
    artwork: counted('artwork', depth.waiting !== null, depth.waitingFailed),
    translations: counted('translations', depth.gaps !== null, depth.gapsFailed),
    retired: count('retired'),
  }
}

export const STATUS_TONE: Record<LabelTemplate['status'], 'success' | 'info' | 'neutral'> = { ACTIVE: 'success', DRAFT: 'info', RETIRED: 'neutral' }

/** Hundredths-free millimetres for a person: "50 × 80 mm" from "50.00" and "80.00". */
export const mmWords = (value: string): string => value.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')

/** The address of a label's record (a tab, an action to open there). */
export const labelHref = (prefix: string, templateId: string, query = ''): string => `${prefix}/compliance/labels/${encodeURIComponent(templateId)}${query ? `?${query}` : ''}`

/** One CSV row per label: the codes and values as the API gave them; words through the screen's catalogue. */
export function labelsCsvRows(rows: readonly LabelTemplate[], header: readonly string[], words: { status: (row: LabelTemplate) => string; shared: string }): (string | number | null)[][] {
  return [
    [...header],
    ...rows.map((row) => [row.code, row.revision, row.name, row.style?.code ?? words.shared, row.languages.join(' '), row.makerName, words.status(row), mmWords(row.widthMm), mmWords(row.heightMm), row.problems.length, row.updatedAt.slice(0, 10)]),
  ]
}

/** A newer draft of the same code (a code has one draft at a time): its revision, else null. */
export function draftRevisionOf(detail: Pick<LabelDetail, 'revisions' | 'id'>): number | null {
  return detail.revisions.find((entry) => entry.status === 'DRAFT' && entry.id !== detail.id)?.revision ?? null
}

/** The newest revision of the code. */
export const newestRevision = (detail: Pick<LabelDetail, 'revisions' | 'revision'>): number => Math.max(detail.revision, ...detail.revisions.map((entry) => entry.revision))

// ---- the builder's draft ------------------------------------------------------------------------------------------------------

export interface FibreDraft {
  fibre: string
  percent: string
}
export interface PartDraft {
  part: string
  fibres: FibreDraft[]
}
export interface CareDraft {
  symbol: string
  /** Text per printed language; empty: the symbol only. */
  text: Record<string, string>
}

/** What the builder's form holds while a draft is edited (strings as typed; '' clears an optional field). */
export interface LabelDraft {
  name: string
  languages: string[]
  makerName: string
  makerAddress: string
  importerName: string
  importerAddress: string
  composition: PartDraft[]
  animalOriginPhrase: boolean
  animalOriginTexts: Record<string, string>
  care: CareDraft[]
  preset: LayoutPreset
  fields: LabelField[]
  manufactureDate: ManufactureDateFormat
  notifiedBodyNumber: string
  widthMm: string
  heightMm: string
}

/**
 * owr-s4-31 (honest UI; found by the browser flow's stage 03 on GitHub, run 46767739608: a re-read of the label started 2 ms before
 * "Add a part" answered after it, and the new part was gone). What the page does when a read of the label answers — the first read,
 * a live hint, the stream coming back, or the shell's fallback poll while the stream is down (every few seconds: it wiped an unsaved
 * change on each tick). `base` = the label the page shows, `draft` + `depthDirty` = what the person has not saved yet:
 *   apply        nothing unsaved (or nothing shown yet): the answer is the page, as before;
 *   keep         an unsaved change and the label did not change on the server (the same version): the person's change stays, silently;
 *   keepChanged  an unsaved change and someone else changed the label: the change stays and the band says so, with Reload.
 * A reload the person asks for (Reload, or a save the server refused as moved) always applies.
 */
export type AfterRead = 'apply' | 'keep' | 'keepChanged'
export function afterRead(base: LabelTemplate | null, draft: LabelDraft | null, depthDirty: boolean, answer: Pick<LabelTemplate, 'version'>): AfterRead {
  if (base === null || !(isDirty(base, draft) || depthDirty)) return 'apply'
  return answer.version === base.version ? 'keep' : 'keepChanged'
}

export function draftOf(template: LabelTemplate): LabelDraft {
  return {
    name: template.name,
    languages: [...template.languages],
    makerName: template.makerName,
    makerAddress: template.makerAddress,
    importerName: template.importerName ?? '',
    importerAddress: template.importerAddress ?? '',
    composition: template.composition.map((part) => ({ part: part.part, fibres: part.fibres.map((fibre) => ({ ...fibre })) })),
    animalOriginPhrase: template.animalOriginPhrase,
    animalOriginTexts: { ...template.layout.texts.animalOrigin },
    care: template.care.map((entry) => ({ symbol: entry.symbol, text: { ...(entry.text ?? {}) } })),
    preset: template.layout.preset,
    fields: [...template.layout.fields],
    manufactureDate: template.layout.manufactureDate,
    notifiedBodyNumber: template.layout.notifiedBodyNumber ?? '',
    widthMm: mmWords(template.widthMm),
    heightMm: mmWords(template.heightMm),
  }
}

const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim())

/** The decimal comma people type ("50,5") as the API's point. */
export const mmTyped = (value: string): string => value.trim().replace(',', '.')

const textsOf = (texts: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(texts).flatMap(([language, text]) => (text.trim() ? [[language, text.trim()]] : [])))

/** The draft as the API's content (what Save sends when it changed, and what the browser renders). */
export function contentOf(draft: LabelDraft): Pick<LabelTemplate, 'name' | 'languages' | 'makerName' | 'makerAddress' | 'importerName' | 'importerAddress' | 'composition' | 'animalOriginPhrase' | 'care' | 'layout' | 'widthMm' | 'heightMm'> {
  const layout: LabelLayout = {
    preset: draft.preset,
    fields: [...draft.fields],
    notifiedBodyNumber: orNull(draft.notifiedBodyNumber),
    manufactureDate: draft.manufactureDate,
    texts: { animalOrigin: textsOf(draft.animalOriginTexts) },
  }
  return {
    name: draft.name.trim(),
    languages: [...draft.languages],
    makerName: draft.makerName.trim(),
    makerAddress: draft.makerAddress.trim(),
    importerName: orNull(draft.importerName),
    importerAddress: orNull(draft.importerAddress),
    composition: draft.composition.map((part) => ({ part: part.part.trim(), fibres: part.fibres.map((fibre) => ({ fibre: fibre.fibre.trim(), percent: fibre.percent.trim().replace(',', '.') })) })),
    animalOriginPhrase: draft.animalOriginPhrase,
    care: draft.care.map((entry) => {
      const text = textsOf(entry.text)
      return Object.keys(text).length > 0 ? { symbol: entry.symbol, text } : { symbol: entry.symbol }
    }),
    layout,
    widthMm: mmTyped(draft.widthMm),
    heightMm: mmTyped(draft.heightMm),
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** What Save sends: only the fields that changed (a millimetre written "50" or "50.00" is the same size). */
export function patchOf(template: LabelTemplate, draft: LabelDraft): ContentPatch {
  const next = contentOf(draft)
  const now = contentOf(draftOf(template))
  const patch: ContentPatch = {}
  for (const key of Object.keys(next) as (keyof typeof next)[]) {
    if (!same(next[key], now[key])) (patch as Record<string, unknown>)[key] = next[key]
  }
  return patch
}

export const isDirty = (template: LabelTemplate, draft: LabelDraft | null): boolean => draft !== null && Object.keys(patchOf(template, draft)).length > 0

/** The draft as the domain's renderer reads a template (B-W2b-270: with its kind, GPSR contact and QR target). */
export function factsOf(template: LabelTemplate, draft: LabelDraft, marking: MarkingDraft | null = null): LabelTemplateFacts {
  const content = contentOf(draft)
  return {
    id: template.id,
    code: template.code,
    revision: template.revision,
    status: template.status,
    styleId: template.styleId,
    companyId: template.companyId,
    storedProblems: [],
    makerPartyId: template.makerPartyId,
    ...(content as Omit<LabelContent, 'makerPartyId'>),
    kind: marking?.kind ?? template.kind,
    gpsrContact: marking ? marking.gpsrContact.trim() || null : template.gpsrContact,
    qrTarget: marking?.qrTarget ?? template.qrTarget,
  }
}

/** The server's cell values as the renderer's (a SAMPLE: no batch or serial, no date of manufacture). */
export function valuesOf(values: CellValues): LabelValues {
  return {
    style: { ...values.style, productType: values.style.productType as ProductType, ppeCategory: values.style.ppeCategory as PpeCategory },
    colourway: values.colourway,
    size: values.size,
    certificate: values.certificate,
    identification: { kind: values.identification.kind, value: null, recordType: null, recordId: null, reference: null },
    manufactured: null,
    date: values.date,
    sample: true,
    marketLanguages: values.marketLanguages,
  }
}

/**
 * The draft rendered in the browser, as it is typed: factory-domain's renderLabel with the values the server rendered the
 * cell with (the API's PG test holds that the two agree for saved content). Null without those values.
 */
export function localRender(template: LabelTemplate, draft: LabelDraft, values: CellValues | null, extra: { marking?: MarkingDraft | null; qr?: LabelQr | null } = {}): Rendered | null {
  if (!values) return null
  const label = renderLabel(factsOf(template, draft, extra.marking ?? null), { ...valuesOf(values), qr: extra.qr ?? null })
  return JSON.parse(JSON.stringify(label)) as Rendered
}

/** B-W2b-270: the QR the server drew (the preview's values carry none): its address, else a batch QR known at print. */
export function qrOfLabel(label: Rendered | null): LabelQr | null {
  const block = label?.blocks.find((entry) => entry.field === 'qr')
  if (!block) return null
  if (!block.value) return { kind: 'BATCH', address: null, printed: null, recordType: null, recordId: null, reference: null }
  return { kind: block.source.kind === 'WORK_ORDER' ? 'BATCH' : 'STYLE', address: block.value, printed: block.lines.map((line) => line.text).join('') || null, recordType: block.source.recordType, recordId: block.source.recordId, reference: null }
}

/** What would keep the draft from ACTIVE as typed (the API's own activation check, run on this page). */
export function localActivation(template: LabelTemplate, draft: LabelDraft, values: CellValues | null, today: string, marking: MarkingDraft | null = null): LabelIssue[] {
  const style = template.styleId && values && values.style.id === template.styleId ? valuesOf(values).style : null
  if (template.styleId && !style) return template.problems
  return activationProblems(factsOf(template, draft, marking), style ? { ...style, companyId: values!.style.companyId } : null, today).map((issue) => ({ ...issue }))
}

// ---- printed fields and their order ---------------------------------------------------------------------------------------------

/** Whether the label's style is PPE (a shared label is checked as a PPE garment's). */
export const isPpeLabel = (template: Pick<LabelTemplate, 'style'>): boolean => (template.style ? template.style.ppeCategory !== 'NOT_PPE' : true)

/** The fields the draft prints, in order (the layout's first, then the others it prints). */
export function printedOrder(draft: LabelDraft, ppe: boolean): LabelField[] {
  const content = contentOf(draft)
  return printedFields({ layout: content.layout, importerName: content.importerName, composition: content.composition, animalOriginPhrase: content.animalOriginPhrase, care: content.care }, ppe)
}

/** Moves a printed field one place up or down: the layout then lists the whole printed order. */
export function moveField(draft: LabelDraft, ppe: boolean, field: LabelField, step: -1 | 1): LabelField[] {
  const order = printedOrder(draft, ppe)
  const at = order.indexOf(field)
  const to = at + step
  if (at < 0 || to < 0 || to >= order.length) return draft.fields
  const next = [...order]
  next[at] = order[to]!
  next[to] = field
  return next
}

/** The fields printed only when the layout lists them (the class in words, the colourway; body measures off PPE). */
export function optionalFields(ppe: boolean): LabelField[] {
  return ppe ? [...LISTED_ONLY_FIELDS] : [...LISTED_ONLY_FIELDS.filter((field) => field !== 'class'), 'bodyMeasures']
}

export function toggleField(draft: LabelDraft, field: LabelField, on: boolean): LabelField[] {
  const listed = draft.fields.filter((entry) => entry !== field)
  return on ? [...listed, field] : listed
}

/** Care symbols of one kind (ISO 3758), for the builder's choice per kind. */
export function careChoices(category: CareCategory): { code: string; words: string; mark: string }[] {
  return Object.entries(CARE_SYMBOLS)
    .filter(([, symbol]) => symbol.category === category)
    .map(([code, symbol]) => ({ code, words: symbol.words, mark: symbol.mark }))
}

export const CARE_KINDS: readonly CareCategory[] = CARE_CATEGORIES

/** The draft's care symbol of a kind, or null. */
export const careOfKind = (draft: LabelDraft, category: CareCategory): CareDraft | null => draft.care.find((entry) => CARE_SYMBOLS[entry.symbol]?.category === category) ?? null

/** Sets (or clears, symbol null) the care symbol of a kind: one per kind, in the kinds' order. */
export function setCare(draft: LabelDraft, category: CareCategory, symbol: string | null): CareDraft[] {
  const kept = draft.care.filter((entry) => CARE_SYMBOLS[entry.symbol]?.category !== category)
  const before = careOfKind(draft, category)
  const next = symbol ? [...kept, { symbol, text: before?.text ?? {} }] : kept
  const order = new Map(CARE_CATEGORIES.map((entry, index) => [entry, index]))
  return next.sort((a, b) => (order.get(CARE_SYMBOLS[a.symbol]?.category ?? 'WASH') ?? 0) - (order.get(CARE_SYMBOLS[b.symbol]?.category ?? 'WASH') ?? 0))
}

/** The fibres of a part as a person reads their sum ("80 + 20 = 100 %"): null when a share is not a number. */
export function partSum(part: PartDraft): number | null {
  let sum = 0
  for (const fibre of part.fibres) {
    const value = Number(fibre.percent.trim().replace(',', '.'))
    if (fibre.percent.trim() === '' || !Number.isFinite(value)) return null
    sum += value
  }
  return Math.round(sum * 100) / 100
}

/** Language codes typed or pasted ("de, fr IT") as the label's list: lower case, unique, at most 8. */
export function languagesTyped(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((entry) => entry.trim().toLowerCase()).filter((entry) => entry !== ''))].slice(0, 8)
}

// ---- the rendered label as the DS sheet --------------------------------------------------------------------------------------------

/** A stand-in mark on the sheet: what it stands for, drawn as words in a dashed box (never the artwork). */
export interface StandIn {
  /** B-W2b-270: 'qr' — a batch QR whose address is known only at print (a box, never a made-up code). */
  kind: 'ce' | 'pictogram' | 'care' | 'qr'
  /** The care symbol's stand-in letters ("W40"), the pictogram's standard and class, the CE's notified body. */
  text: string
  /** The words a screen reader reads (the care symbol's meaning; the stand-in words for the rest). */
  words: string
}

export interface Sheet {
  layout: SheetLayout
  /** The stand-ins by mark id (renderMark draws them). */
  marks: Record<string, StandIn>
}

const mm = (hundredths: number): number => Math.round(hundredths) / 100

/**
 * The rendered blocks as the DS LabelPreview's layout, to scale: the SAMPLE banner first, then each field's drawn element
 * (the CE mark, the pictogram, the care symbols: stand-ins named as such; the batch or serial as Code 128 bars when there
 * is a value) and its printed lines, as the printer wraps them.
 */
export function sheetOf(label: Rendered, widthMm: number, heightMm: number, words: { name: string; ce: string; pictogram: (standard: string, ppeClass: string) => string; care: (symbolWords: string) => string; test?: string | null; qr?: string }): Sheet {
  const preset = LAYOUT_PRESETS[label.preset]
  const blocks: LabelBlock[] = []
  const marks: Record<string, StandIn> = {}
  if (words.test) blocks.push({ kind: 'text', text: words.test, size: 'sm', bold: true, align: 'center' })
  for (const line of label.banner) blocks.push({ kind: 'text', text: line, size: 'sm', bold: true, align: 'center' })
  if (label.banner.length > 0 || words.test) blocks.push({ kind: 'rule' })
  for (const block of label.blocks) {
    const graphic = block.graphic
    if (graphic?.kind === 'CE') {
      const id = `ce:${blocks.length}`
      marks[id] = { kind: 'ce', text: graphic.notifiedBodyNumber ?? '', words: words.ce }
      blocks.push({ kind: 'row', blocks: [{ kind: 'mark', id, label: words.ce, sizeMm: mm(preset.ce) }, ...(graphic.notifiedBodyNumber ? [{ kind: 'text' as const, text: graphic.notifiedBodyNumber, size: 'md' as const, bold: true }] : [])] })
    } else if (graphic?.kind === 'PICTOGRAM') {
      const id = `pictogram:${blocks.length}`
      const said = words.pictogram(graphic.standardCode ?? '', graphic.ppeClass ?? '')
      marks[id] = { kind: 'pictogram', text: [graphic.standardCode, graphic.ppeClass].filter(Boolean).join(' '), words: said }
      blocks.push({ kind: 'row', blocks: [{ kind: 'mark', id, label: said, sizeMm: mm(preset.pictogram) }, ...(graphic.ppeClass ? [{ kind: 'text' as const, text: graphic.ppeClass, size: 'xl' as const, bold: true }] : [])] })
    } else if (graphic?.kind === 'CARE' && graphic.symbols.length > 0) {
      blocks.push({
        kind: 'row',
        blocks: graphic.symbols.map((symbol, index) => {
          const id = `care:${blocks.length}:${index}`
          marks[id] = { kind: 'care', text: symbol.mark, words: words.care(symbol.words) }
          return { kind: 'mark' as const, id, label: words.care(symbol.words), sizeMm: mm(preset.care) }
        }),
      })
    } else if (graphic?.kind === 'BARCODE' && graphic.value) {
      blocks.push({ kind: 'barcode', value: graphic.value, heightMm: mm(preset.barcode) * 0.6, showText: false })
    } else if (block.field === 'qr') {
      // B-W2b-253: the QR block has no graphic entry; its address is `value` (drawn as a QR), none yet: a box (B-W2b-270).
      if (block.value) blocks.push({ kind: 'qr', value: block.value, sizeMm: mm(preset.qr) })
      else {
        const id = `qr:${blocks.length}`
        marks[id] = { kind: 'qr', text: 'QR', words: words.qr ?? 'QR' }
        blocks.push({ kind: 'mark', id, label: words.qr ?? 'QR', sizeMm: mm(preset.qr) })
      }
    }
    for (const line of block.lines) blocks.push({ kind: 'text', text: line.text, size: 'sm', bold: block.field === 'model' || block.field === 'size' })
  }
  return { layout: { name: words.name, widthMm, heightMm, paddingMm: mm(preset.margin), blocks }, marks }
}

/** A size written "50" or "50.5" as a number for the sheet; the defaults when it is not readable. */
export function sheetSize(value: string, fallback: number): number {
  const number = Number(mmTyped(value))
  return Number.isFinite(number) && number >= 20 && number <= 300 ? number : fallback
}

// ---- the rule checks in our words ------------------------------------------------------------------------------------------------

export const CHECK_FAMILIES = ['name', 'languages', 'maker', 'importer', 'composition', 'animalOrigin', 'care', 'notifiedBody', 'layout', 'size', 'style', 'certificate', 'class', 'bodyMeasures', 'batch', 'status', 'other'] as const
export type CheckFamily = (typeof CHECK_FAMILIES)[number]

/** Which part of the label a problem is about, by its path (the field the line points to). */
export function familyOf(path: string): CheckFamily {
  const head = path.replace(/^body\//, '')
  if (head === 'name') return 'name'
  if (head.startsWith('languages')) return 'languages'
  if (head.startsWith('maker')) return 'maker'
  if (head.startsWith('importer')) return 'importer'
  if (head.startsWith('composition')) return 'composition'
  if (head.startsWith('layout/texts/animalOrigin')) return 'animalOrigin'
  if (head.startsWith('care')) return 'care'
  if (head === 'layout/notifiedBodyNumber') return 'notifiedBody'
  if (head.startsWith('layout')) return 'layout'
  if (head === 'widthMm' || head === 'heightMm') return 'size'
  if (head.startsWith('style')) return 'style'
  if (head === 'certificate') return 'certificate'
  if (head === 'pictogram') return 'class'
  if (head === 'bodyMeasures') return 'bodyMeasures'
  if (head === 'batchOrSerial') return 'batch'
  if (head === 'status') return 'status'
  return 'other'
}

/** The builder's section a family points to (an anchor on the page), or null when it is about another record. */
export function sectionOf(family: CheckFamily): string | null {
  switch (family) {
    case 'name':
    case 'languages':
      return 'lb-sec-general'
    case 'maker':
    case 'importer':
      return 'lb-sec-maker'
    case 'composition':
    case 'animalOrigin':
      return 'lb-sec-composition'
    case 'care':
      return 'lb-sec-care'
    case 'notifiedBody':
    case 'layout':
    case 'size':
      return 'lb-sec-layout'
    default:
      return null
  }
}

export interface CheckRow {
  id: string
  family: CheckFamily
  /** The API's sentence (English, the domain's words): data shown under our words. */
  message: string
  section: string | null
  blocking: boolean
}

/** Problems (they stop the activation) then warnings (noted), each with its family and where to fix it. */
export function checkRows(problems: readonly LabelIssue[], warnings: readonly LabelIssue[]): CheckRow[] {
  const row = (issue: LabelIssue, index: number, blocking: boolean): CheckRow => {
    const family = familyOf(issue.path)
    return { id: `${blocking ? 'p' : 'w'}${index}:${issue.path}`, family, message: issue.message, section: sectionOf(family), blocking }
  }
  return [...problems.map((issue, index) => row(issue, index, true)), ...warnings.map((issue, index) => row(issue, index, false))]
}

/** The families every PPE label is checked for, in the builder's order: a family without a problem shows as passed. */
export const PASSED_FAMILIES: readonly CheckFamily[] = ['name', 'languages', 'maker', 'importer', 'composition', 'animalOrigin', 'care', 'notifiedBody', 'size', 'style']

// ---- held reasons ------------------------------------------------------------------------------------------------------------------

export interface Held {
  key: string
  params?: Record<string, string | number>
}

export function activateHeld(detail: LabelDetail, can: LabelsCan, problems: number, dirty: boolean): Held | null {
  if (!can.manage) return { key: 'held.noManage' }
  if (detail.status !== 'DRAFT') return { key: 'held.notDraft' }
  if (dirty) return { key: 'held.unsaved' }
  if (problems > 0) return { key: 'held.problems', params: { count: problems } }
  return null
}

export function reviseHeld(detail: LabelDetail, can: LabelsCan): Held | null {
  if (!can.manage) return { key: 'held.noManage' }
  const draft = draftRevisionOf(detail)
  if (draft !== null) return { key: 'held.draftExists', params: { revision: draft } }
  if (detail.status === 'DRAFT') return { key: 'held.isDraft' }
  return null
}

export function retireHeld(detail: LabelDetail, can: LabelsCan): Held | null {
  if (!can.manage) return { key: 'held.noManage' }
  if (detail.status === 'RETIRED') return { key: 'held.retired' }
  return null
}

export function testPrintHeld(can: LabelsCan, printers: readonly unknown[] | null): Held | null {
  if (!can.manage) return { key: 'held.noManage' }
  if (!can.printLabels) return { key: 'held.noPrint' }
  if (printers !== null && printers.length === 0) return { key: 'held.noPrinter' }
  return null
}

export function saveHeld(can: LabelsCan, dirty: boolean, busy: boolean): Held | null {
  if (!can.manage) return { key: 'held.noManage' }
  if (busy) return { key: 'held.busy' }
  if (!dirty) return { key: 'held.nothing' }
  return null
}

// ---- the new-label dialog ----------------------------------------------------------------------------------------------------------

export interface NewLabelDraft {
  /** A style's own label, or shared by several styles (then the code is typed). */
  kind: 'style' | 'shared'
  style: { id: string; code: string; name: string } | null
  code: string
  /** Start from another label's content (any revision), or the defaults. */
  fromTemplateId: string | null
  languages: string[]
  widthMm: string
  heightMm: string
}

export const NEW_LABEL: NewLabelDraft = { kind: 'style', style: null, code: '', fromTemplateId: null, languages: ['it', 'en'], widthMm: '50', heightMm: '80' }

/**
 * owr-s4-37 (S5's look16: "Shared by several styles" was refused for want of a name, and the window has no name field — the design lb-new
 * draws none: kind, style or shared, start from, languages, size): what Create sends. The server names a style's label after its style
 * and a label started from another after that one; a shared label started from the defaults has no name, so it is named after its code
 * here ("Shared label LBL-…", in the person's words) — changed in its builder like any name. Never a name the person did not see coming:
 * the code hint says it.
 */
export function newLabelInputOf(draft: NewLabelDraft, sharedName: (code: string) => string): { code?: string; styleId: string | null; fromTemplateId?: string; name?: string; languages: string[]; widthMm: string; heightMm: string } {
  const code = draft.code.trim().toUpperCase()
  return {
    ...(code ? { code } : {}),
    styleId: draft.kind === 'style' ? (draft.style?.id ?? null) : null,
    ...(draft.fromTemplateId ? { fromTemplateId: draft.fromTemplateId } : {}),
    ...(draft.kind === 'shared' && !draft.fromTemplateId && code ? { name: sharedName(code) } : {}),
    languages: draft.languages,
    widthMm: mmTyped(draft.widthMm),
    heightMm: mmTyped(draft.heightMm),
  }
}

/** A refused Create in the window's words: a code taken, a name the label still needs, anything else invalid, no right, failed. */
export function newLabelProblemOf(error: unknown): string {
  if (!isApiError(error)) return 'new.problem.failed'
  if (error.kind === 'conflict') return 'new.problem.taken'
  if (error.kind === 'invalid' && error.issues.some((issue) => issuePath(issue).split(/[./]/).includes('name'))) return 'problem.name'
  if (error.kind === 'invalid') return 'new.problem.invalid'
  if (error.kind === 'forbidden') return 'new.problem.forbidden'
  return 'new.problem.failed'
}

const LABEL_CODE = /^[A-Z0-9](?:[A-Z0-9._-]{0,30}[A-Z0-9])?$/

export function newLabelHeld(draft: NewLabelDraft, can: LabelsCan, busy: boolean): Held | null {
  if (!can.manage) return { key: 'held.noManage' }
  if (draft.kind === 'style' && !draft.style) return { key: 'held.pickStyle' }
  if (draft.kind === 'shared' && !LABEL_CODE.test(draft.code.trim().toUpperCase())) return { key: 'held.code' }
  if (draft.kind === 'style' && draft.code.trim() !== '' && !LABEL_CODE.test(draft.code.trim().toUpperCase())) return { key: 'held.code' }
  if (draft.languages.length === 0) return { key: 'held.languages' }
  const width = Number(mmTyped(draft.widthMm))
  const height = Number(mmTyped(draft.heightMm))
  if (!(width >= 20 && width <= 150) || !(height >= 20 && height <= 300)) return { key: 'held.size' }
  if (busy) return { key: 'held.busy' }
  return null
}

// ---- print jobs ------------------------------------------------------------------------------------------------------------------

/** A print job as the DS sheet's print state (words from the screen's catalogue). */
export function printStateOf(job: PrintJob, words: (status: PrintJob['status']) => string, detail: string | undefined): LabelPrintState {
  return { status: job.status.toLowerCase() as LabelPrintState['status'], label: words(job.status), detail }
}

/** Keep asking about a job until it is printed or failed. */
export const jobSettled = (job: PrintJob | null): boolean => job !== null && (job.status === 'PRINTED' || job.status === 'FAILED')

// ---- PPE words -------------------------------------------------------------------------------------------------------------------

/** The style's classification as the label marks it ("EN 17092-3:2020 · AA"). */
export function classWords(style: LabelTemplate['style']): string | null {
  if (!style) return null
  if (style.ppeCategory === 'NOT_PPE') return null
  const facts = classificationOf({ id: style.id, code: style.code, productType: 'JACKET', ppeCategory: style.ppeCategory as PpeCategory, ppeStandard: style.ppeStandard, ppeClass: style.ppeClass, brandPartyId: null })
  return [style.ppeStandard, facts.ppeClass ?? facts.partClass].filter(Boolean).join(' · ') || null
}
