import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { order } from '../_demo/fixtures'
import { abilitiesOf } from '../model'
import { rolePermissions } from '../../../../shell/design-data'
import { actsCanOf } from '../../../../lib/production/work-order-acts/model'
import { WORK, workActsRead } from './overview/fixtures'
import { holdHeadOf, holdOrderMoveOf, whereMovesOf } from './overview/where'
import { ADD_TERM, addDoorOf, withoutAddTerm } from './lines-add-door'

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

// ---- step 2: S4's door `?tab=lines&add=1` (shared-asks 21:09; prototype sheet.js:127 sheetAddLine) ------------------------------------
describe('owr-s2-27 step 2: ?tab=lines&add=1 opens "Add a line" once, only where a line may be added, then drops add=1', () => {
  const owner = abilitiesOf(rolePermissions('owner'))
  const readOnly = abilitiesOf(rolePermissions('read_only'))
  const open = order('CONFIRMED', { dailyActions: [] })

  it('the query name stays exactly add=1 with tab=lines', () => {
    expect(ADD_TERM).toBe('add')
    expect(addDoorOf({ tab: 'lines', add: '1' }, open, owner)).toBe('open')
  })

  it('opens only while the order may still change and the person may add lines; else the tab only (drop: no window, no error)', () => {
    for (const status of ['CONFIRMED', 'IN_PRODUCTION', 'READY'] as const) expect(addDoorOf({ tab: 'lines', add: '1' }, order(status, { dailyActions: [] }), owner), status).toBe('open')
    for (const status of ['PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const) expect(addDoorOf({ tab: 'lines', add: '1' }, order(status, { dailyActions: [] }), owner), status).toBe('drop')
    expect(addDoorOf({ tab: 'lines', add: '1' }, open, readOnly)).toBe('drop')
    // The daily rule holds the change (the order's own state): the tab only.
    expect(addDoorOf({ tab: 'lines', add: '1' }, order('CONFIRMED', { dailyActions: [{ action: 'amend', allowed: false }] as never }), owner)).toBe('drop')
    // Another tab or another value: dropped, never opened.
    expect(addDoorOf({ tab: 'overview', add: '1' }, open, owner)).toBe('drop')
    expect(addDoorOf({ tab: 'lines', add: 'yes' }, open, owner)).toBe('drop')
  })

  it('nothing asked: nothing; the order not read yet: decided once it is', () => {
    expect(addDoorOf({ tab: 'lines', add: null }, open, owner)).toBeNull()
    expect(addDoorOf({ tab: 'lines', add: '1' }, null, owner)).toBeNull()
  })

  it('the address loses add=1 only (every other term and the hash kept)', () => {
    expect(withoutAddTerm('/w/c1/sales/orders/o1?tab=lines&add=1')).toBe('/w/c1/sales/orders/o1?tab=lines')
    expect(withoutAddTerm('/w/c1/sales/orders/o1?add=1&tab=lines&thread=open#lines')).toBe('/w/c1/sales/orders/o1?tab=lines&thread=open#lines')
    expect(withoutAddTerm('http://localhost:3400/w/c1/sales/orders/o1?tab=lines&add=1')).toBe('/w/c1/sales/orders/o1?tab=lines')
  })

  it('the page: once (a ref), the window through the Lines tab\'s own Add a line, the address replaced (no history entry)', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain('const addAsked = params?.get(ADD_TERM) ?? null')
    expect(page).toContain('if (addDone.current) return')
    expect(page).toContain("if (door === 'open') openAddLine?.()")
    expect(page).toContain('router.replace(withoutAddTerm(window.location.href), { scroll: false })')
    expect(page).not.toMatch(/router\.push\(withoutAddTerm/)
    expect(page).toContain('const openAddLine = linesDraft.actions.onAddStyleOpen')
  })
})

// ---- step 3: Changes (M-48; prototype rec.js waitingGroups, changesTab) ------------------------------------------------------------------
describe('owr-s2-27 step 3: Changes as the design — no "Manage in the thread…" in a group head, no gate notice above Waiting', () => {
  it('the Waiting group head on the real page is its words and count only (the design\'s `.fg-h`); the older face keeps the link', () => {
    const view = read('./changes/view/WaitingSection.tsx')
    expect(view).toContain('{model.can.askCustomer && frame?.openDoor && !model.flow ? (')
    // ONE plain door per row stays (Answer… for a customer's ask, as the design's waitingOf `['modal', 'asks|…', 'Answer…']`).
    expect(view).toContain('{item.mine && request && <AnswerDoor request={request} model={model} plain={!!model.flow} />}')
  })
  it('the compliance gate notice: on the real page only on Overview (Production lists the same gates as rows); every tab on the older face', () => {
    const page = read('./view/OrderRecordView.tsx')
    expect(page).toContain("{!model.flow || model.tab === 'overview' ? <GateNotices model={model.links} prefix={model.prefix} /> : null}")
    expect(read('./view/production/ProblemsSection.tsx')).toContain('<GateRows model={model.links} prefix={model.prefix} />')
  })
})
