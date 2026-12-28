/**
 * PES.7 — reading the product event log. Pure, tested.
 *
 * Rules:
 *   - No code reaches the screen: an event is a sentence, a field its name in the sheet ("Search keywords", not
 *     `keywords`), a file or a channel its word.
 *   - A row can be opened only when there is something behind it; a row without values says what it does know.
 *   - Saving is not "bulk": the sheet writes one `BULK_OP_APPLIED` per product also when one cell is typed. The row says
 *     which fields changed, and one act on ten variants is one row.
 */
import { fieldNameFromKey, sheetName } from '@nexus/shared/sheet-names'

import { channelLabel, languageLabel } from '../../scopes'

export interface ProductEvent {
  id: string
  aggregateId: string
  aggregateType: string
  eventType: string
  data: Record<string, unknown> | null
  metadata: Record<string, unknown> | null
  createdAt: string
  /** The row of the family it happened to. */
  sku?: string | null
  /** The person, when the record names one that is known. */
  who?: string | null
}

export type EventKind = 'images' | 'import' | 'edit' | 'other'

export interface FieldChange { field: string; label: string; value: unknown }

export interface EventReading {
  kind: EventKind
  /** The sentence shown on the row. Never the raw `eventType`. */
  title: string
  /** The secondary line — what this event knows about itself. */
  detail: string | null
  /** The new value of each field, when the event carries them. */
  fields: FieldChange[] | null
  /** Who, when the record says. `null` means the log does not know. */
  actor: string | null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])

/** Names the sheet has no entry for: the product's own columns. */
const OWN_NAMES: Record<string, string> = { weightValue: 'Weight', weightUnit: 'Weight unit', dimLength: 'Length', dimWidth: 'Width', dimHeight: 'Height', dimUnit: 'Dimension unit', totalStock: 'Stock' }
/** `attr_model_name` → "Model name", `dimHeight` → "Height", `keywords` → the name the sheet shows. */
export function changedField(key: string): string {
  const bare = key.replace(/^attr_/, '')
  return OWN_NAMES[bare] ?? sheetName(bare, 'shared') ?? fieldNameFromKey(bare)
}

