import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../auth/permissions/catalogue'
import { ROLE_TEMPLATES } from '../auth/roles/templates'
import { EVENT_CATALOGUE } from '../events/catalogue'
import { isFloorPermission } from '../events/define'
import { FLOOR_DOCUMENT_KINDS } from '../numbering/kinds'
import { FLOOR_SYNC_KINDS, ONLINE_ONLY_ACTIONS, QUEUED_ACTIONS, offlineBehaviourOf } from './kinds'
import { FLOOR_SYNC_DISCARD, FLOOR_SYNC_VIEW } from './permissions'
import { callsFirst, CLIENT_EVENT_ID, errorRefusal, inDeviceOrder, isOwnRefusal, moduleRefusal, otherWorkerRefusal, summaryOf, waitsForNobody } from './rules'

describe('what queues offline and what waits for the network', () => {
  it('queues the scan, cut, bundle and machine problem actions, each under a floor permission the floor roles may hold', () => {
    for (const kind of FLOOR_SYNC_KINDS) {
      const behaviour = offlineBehaviourOf(kind)
      expect(behaviour?.queues).toBe(true)
      // A floor role holds it: one the floor shares with the office, or (B-W2b-29: off-standard time) the floor's own floor.work.
      expect(isFloorPermission(QUEUED_ACTIONS[kind].permission)).toBe(true)
    }
    // Only the bundle ticket prints offline from the tablet's own block today.
    expect(FLOOR_SYNC_KINDS.filter((kind) => QUEUED_ACTIONS[kind].numbers !== null)).toEqual(['production.bundles.make'])
    expect(QUEUED_ACTIONS['production.bundles.make'].numbers).toBe('BUNDLE')
  })

  it('holds receipts, inspections, releases and garment serials: their numbers are given online (floor-doc-numbers)', () => {
    for (const action of ONLINE_ONLY_ACTIONS) {
      const behaviour = offlineBehaviourOf(action)
      expect(behaviour?.queues).toBe(false)
      if (behaviour && !behaviour.queues) expect(behaviour.held.message).toMatch(/network/)
    }
    // Every floor document kind (gapless series) belongs to an action that waits for the network.
    expect([...FLOOR_DOCUMENT_KINDS].sort()).toEqual(['GOODS_RECEIPT', 'HOLD', 'INCIDENT', 'INCOMING_INSPECTION', 'INSPECTION', 'LOT', 'NCR', 'RELEASE'])
    expect(offlineBehaviourOf('sales.quote')).toBeNull()
  })
})

describe('one send in the tablet order', () => {
  it('orders the events by seq, whatever order they came in', () => {
    const sent = [
      { clientEventId: 'evt-00000003', seq: 7 },
      { clientEventId: 'evt-00000001', seq: 3 },
      { clientEventId: 'evt-00000002', seq: 5 },
    ]
    const ordered = inDeviceOrder(sent)
    expect(ordered.ok && ordered.events.map((event) => event.seq)).toEqual([3, 5, 7])
  })

  it('refuses a seq or an id named twice', () => {
    expect(inDeviceOrder([{ clientEventId: 'evt-00000001', seq: 1 }, { clientEventId: 'evt-00000002', seq: 1 }])).toEqual({ ok: false, problem: 'seq 1 is sent twice.' })
    expect(inDeviceOrder([{ clientEventId: 'evt-00000001', seq: 1 }, { clientEventId: 'evt-00000001', seq: 2 }])).toEqual({ ok: false, problem: 'client event evt-00000001 is sent twice.' })
  })

  it("takes a UUID as the tablet's id for an event", () => {
    expect(CLIENT_EVENT_ID.test('0192f1a2-7b3c-7d4e-8f50-123456789abc')).toBe(true)
    expect(CLIENT_EVENT_ID.test('short')).toBe(false)
  })
})

