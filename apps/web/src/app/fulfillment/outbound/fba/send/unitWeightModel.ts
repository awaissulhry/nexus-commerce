/**
 * Outbound › FBA — a unit weight Nexus does not know (easy send, slice 8). Pure and tested.
 *
 * Loose units need their weight to fill the boxes. The window shows ONE field for all the SKUs that miss it (two when
 * Amazon suggests two weights), filled with Amazon's own number and where it comes from. "Get Amazon's price" first saves
 * what is shown on the products (PATCH /api/products/bulk), then sends: no extra press, and it is never asked again.
 * A missing size is only a warning; a size shown here is saved with the weight.
 */
import {
  storedCm, storedKg, unitFactChanges, COMPANY_ADDRESS_FIELDS, type FbaAddressField, type FbaSendDraft, type FbaSendLine, type FbaSendSummary, type FbaUnitFactChange,
  type FbaUnitSizeFact, type FbaUnitWeightFact,
} from '@nexus/shared/fba-send'

import { crossLinkHref } from '@/app/fulfillment/_area/links'
import { errorSentence, parseSide } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'

export const WEIGHT_COPY = {
  title: 'Unit weight',
  text: 'The boxes are counted with it. It is saved on the product, so it is asked once.',
  asking: 'Asking your Amazon listing…',
  split: 'A weight for each SKU',
  stored: (words: string) => `Stored on the product: ${words}`,
  sides: { lengthCm: 'Length', widthCm: 'Width', heightCm: 'Height' },
  sizeOptional: 'The size is optional. Without it the boxes are counted by weight only: they may be too full.',
  notSaved: 'The unit weight was not saved, so Amazon was not asked',
} as const

type Lines = Readonly<Record<string, FbaSendLine>>
export type Side = 'lengthCm' | 'widthCm' | 'heightCm'
export type TypedKey = 'kg' | Side
/** What was typed, by product and field: a regrouped field keeps it. */
export type TypedFacts = Readonly<Record<string, Partial<Record<TypedKey, string>>>>
export interface UnitFact { kg: number; size: { lengthCm: number; widthCm: number; heightCm: number } | null }

export interface WeightField {
  id: string
  label: string
  productIds: string[]
  skus: string[]
  suggestion: FbaUnitWeightFact | null
  /** Amazon's size, when every SKU of the field has the same one. */
  size: FbaUnitSizeFact | null
  /** The product's weight without a readable unit, as stored. */
  unclear: string | null
}

const n0 = (n: number) => `${n} ${n === 1 ? 'SKU' : 'SKUs'}`
const sizeKey = (x: FbaUnitSizeFact | null) => (x ? `${x.lengthCm}×${x.widthCm}×${x.heightCm}` : '')
const missingOf = (draft: Pick<FbaSendDraft, 'skus'>, lines: Lines) => draft.skus.filter((s) => (lines[s.productId]?.looseUnits ?? 0) > 0 && !((s.unitWeightKg ?? 0) > 0))

/** The fields to show: one for every SKU without any number, one more per weight Amazon suggests; `split` = one a SKU. */
export function weightFields(draft: Pick<FbaSendDraft, 'skus'>, lines: Lines, split: boolean): WeightField[] {
  const groups = new Map<string, WeightField>()
  for (const s of missingOf(draft, lines)) {
    const f = s.unitFacts
    const unclear = f?.weightUnclear ?? null
    const suggestion = unclear ? null : f?.weight ?? null
    const size = f?.size ?? null
    const id = split ? s.productId : suggestion ? `${suggestion.kg}|${suggestion.source}|${suggestion.words}|${sizeKey(size)}` : `none|${unclear ?? ''}`
    const group = groups.get(id)
    if (!group) { groups.set(id, { id, label: '', productIds: [s.productId], skus: [s.sku], suggestion, size, unclear }); continue }
    group.productIds.push(s.productId)
    group.skus.push(s.sku)
    if (sizeKey(group.size) !== sizeKey(size)) group.size = null
  }
  const all = [...groups.values()]
  return all.map((g) => ({
    ...g,
    label: `Unit weight · ${g.skus.length === 1 ? g.skus[0] : all.length === 1 ? `same for all ${n0(g.skus.length)}` : g.skus.join(', ')}`,
  }))
}