const list = (words: readonly string[], most = 3): string => {
  if (words.length > most) return `${words.slice(0, most - 1).join(', ')} and ${words.length - most + 1} more`
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/** How an image event describes itself. The `source` field is a vocabulary, not free text. */
function imageAction(source: string | null): string {
  switch (source) {
    case 'upload-cloudinary': return 'Photo added'
    case 'upload-video': return 'Video added'
    case 'delete': return 'Photo removed'
    case 'reorder': return 'Photos put in another order'
    case 'import-from-dam': return 'Photo added from the photo library'
    case 'derive': return 'Photo made from another photo'
    case 'patch-metadata': return 'Photo details changed'
    case 'assortment-copy': return 'Photos copied from another business'
    // A source this page does not know is not folded into a familiar verb: it must not read as an upload.
    default: return 'Photos changed'
  }
}
const IMAGE_SLOTS: Record<string, string> = { MAIN: 'main photo', ALT: 'more photos', LIFESTYLE: 'lifestyle photo', SWATCH: 'colour sample' }

/** A change of the product itself, by what the event carries. */
function productChange(data: Record<string, unknown>): { title: string; detail: string | null } {
  const axes = strings(data.variationAxes).length ? strings(data.variationAxes) : strings(data.variationAxisCodes)
  if (axes.length) return { title: 'What the variants differ by was changed', detail: `Now ${list(axes)}` }
  if ('variationAxes' in data || 'variationAxisCodes' in data) return { title: 'What the variants differ by was removed', detail: null }
  if ('variationValueOrder' in data) return { title: 'Order of the variant values changed', detail: null }
  if ('variations' in data) return { title: 'Variant values changed', detail: list(Object.keys((data.variations ?? {}) as object).map(changedField)) || null }
  const made = strings(data.generatedVariants)
  if (made.length) return { title: `${made.length} ${made.length === 1 ? 'variant' : 'variants'} added`, detail: list(made) }
  if ('unassignedCategory' in data) return { title: 'A category was removed', detail: null }
  if ('categories' in data || 'categoryIds' in data) return { title: 'Categories changed', detail: null }
  if ('shopifyColourLinks' in data) return { title: 'Shopify colour links repaired', detail: null }
  const fields = strings(data.fields).map(changedField)
  if (data.restored === true) return { title: 'An older version was put back', detail: list(fields) || null }
  if (data.cascaded === true || data.source === 'assortment-sync') return { title: 'Values copied from another product', detail: [str(data.sourceSku), list(fields)].filter(Boolean).join(' · ') || null }
  return fields.length ? { title: `${list(fields)} changed`, detail: null } : { title: 'Product changed', detail: null }
}

const TITLES: Record<string, string> = {
  PRODUCT_CREATED: 'Product created', PRODUCT_DELETED: 'Product deleted', TITLE_UPDATED: 'Title changed', DESCRIPTION_UPDATED: 'Description changed',
  BULLETS_UPDATED: 'Bullet points changed', PRICE_CHANGED: 'Price changed', STOCK_ADJUSTED: 'Stock changed', CHANNEL_LISTING_UPDATED: 'Listing changed',
  LISTING_REMOVED: 'Listing removed from Nexus', SYNC_DEAD: 'An update did not reach the channel', CHANNEL_DELIST_OUTCOME: 'The channel answered about the end of the listing',
  CHANNEL_DELIST_CANCELLED: 'The end of the listing was called off',
}

export function readEvent(event: ProductEvent): EventReading {
  const data = event.data ?? {}
  const meta = event.metadata ?? {}
  // "OPERATOR" says that a person did it, not who: no name, no word. Nexus itself is named.
  const actor = event.who ?? (str(meta.source) === 'SYSTEM' ? 'Nexus' : null)
  const channel = str(data.channel) ?? str(meta.channel)
  const market = str(data.marketplace) ?? str(data.region) ?? str(meta.marketplace)
  const place = [channel && channelLabel(channel), market && market !== 'GLOBAL' ? market : null].filter(Boolean).join(' · ') || null

  switch (event.eventType) {
    case 'IMAGES_UPDATED': {
      const slot = str(data.wasType)
      return { kind: 'images', title: imageAction(str(data.source)), detail: slot ? IMAGE_SLOTS[slot] ?? null : null, fields: null, actor }
    }
    case 'FLAT_FILE_IMPORTED':
      // It carries no values, so nothing is offered to open.
      return { kind: 'import', title: 'File imported', detail: place, fields: null, actor }
    case 'BULK_OP_APPLIED': {
      const fields = (Array.isArray(data.fields) ? data.fields : [])
        .filter((f): f is { field: string; value: unknown } => typeof f === 'object' && f !== null && typeof (f as FieldChange).field === 'string')
        .map((f) => ({ field: f.field, label: changedField(f.field), value: f.value }))
      const language = meta.layer === 'language' ? str(meta.language) : null
      return {
        kind: 'edit',
        title: fields.length ? `${list(fields.map((f) => f.label))} changed` : 'Values changed',
        detail: language ? languageLabel(language) : null,
        fields: fields.length ? fields : null,
        actor,
      }
    }
    case 'PRODUCT_UPDATED':
      return { kind: 'edit', ...productChange(data), fields: null, actor }
    default:
      return {
        kind: 'other',
        // Humanised for a type this page has no sentence for.
        title: TITLES[event.eventType] ?? event.eventType.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
        detail: event.eventType === 'PRODUCT_CREATED' ? null : place,
        fields: null,
        actor,
      }
  }
}

/** How a new value reads. `null` is a cleared field, which is not the string "null". */
export function readValue(value: unknown): string {
  if (value === null || value === undefined) return 'emptied'
  if (Array.isArray(value)) return value.length ? value.map(readValue).join(', ') : 'emptied'
  if (typeof value === 'string') return value.trim().length > 0 ? value : 'emptied'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') return String(value)
  return JSON.stringify(value)
}

/** The new values on the row itself, when they fit there; null = they stand behind "Show". */
export function shortValues(fields: readonly FieldChange[] | null): string | null {
  if (!fields?.length) return null
  const line = fields.length === 1 ? readValue(fields[0].value) : fields.map((f) => `${f.label}: ${readValue(f.value)}`).join(' · ')
  return line.length <= 80 ? line : null
}

export interface EventGroup {
  id: string
  reading: EventReading
  events: ProductEvent[]
  at: string
  /** The products it happened to, without repeats. */
  skus: string[]
  /** True when this row stands for more than one event. */
  grouped: boolean
}

/** Events this close together, of the same type, are one act by the person. */
const GROUP_WINDOW_MS = 60_000

/** Two edits are one act only when they set the same fields to the same values at the same place: ten variants, one price.
 *  Not by the save's id: a paste over ten rows is ten saves. */
const editKey = (event: ProductEvent): string =>
  JSON.stringify([event.data?.fields ?? null, event.metadata?.layer ?? null, event.metadata?.language ?? null, event.metadata?.marketplace ?? null])

/**
 * Collapse bursts. A group states its own size: a list that silently shows one row per pair has hidden half the record.
 */
export function groupEvents(events: readonly ProductEvent[]): EventGroup[] {
  const out: EventGroup[] = []
  for (const event of events) {
    const last = out[out.length - 1]
    const closeEnough = last && Math.abs(new Date(last.at).getTime() - new Date(event.createdAt).getTime()) <= GROUP_WINDOW_MS
    const sameAct = last && last.events[0].eventType === event.eventType && (event.eventType === 'BULK_OP_APPLIED'
      ? editKey(last.events[0]) === editKey(event)
      // Two changes that read differently are two rows, however close they are.
      : last.reading.title === readEvent(event).title)
    if (last && closeEnough && sameAct) {
      last.events.push(event)
      last.grouped = true
      if (event.sku && !last.skus.includes(event.sku)) last.skus.push(event.sku)
      continue
    }
    out.push({ id: event.id, reading: readEvent(event), events: [event], at: event.createdAt, skus: event.sku ? [event.sku] : [], grouped: false })
  }
  return out
}

/** The rows under the day they happened on, newest day first (the log's own order). */
export function byDay(groups: readonly EventGroup[], dayOf: (iso: string) => string): Array<{ day: string; groups: EventGroup[] }> {
  const days: Array<{ day: string; groups: EventGroup[] }> = []
  for (const group of groups) {
    const day = dayOf(group.at)
    if (days[days.length - 1]?.day === day) days[days.length - 1].groups.push(group)
    else days.push({ day, groups: [group] })
  }
  return days
}