describe('refusals in words, one fix, final or not', () => {
  it("keeps a scan refusal's own fix and final", () => {
    expect(moduleRefusal({ code: 'PREVIOUS_NOT_REPORTED', message: 'Op 20 is not reported yet.', fix: 'Report Op 20 first.', final: false })).toEqual({ code: 'PREVIOUS_NOT_REPORTED', message: 'Op 20 is not reported yet.', fix: 'Report Op 20 first.', final: false })
  })

  it('gives a bundle or cut refusal its fix and decides whether it passes later', () => {
    expect(moduleRefusal({ code: 'FLOOR_NOT_READY', message: 'Bundles are held at this site until its floor is ready.' })).toMatchObject({ final: false, fix: expect.stringMatching(/again by itself/) })
    expect(moduleRefusal({ code: 'HIDE_USED_UP', message: 'Hide HD-1 is used up.' })).toMatchObject({ final: true, fix: 'Discard it: the hide is used up.' })
    expect(moduleRefusal({ code: 'NOT_RESERVED', message: 'BN-… is not in this tablet’s block.' })).toMatchObject({ final: true, fix: expect.stringMatching(/new label/) })
    expect(moduleRefusal({ code: 'SOMETHING_NEW', message: 'x' })).toMatchObject({ final: true, fix: 'Discard it, or ask your team leader.' })
  })

  it('turns a module error without a refusal into one', () => {
    expect(errorRefusal({ code: 'not_found', message: 'Work order not found.' })).toMatchObject({ code: 'NOT_FOUND', final: true })
    expect(errorRefusal({ code: 'validation_failed', message: 'Bad.', issues: [{ path: 'body/cells', message: 'Send one event per bundle.' }] })).toMatchObject({ code: 'BAD_EVENT', message: expect.stringContaining('Send one event per bundle. (body/cells)'), final: true })
    expect(errorRefusal({ code: 'forbidden', message: 'You may not do this.' })).toMatchObject({ code: 'NOT_ALLOWED', final: true })
    expect(errorRefusal({ code: 'conflict', message: 'The worker has not acknowledged the notice.' })).toMatchObject({ code: 'CONFLICT', final: false })
    // B-W2b-F31: a 409 naming its refusal in an issue path keeps that code and words, and is final unless it passes later.
    expect(errorRefusal({ code: 'conflict', message: 'Place A1-02 is blocked.', issues: [{ path: 'warehouse/LOCATION_BLOCKED', message: 'Place A1-02 is blocked: a count is running.' }] })).toMatchObject({ code: 'LOCATION_BLOCKED', message: 'Place A1-02 is blocked: a count is running.', final: true })
    expect(errorRefusal({ code: 'conflict', message: 'Taken.', issues: [{ path: 'refusal/TAKEN_BY_OTHER', message: 'Another worker took this task.' }] })).toMatchObject({ code: 'TAKEN_BY_OTHER', final: true })
    expect(errorRefusal({ code: 'conflict', message: 'Not now.', issues: [{ path: 'refusal/CONFLICT', message: 'Try again.' }] })).toMatchObject({ code: 'CONFLICT', final: false })
    expect(errorRefusal({ code: 'conflict', message: 'Changed.', issues: [{ path: 'body/version', message: 'Read it again.' }] })).toMatchObject({ code: 'CONFLICT', final: false })
    expect(otherWorkerRefusal()).toMatchObject({ code: 'OTHER_WORKER', final: false })
    // B-W2b-383 (XF8:02): a 400 naming its refusal (a bin move of too much) keeps that code and words, final; a 400 naming
    // a field stays BAD_EVENT.
    expect(errorRefusal({ code: 'validation_failed', message: 'Only 12 m lie there.', issues: [{ path: 'refusal/TOO_MUCH', message: 'Only 12 m lie there.' }, { path: 'body/quantity', message: 'Only 12 m lie there.' }] })).toEqual({ code: 'TOO_MUCH', message: 'Only 12 m lie there.', fix: 'Discard it, or ask your team leader.', final: true })
    expect(errorRefusal({ code: 'validation_failed', message: 'Bad.', issues: [{ path: 'body/quantity', message: 'A quantity.' }] })).toMatchObject({ code: 'BAD_EVENT', final: true })
  })
})

describe('a call for help never waits behind another action', () => {
  it('goes first, with the steps of the calls saved before it, each part in its order', () => {
    const event = (seq: number, kind: string) => ({ seq, kind })
    const queue = [event(1, 'production.scan.report'), event(2, 'andon.call.answer'), event(3, 'production.scan.undo'), event(4, 'andon.call.send'), event(5, 'andon.call.answer')]
    const { calls, rest } = callsFirst(queue)
    expect(calls.map((one) => one.seq)).toEqual([2, 4])
    expect(rest.map((one) => one.seq)).toEqual([1, 3, 5])
    expect(callsFirst([event(1, 'andon.call.answer'), event(2, 'plant.report')]).calls).toEqual([])
  })

  it('nor does the report of an accident: behind the calls, before everything else', () => {
    const event = (seq: number, kind: string) => ({ seq, kind })
    const { calls, rest } = callsFirst([event(1, 'production.scan.report'), event(2, 'safety.incident.report'), event(3, 'andon.call.answer'), event(4, 'andon.call.send'), event(5, 'safety.incident.report')])
    expect(calls.map((one) => one.seq)).toEqual([3, 4, 2, 5])
    expect(rest.map((one) => one.seq)).toEqual([1])
    expect([waitsForNobody('safety.incident.report'), waitsForNobody('andon.call.send'), waitsForNobody('andon.call.answer'), waitsForNobody('plant.report')]).toEqual([true, true, false, false])
  })
})

