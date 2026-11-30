import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { order } from '../_demo/fixtures'
import { abilitiesOf } from '../model'
import { rolePermissions } from '../../../../shell/design-data'
import { actsCanOf } from '../../../../lib/production/work-order-acts/model'
import { WORK, workActsRead } from './overview/fixtures'
import { holdHeadOf, holdOrderMoveOf, whereMovesOf } from './overview/where'

/**
 * owr-s2-27 — look round 3 on the office order page (LF2/look/S2.md "Real-side round 3" Batch B + F) and S4's `?tab=lines&add=1` door.
 * Written by the builder; run by the lead rule (heavy.sh), never during the build (Owner rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- step 1: "Put on hold…" (M-46; prototype rec.js:461 `run && started`, mayRunProd = the owner) ----------------------------------
describe('owr-s2-27 step 1: Production › Problems & holds — "Put on hold…" only for who holds work, never a pale door', () => {
  const MANAGE = { manage: true, release: true, hold: true }
  const owner = actsCanOf(rolePermissions('owner'))
  const sales = actsCanOf(rolePermissions('sales'))
  const empty = { ...WORK, workOrders: [], mtm: [], workOrdersLeftOut: 0 }

  it('the reader\'s right: workorders.hold — the owner, the production manager and the planner; never Sales', () => {
    expect(abilitiesOf(rolePermissions('owner')).holdWork).toBe(true)
    expect(abilitiesOf(rolePermissions('production_manager')).holdWork).toBe(true)
    expect(abilitiesOf(rolePermissions('planner')).holdWork).toBe(true)
    expect(abilitiesOf(rolePermissions('sales')).holdWork).toBe(false)
    expect(abilitiesOf(['workorders.view']).holdWork).toBe(false)
  })

  it('Sales sees no hold at all (the design draws none): not on an order with no work order, not on one with work', () => {
    const can = abilitiesOf(rolePermissions('sales'))
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), empty, sales), can.holdWork)).toBeNull()
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), workActsRead(MANAGE).work, sales), can.holdWork)).toBeNull()
    // Overview's moves row follows the same right.
    const moves = whereMovesOf(order('IN_PRODUCTION'), { can, readOnly: false, elsewhere: null, work: empty, acts: sales })
    expect(moves?.shown.map((move) => move.id) ?? []).not.toContain('hold')
  })

  it('the owner: pressable on the plan (the ONE Hold dialog opens on its work orders), never pale with nothing behind it', () => {
    const can = abilitiesOf(rolePermissions('owner'))
    const live = holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), workActsRead(MANAGE).work, owner), can.holdWork)!
    expect(live.held).toBeNull()
    expect(live.hold!.plan.ids.length).toBeGreaterThan(0)
    // The look copy's SEED-SO-W39-02 (in production, no work order made): nothing to hold yet → not drawn (was a pale door, aria-disabled).
    expect(holdOrderMoveOf(order('IN_PRODUCTION'), empty, owner)!.hold!.plan.held!.code).toBe('NONE_YET')
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), empty, owner), can.holdWork)).toBeNull()
    expect(holdHeadOf(holdOrderMoveOf(order('CONFIRMED'), empty, owner), can.holdWork)).toBeNull()
    // Every open one on hold already: the hold strip's own Lift… is the door.
    const held = workActsRead(MANAGE).work!
    const allHeld = { ...held, workOrders: held.workOrders.filter((entry) => !entry.sharedWithOtherCustomers).map((entry) => ({ ...entry, held: true, status: 'ON_HOLD' })), workOrdersLeftOut: 0 }
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), allHeld, owner), can.holdWork)).toBeNull()
    // Still reading: held with its words for that moment only; made-to-measure units only: said where each is held.
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), undefined, owner), can.holdWork)!.held).toEqual({ key: 'where.hold.reading' })
    expect(holdHeadOf(holdOrderMoveOf(order('CONFIRMED'), { ...empty, mtm: WORK.mtm }, owner), can.holdWork)!.held).toEqual({ key: 'where.hold.onlyUnits' })
    // Before the work (sent, a draft): nothing at all.
    expect(holdHeadOf(holdOrderMoveOf(order('PENDING_APPROVAL'), workActsRead(MANAGE).work, owner), can.holdWork)).toBeNull()
  })

  it('the section draws the head door through holdHeadOf with the page\'s right; the window stays the ONE Hold dialog (mounted once)', () => {
    const section = read('./view/production/ProblemsSection.tsx')
    expect(section).toContain('holdHeadOf(holdOrderMoveOf(order, read ? (read.work ?? null) : undefined, model.workOrderActs?.can ?? null), model.can.holdWork)')
    expect(section).toContain('actions?.workOrderActs?.onHoldOrder?.({ number: order.number, plan: holdMove.hold.plan, units: holdMove.hold.units })')
    expect(read('./view/OrderRecordView.tsx')).toContain('{model.workOrderActs && <WorkOrderActsDialogs model={model.workOrderActs} actions={actions?.workOrderActs} />}')
    expect(read('./overview/where.ts')).toContain('const hold = input.can.holdWork ? holdOrderMoveOf(order, input.work, input.acts ?? null) : null')
  })
})
