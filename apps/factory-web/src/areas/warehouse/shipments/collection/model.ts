import type { Collection, CollectionWrite } from './api'

/**
 * owr-s2-collect — what the shipment window draws of a customer collection (pure). Three parts in their order: who collected, the
 * plate, the signed DDT. A part is a FIELD for who may record it now (shipping.manage; the DDT also files.upload) while the server
 * lets the collection be recorded (`may.record`: the goods wait PACKED, or they left with a part still missing); after the goods
 * left only an EMPTY part is a field — a part already set is its words (the server's fill-only rule). Otherwise each part is its words
 * ("—" while missing) and the window says why nothing can be typed (`held`).
 */

export type CollectionPartKey = 'NAME' | 'PLATE' | 'SIGNATURE'
export const COLLECTION_PART_KEYS: readonly CollectionPartKey[] = Object.freeze(['NAME', 'PLATE', 'SIGNATURE'])

export interface CollectionRow {
  readonly part: CollectionPartKey
  /** What is kept: the name, the plate, the signed DDT's file name; null: still missing. */
  readonly value: string | null
  /** The reader may type (or attach) it now. */
  readonly edit: boolean
}

/** Why a missing part cannot be filled here now: a key of `shipment-window` (collect.held.*). */
export type CollectionHeld = 'noRight' | 'noUpload' | 'notPacked' | 'cancelled' | 'notCollected'

export interface CollectionModel {
  readonly rows: readonly CollectionRow[]
  /** The goods left (fill-only). */
  readonly left: boolean
  /** The parts still missing, in their order. */
  readonly missing: readonly CollectionPartKey[]
  /** A missing part no one may fill here now, and why; null: none. */
  readonly held: CollectionHeld | null
}

const LEFT: ReadonlySet<string> = new Set(['SHIPPED', 'DELIVERED', 'RETURNED'])

export interface CollectionAbilities {
  /** shipping.manage */
  readonly manage: boolean
  /** files.upload (the signed DDT is a file of the shipment) */
  readonly upload: boolean
}

export function collectionOf(read: Collection | null, can: CollectionAbilities): CollectionModel | null {
  if (!read || !read.applies) return null
  const left = LEFT.has(read.shipment.status)
  const values: Record<CollectionPartKey, string | null> = { NAME: read.collectedByName, PLATE: read.vehiclePlate, SIGNATURE: read.signature?.name ?? null }
  const open = can.manage && read.may.record.allowed
  const rows = COLLECTION_PART_KEYS.map((part): CollectionRow => {
    const value = values[part]
    const edit = open && (!left || value === null) && (part !== 'SIGNATURE' || can.upload)
    return { part, value, edit }
  })
  // Which parts are asked is the country's (the server says it): one that is not may still be typed.
  const missing = COLLECTION_PART_KEYS.filter((part) => values[part] === null && read.missing.includes(part))
  const stuck = rows.some((row) => missing.includes(row.part) && !row.edit)
  return { rows, left, missing, held: stuck ? heldOf(read, can) : null }
}

function heldOf(read: Collection, can: CollectionAbilities): CollectionHeld {
  if (!can.manage) return 'noRight'
  const code = read.may.record.refusal?.code
  if (code === 'NOT_PACKED') return 'notPacked'
  if (code === 'CANCELLED') return 'cancelled'
  if (code === 'NOT_COLLECTED') return 'notCollected'
  return 'noUpload'
}

/** A typed part as the PUT sends it, or null when nothing changed (a plate is kept in capitals: typed in any case it is the same). */
export function typedWriteOf(part: Exclude<CollectionPartKey, 'SIGNATURE'>, typed: string, kept: string | null): CollectionWrite | null {
  const value = typed.trim().replace(/\s+/g, ' ')
  const same = part === 'PLATE' ? value.toUpperCase() === (kept ?? '').toUpperCase() : value === (kept ?? '')
  if (same) return null
  if (value === '' && kept === null) return null
  const sent = value === '' ? null : value
  return part === 'NAME' ? { collectedByName: sent } : { vehiclePlate: sent }
}