describe('what an event was, for the lists', () => {
  it('keeps known facts only: no money, no person', () => {
    expect(summaryOf('production.scan.report', { code: 'BN-AB-000123-7', good: 18, scrap: [{ reason: 'STAIN', quantity: 2 }], rework: [], workerId: 'x', price: 9 })).toEqual({ code: 'BN-AB-000123-7', good: 18, scrap: 2, rework: 0 })
    expect(summaryOf('production.bundles.make', { workOrderId: 'w', cells: [{ workOrderSizeId: 'c', quantities: [12] }], ticketCode: 'BN-AB-000201-3' })).toEqual({ code: 'BN-AB-000201-3', quantity: 12, workOrderId: 'w' })
    // B-W2a-73: a machine problem names the machine's tag, never the person.
    expect(summaryOf('plant.report', { assetNumber: 'SEW-02', symptomId: 's', down: true, unsafe: true })).toEqual({ code: 'SEW-02' })
    expect(summaryOf('production.cut.log', { code: 'HD-AB-000011-2', lines: [{ workOrderSizeId: 'c', sets: 3 }, { workOrderSizeId: 'd', sets: 2 }] })).toEqual({ code: 'HD-AB-000011-2', sets: 5 })
    expect(summaryOf('production.scan.undo', { undoesClientScanId: 'evt-00000001' })).toEqual({ target: 'evt-00000001' })
    expect(summaryOf('production.scan.report', null)).toEqual({ code: null, good: 0, scrap: 0, rework: 0 })
  })
})

describe("whose refused action it is (Statuto dei Lavoratori art. 4: others' are counted, never shown)", () => {
  it('at a site that names workers: only the ones that name the viewer', () => {
    const viewer = { workerId: 'w1', subject: 'WORKER' as const }
    expect(isOwnRefusal({ workerId: 'w1' }, viewer)).toBe(true)
    expect(isOwnRefusal({ workerId: 'w2' }, viewer)).toBe(false)
    expect(isOwnRefusal({ workerId: null }, viewer)).toBe(false)
  })

  it('a call for help that did not go out and names nobody is told to whoever is at the tablet, a named one only to its person', () => {
    const viewer = { workerId: 'w1', subject: 'WORKER' as const }
    expect(isOwnRefusal({ workerId: null, kind: 'andon.call.send' }, viewer)).toBe(true)
    expect(isOwnRefusal({ workerId: 'w2', kind: 'andon.call.send' }, viewer)).toBe(false)
    expect(isOwnRefusal({ workerId: null, kind: 'production.scan.report' }, viewer)).toBe(false)
  })

  it("at a station site: every refused action of the tablet", () => {
    expect(isOwnRefusal({ workerId: null }, { workerId: 'w1', subject: 'STATION' })).toBe(true)
  })
})

describe('declared', () => {
  it('declares the two office permissions and gives them to the people who must act', () => {
    expect(FACTORY_PERMISSIONS.isDeclared(FLOOR_SYNC_VIEW)).toBe(true)
    expect(FACTORY_PERMISSIONS.isDeclared(FLOOR_SYNC_DISCARD)).toBe(true)
    const holders = ROLE_TEMPLATES.filter((role) => role.permissions.includes(FLOOR_SYNC_DISCARD)).map((role) => role.key)
    expect(holders.sort()).toEqual(['admin', 'floor_supervisor', 'owner', 'production_manager', 'warehouse'])
    expect(ROLE_TEMPLATES.find((role) => role.key === 'read_only')?.permissions).toContain(FLOOR_SYNC_VIEW)
    // Never a floor role's: a tablet sees its own refused actions with floor.work.
    expect(ROLE_TEMPLATES.filter((role) => role.audience === 'floor').some((role) => role.permissions.some((name) => name.startsWith('floorsync.')))).toBe(false)
  })

  it('declares the two events', () => {
    expect(EVENT_CATALOGUE.find('floor.action_refused', 1)).toBeDefined()
    expect(EVENT_CATALOGUE.find('floor.refused_action_closed', 1)).toBeDefined()
  })
})
