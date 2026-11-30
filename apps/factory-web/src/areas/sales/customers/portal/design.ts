import type { PartnerPerson, ProductionLimits } from '../../../admin/users/partners/api'
import { peopleRows } from '../../../admin/users/partners/model'
import type { RequestRow } from './model'

/**
 * owr-s2-10b step 2 (O9; prototype rec.js:246-252) — the customer's Portal settings as the design, pure: who the Portal card lists, the
 * level What they see says, and the asks that wait for the customer as one row per record. The view draws them (view/PortalDesignCards).
 */

/** The page draws the design's face (`design`: the customer's Portal settings) or today's (a supplier's Portal access, unchanged). */
export type PortalFace = 'design' | 'classic'

/** The Portal card's people: everyone of the portal but who left, Active first (then Invited, Suspended), by name (the People card's order). */
export function portalPeopleOf(people: readonly PartnerPerson[]): PartnerPerson[] {
  return peopleRows(people, false)
}

/** The share level the customer sees now (the saved one; null while the limits read). */
export function seeLevelOf(read: Pick<ProductionLimits, 'production'> | null): ProductionLimits['production']['level'] | null {
  return read ? read.production.level : null
}

/** One record's asks that wait for the customer: its name, its door and what we asked (in the order read). */
export interface AsksOfRecord {
  readonly key: string
  readonly label: string
  readonly href: string
  readonly items: readonly RequestRow[]
}

/** Our open asks of the customer, one row per record (an order, a quote …), the records in the order their first ask was read. */
export function asksByRecordOf(rows: readonly RequestRow[]): AsksOfRecord[] {
  const groups = new Map<string, { label: string; href: string; items: RequestRow[] }>()
  for (const row of rows) {
    const key = `${row.record.type}:${row.record.id}`
    const group = groups.get(key)
    if (group) group.items.push(row)
    else groups.set(key, { label: row.record.label, href: row.href, items: [row] })
  }
  return [...groups.entries()].map(([key, group]) => ({ key, ...group }))
}