/** What the field shows: the typed text, else the suggestion, else nothing. */
export function fieldText(field: WeightField, typed: TypedFacts, key: TypedKey): string {
  const own = typed[field.productIds[0]]?.[key]
  if (own !== undefined) return own
  const known = key === 'kg' ? storedKg(field.suggestion?.kg) : storedCm(field.size?.[key])
  return known === null ? '' : String(known)
}

export function typeWeight(typed: TypedFacts, field: WeightField, key: TypedKey, text: string): TypedFacts {
  return { ...typed, ...Object.fromEntries(field.productIds.map((id) => [id, { ...typed[id], [key]: text }])) }
}

/** What stands under the weight and the size: where the number comes from, or what is wrong with it. */
export function weightNotes(field: WeightField, typed: TypedFacts, asking: boolean): { weight: string | null; error: string | null; size: string } {
  const text = fieldText(field, typed, 'kg')
  const s = field.suggestion
  const untouched = (keys: readonly TypedKey[]) => keys.every((k) => typed[field.productIds[0]]?.[k] === undefined)
  return {
    error: text.trim() !== '' && storedKg(parseSide(text)) === null ? 'A weight in kg, more than 0' : null,
    weight: field.unclear ? WEIGHT_COPY.stored(field.unclear)
      : s ? (untouched(['kg']) ? s.words : `Amazon says ${storedKg(s.kg)} kg`)
        : asking ? WEIGHT_COPY.asking : null,
    size: field.size && untouched(['lengthCm', 'widthCm', 'heightCm']) ? field.size.words : WEIGHT_COPY.sizeOptional,
  }
}

function factOf(field: WeightField, typed: TypedFacts): UnitFact | null {
  const kg = storedKg(parseSide(fieldText(field, typed, 'kg')))
  if (kg === null) return null
  const [lengthCm, widthCm, heightCm] = (['lengthCm', 'widthCm', 'heightCm'] as const).map((k) => storedCm(parseSide(fieldText(field, typed, k))))
  return { kg, size: lengthCm !== null && widthCm !== null && heightCm !== null ? { lengthCm, widthCm, heightCm } : null }
}

/** The weight (and size) on screen per product: what the press saves. A field without a weight gives nothing. */
export function shownFacts(fields: readonly WeightField[], typed: TypedFacts): Map<string, UnitFact> {
  return new Map(fields.flatMap((f) => { const fact = factOf(f, typed); return fact ? f.productIds.map((id) => [id, fact] as const) : [] }))
}

/** The draft as it is once the shown weights are saved: the boxes on screen are counted with them. */
export function withFacts(draft: FbaSendDraft, values: ReadonlyMap<string, UnitFact>): FbaSendDraft {
  if (values.size === 0) return draft
  return { ...draft, skus: draft.skus.map((s) => { const v = values.get(s.productId); return v ? { ...s, unitWeightKg: v.kg, unit: v.size ?? s.unit } : s }) }
}

/** Why the send is held: in the field's own words while a weight is missing, else the shared reason. */
export function weightHeld(summary: Pick<FbaSendSummary, 'held' | 'problems'>, fields: readonly WeightField[], typed: TypedFacts, blocked: string | null, asking: boolean): string | null {
  if (summary.problems.find((p) => p.blocking)?.code !== 'NO_UNIT_WEIGHT') return summary.held
  const have = shownFacts(fields, typed)
  const missing = fields.flatMap((f) => f.productIds).filter((id) => !have.has(id)).length
  if (missing === 0) return summary.held
  if (blocked) return `The unit weight of ${n0(missing)} is missing. ${blocked}`
  return `Type the unit weight of ${n0(missing)}${asking ? ', or wait: Nexus is asking your Amazon listing' : ''}`
}

/** The SKUs to ask the Amazon listing about: no weight, nothing suggested, nothing stored to show, and someone who may save it. */
export function askListingFor(draft: Pick<FbaSendDraft, 'skus' | 'unitFactsBlocked'>, lines: Lines): string[] {
  if (draft.unitFactsBlocked) return []
  return missingOf(draft, lines).filter((s) => s.unitFacts && !s.unitFacts.weight && !s.unitFacts.weightUnclear).map((s) => s.productId)
}

/** Only the weights and sizes of a second read: the numbers the person is working with stay. */
export function takeFacts(draft: FbaSendDraft, read: Pick<FbaSendDraft, 'skus'>): FbaSendDraft {
  const facts = new Map(read.skus.map((s) => [s.productId, s.unitFacts]))
  return { ...draft, skus: draft.skus.map((s) => ({ ...s, unitFacts: facts.get(s.productId) ?? s.unitFacts })) }
}

