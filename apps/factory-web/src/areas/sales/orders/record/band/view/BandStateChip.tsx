'use client'

import type { LifeNote, OrderLife, OrderLifeAnswer } from '@nexus/factory-domain/sales/order-life'
import type { Department } from '../../../../../../lib/department/model'
import { DeptChip } from '../../../../../../lib/department/view/DeptChip'
import { StateChip } from '../../../../../../lib/order-cells/view/StateChip'
import { leadOf, stillPacking, type Baskets } from '../../production/flow-now'

/**
 * owr-a-f15 (W1; prototype ui.js:33-37 lifeChip0, ui.js:24-28 stageChip) — the band's ONE state chip. An order IN PRODUCTION says where
 * it is: the department of its basket furthest behind (flow-now's `leadOf`), as the department chip with its SHORT name (the long name
 * is the hint); every basket past its last department → "Waits for the quality release" (the order turns Ready by the last release). Baskets
 * not read yet, or none → "In production", as before. An order READY with a basket still in a department → "Checked, being packed". Any other life: the life chip, unchanged. Not built (named): a chain order's step chip (no chain orders here).
 */
export type BandChip = { readonly kind: 'dept'; readonly dept: Department } | { readonly kind: 'life'; readonly life: OrderLife; readonly note: LifeNote | null }

/** Which chip the band draws, pure. */
export function bandChipOf(life: OrderLifeAnswer, baskets: Baskets): BandChip {
  const lead = life.life === 'IN_PRODUCTION' ? leadOf(baskets) : null
  if (lead?.kind === 'dept') return { kind: 'dept', dept: lead.dept }
  if (lead?.kind === 'ready') return { kind: 'life', life: 'IN_PRODUCTION', note: { kind: 'WAITS_FOR_RELEASE' } }
  if (life.life === 'READY_TO_SHIP' && stillPacking(baskets)) return { kind: 'life', life: 'READY_TO_SHIP', note: { kind: 'BEING_PACKED' } }
  return { kind: 'life', life: life.life, note: life.note }
}

export function BandStateChip({ life, baskets }: { readonly life: OrderLifeAnswer; readonly baskets: Baskets }) {
  const chip = bandChipOf(life, baskets)
  return chip.kind === 'dept' ? <DeptChip dept={chip.dept} /> : <StateChip life={chip.life} note={chip.note} />
}