/** The draft read again without the listing: what the listing said before stays, unless this read knows a weight itself. */
export function carryFacts(next: FbaSendDraft, was: Pick<FbaSendDraft, 'skus'>): FbaSendDraft {
  const before = new Map(was.skus.map((s) => [s.productId, s.unitFacts]))
  return { ...next, skus: next.skus.map((s) => (s.unitFacts && !s.unitFacts.weight && !s.unitFacts.weightUnclear ? { ...s, unitFacts: before.get(s.productId) ?? s.unitFacts } : s)) }
}

/** Said before the press: "Saves 1.9 kg as the unit weight of 4 SKUs." */
export function saveWords(fields: readonly WeightField[], typed: TypedFacts): string | null {
  const known = fields.flatMap((f) => { const fact = factOf(f, typed); return fact ? [{ f, fact }] : [] })
  if (known.length === 0) return null
  const size = (u: UnitFact) => (u.size ? ` (${u.size.lengthCm} × ${u.size.widthCm} × ${u.size.heightCm} cm)` : '')
  const count = known.reduce((sum, k) => sum + k.f.skus.length, 0)
  if (known.length === 1) return `Saves ${known[0].fact.kg} kg${size(known[0].fact)} as the unit weight of ${known[0].f.skus.length === 1 ? known[0].f.skus[0] : n0(count)}.`
  return `Saves the unit weight of ${n0(count)}: ${known.map((k) => `${k.fact.kg} kg for ${k.f.skus.join(', ')}${size(k.fact)}`).join(', ')}.`
}

/* What was typed waits here for its draft: closing the window, or a reload, loses nothing. */
const KEPT = 'fba-send-weight:'
export function keepTyped(planId: string, typed: TypedFacts): void {
  try {
    if (Object.keys(typed).length) sessionStorage.setItem(`${KEPT}${planId}`, JSON.stringify(typed))
    else sessionStorage.removeItem(`${KEPT}${planId}`)
  } catch { /* no storage: the window itself still holds it */ }
}
export function keptTyped(planId: string): TypedFacts {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(`${KEPT}${planId}`) ?? '{}')
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? (kept as TypedFacts) : {}
  } catch { return {} }
}

/** The most changes one PATCH /api/products/bulk takes. */
const MAX_CHANGES = 1000

/** Saves them on the products; null = saved, else why not (then nothing is sent to Amazon). */
export async function saveWeights(values: ReadonlyMap<string, UnitFact>, baseUrl: string, doFetch: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<string | null> {
  const requests: FbaUnitFactChange[][] = [[]]
  for (const [id, v] of values) {
    const mine = unitFactChanges([id], { weightKg: v.kg, size: v.size })
    if (requests[requests.length - 1].length + mine.length > MAX_CHANGES) requests.push([])
    requests[requests.length - 1].push(...mine)
  }
  for (const changes of requests) {
    if (changes.length === 0) continue
    let res: Response
    try {
      res = await doFetch(`${baseUrl}/api/products/bulk`, { method: 'PATCH', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes }) })
    } catch { return 'The server did not answer. Try again: the same weight can be saved twice.' }
    const body = (await res.json().catch(() => null)) as { errors?: Array<{ error?: string }>; updated?: number; unchanged?: number } | null
    const refused = Array.isArray(body?.errors) ? body.errors[0]?.error : undefined
    if (refused) return refused
    if (!res.ok) return errorSentence(body, res.status, 'The products were not changed')
    // `unchanged` = the server compared and the weight was right already; without it a zero is a silent drop.
    if (body?.updated === 0 && typeof body.unchanged !== 'number') return 'The server changed nothing'
  }
  return null
}

/** An address that is not complete: the setting that holds the missing part. */
export function addressLinks(missing: readonly FbaAddressField[]): Array<{ href: string; label: string }> {
  const company = missing.filter((f) => COMPANY_ADDRESS_FIELDS.includes(f)).length
  return [
    ...(missing.length > company ? [{ href: crossLinkHref('stockLocations'), label: 'Open Locations' }] : []),
    ...(company > 0 ? [{ href: '/settings/company', label: 'Open Settings › Company' }] : []),
  ]
}
