import { describe, expect, it } from 'vitest'
import { events } from '../../product-changes/events'
import { FACTORY_PERMISSIONS } from '../../auth/permissions/catalogue'
import { PRODUCT_CHANGES_ADDS, PRODUCT_CHANGES_PERMISSIONS } from './permissions'
import {
  approvalCount,
  approvalOutcome,
  cancelRefusal,
  sendBackRefusal,
  sendBackWords,
  changeLineRefusal,
  decideRefusal,
  effectRefusal,
  floorRequestText,
  linkRefusal,
  orderEditRefusal,
  ownWorkRefusal,
  releaseRefusal,
  requestEditRefusal,
  requestMoveRefusal,
  selfNamedRefusal,
  submitRefusal,
  workInProgressRefusal,
} from './rules'

const order = { number: 'ECO-2026-0001', status: 'DRAFT' as const, authorId: 'author' }
/** B-W2b-GF5 (G282): a triage by someone who did not raise the request. */
const NOBODY = { raisedById: null, personId: 'triager' } as const

describe('change requests (PRD-169, PRD-259, MES-006)', () => {
  it('triage moves: review, accept, reject with why; done only by the release', () => {
    const open = { number: 'CR-2026-0001', status: 'OPEN' as const }
    expect(requestMoveRefusal(open, 'IN_REVIEW', null, NOBODY)).toBeNull()
    expect(requestMoveRefusal(open, 'ACCEPTED', null, NOBODY)).toBeNull()
    expect(requestMoveRefusal(open, 'REJECTED', null, NOBODY)).toMatchObject({ code: 'REASON_NEEDED' })
    expect(requestMoveRefusal(open, 'REJECTED', 'Already in version 3', NOBODY)).toBeNull()
    expect(requestMoveRefusal(open, 'DONE', null, NOBODY)).toMatchObject({ code: 'REQUEST_MOVE', message: expect.stringContaining('released') })
    expect(requestMoveRefusal({ number: null, status: 'REJECTED' }, 'ACCEPTED', null, NOBODY)).toMatchObject({ code: 'REQUEST_MOVE', message: expect.stringContaining('from the floor') })
  })

  // B-W2b-GF5 (G282): never self-approve.
  it('the raiser never accepts their own request; review and reject stay theirs; a floor request names no raiser', () => {
    const open = { number: 'CR-2026-0002', status: 'OPEN' as const }
    const own = { raisedById: 'raiser', personId: 'raiser' }
    expect(requestMoveRefusal(open, 'ACCEPTED', null, own)).toMatchObject({ code: 'ACCEPT_OWN_REQUEST', message: expect.stringContaining('CR-2026-0002') })
    expect(requestMoveRefusal({ ...open, status: 'IN_REVIEW' }, 'ACCEPTED', null, own)).toMatchObject({ code: 'ACCEPT_OWN_REQUEST' })
    expect(requestMoveRefusal(open, 'IN_REVIEW', null, own)).toBeNull()
    expect(requestMoveRefusal(open, 'REJECTED', 'Asked by mistake', own)).toBeNull()
    expect(requestMoveRefusal(open, 'ACCEPTED', null, { raisedById: 'raiser', personId: 'someone else' })).toBeNull()
    expect(requestMoveRefusal({ number: null, status: 'OPEN' }, 'ACCEPTED', null, { raisedById: null, personId: 'triager' })).toBeNull()
    // A move that is not possible says so first.
    expect(requestMoveRefusal({ ...open, status: 'REJECTED' }, 'ACCEPTED', null, own)).toMatchObject({ code: 'REQUEST_MOVE' })
  })

  it('what and why are fixed once accepted; only the priority still moves; nothing once done', () => {
    expect(requestEditRefusal({ number: 'CR-1', status: 'IN_REVIEW' }, ['title'])).toBeNull()
    expect(requestEditRefusal({ number: 'CR-1', status: 'ACCEPTED' }, ['priority'])).toBeNull()
    expect(requestEditRefusal({ number: 'CR-1', status: 'ACCEPTED' }, ['title'])).toMatchObject({ code: 'REQUEST_DECIDED' })
    expect(requestEditRefusal({ number: 'CR-1', status: 'DONE' }, ['priority'])).toMatchObject({ code: 'REQUEST_DECIDED' })
  })

  it('a change order carries requests of its style, not rejected, not in another live order', () => {
    expect(linkRefusal({ number: 'CR-1', status: 'OPEN', sameStyle: true, carriedBy: null }, 'ECO-1')).toBeNull()
    expect(linkRefusal({ number: 'CR-1', status: 'ACCEPTED', sameStyle: false, carriedBy: null }, 'ECO-1')).toMatchObject({ code: 'REQUEST_NOT_LINKABLE' })
    expect(linkRefusal({ number: 'CR-1', status: 'REJECTED', sameStyle: true, carriedBy: null }, 'ECO-1')).toMatchObject({ code: 'REQUEST_NOT_LINKABLE' })
    expect(linkRefusal({ number: 'CR-1', status: 'ACCEPTED', sameStyle: true, carriedBy: 'ECO-2' }, 'ECO-1')).toMatchObject({ message: expect.stringContaining('ECO-2') })
    expect(linkRefusal({ number: 'CR-1', status: 'ACCEPTED', sameStyle: true, carriedBy: 'ECO-1' }, 'ECO-1')).toBeNull()
  })

  it("the floor's report in words: the tile, where it was seen, the worker's words; never a person", () => {
    const text = floorRequestText({ problem: 'WRONG_MEASUREMENT', note: 'Sleeve 2 cm long', workOrder: 'WO-0001', operation: { seq: 30, name: 'Join sleeves' }, bundle: 'B-000042' })
    expect(text.title).toBe('Spec problem: wrong measurement')
    expect(text.reason).toBe('Wrong measurement, reported from the floor (operation 30 · Join sleeves, work order WO-0001, bundle B-000042). Sleeve 2 cm long')
    expect(floorRequestText({ problem: 'OTHER', note: null, workOrder: null, operation: null, bundle: null }).reason).toBe('Other spec problem, reported from the floor.')
  })
})

describe('change orders (PRD-170: one approval stage, four eyes)', () => {
  it('what it says changes only while DRAFT; the effect DATE needs its day', () => {
    expect(orderEditRefusal(order)).toBeNull()
    expect(orderEditRefusal({ ...order, status: 'SUBMITTED' })).toMatchObject({ code: 'ORDER_NOT_DRAFT', message: expect.stringContaining('Cancel it') })
    expect(effectRefusal('DATE', null)).toMatchObject({ code: 'EFFECT_DATE' })
    expect(effectRefusal('NEXT_ORDER', '2026-12-01')).toMatchObject({ code: 'EFFECT_DATE' })
    expect(effectRefusal('DATE', '2026-12-01')).toBeNull()
  })

  it('submitted with its draft revision and a required approver who is not the author', () => {
    const draft = { revision: 2, status: 'DRAFT' }
    expect(submitRefusal(order, null, [])).toMatchObject({ code: 'NO_DRAFT_REVISION' })
    expect(submitRefusal(order, { revision: 2, status: 'RELEASED' }, [])).toMatchObject({ code: 'REVISION_NOT_DRAFT' })
    expect(submitRefusal(order, draft, [{ approverId: 'q', required: false, decision: null }])).toMatchObject({ code: 'NO_APPROVER' })
    expect(submitRefusal(order, draft, [{ approverId: 'author', required: true, decision: null }])).toMatchObject({ code: 'OWN_APPROVAL' })
    expect(submitRefusal(order, draft, [{ approverId: 'q', required: true, decision: null }])).toBeNull()
  })

  it("the database's count: every required approval, none rejected; '2 of 3'", () => {
    const required = (decision: 'APPROVED' | 'REJECTED' | null) => ({ approverId: 'x', required: true, decision })
    expect(approvalOutcome([required('APPROVED'), required(null)])).toBe('WAITING')
    expect(approvalOutcome([required('APPROVED'), { approverId: 'y', required: false, decision: null }])).toBe('APPROVED')
    expect(approvalOutcome([required('APPROVED'), { approverId: 'y', required: false, decision: 'REJECTED' }])).toBe('REJECTED')
    expect(approvalOutcome([{ approverId: 'y', required: false, decision: 'APPROVED' }])).toBe('WAITING')
    expect(approvalCount([required('APPROVED'), required('APPROVED'), required(null)])).toEqual({ approved: 2, required: 3 })
  })

  it('a decision is the named approver’s, once, never the author’s, with why for a rejection', () => {
    const submitted = { ...order, status: 'SUBMITTED' as const }
    const mine = { approverId: 'q', required: true, decision: null }
    const free = { namedById: 'author', carried: [{ number: 'CR-2026-0001', raisedById: 'sales' }] }
    expect(decideRefusal(submitted, mine, 'author', 'APPROVED', null, free)).toMatchObject({ code: 'OWN_APPROVAL' })
    expect(decideRefusal(submitted, null, 'z', 'APPROVED', null, free)).toMatchObject({ code: 'NOT_APPROVER' })
    expect(decideRefusal(submitted, { ...mine, decision: 'APPROVED' }, 'q', 'APPROVED', null, free)).toMatchObject({ code: 'ALREADY_DECIDED' })
    expect(decideRefusal(submitted, mine, 'q', 'REJECTED', null, free)).toMatchObject({ code: 'REASON_NEEDED' })
    expect(decideRefusal(order, mine, 'q', 'APPROVED', null, free)).toMatchObject({ code: 'ORDER_MOVE' })
    expect(decideRefusal(submitted, mine, 'q', 'APPROVED', null, free)).toBeNull()
  })

  it('nobody approves their own work (B-W2b-F24; Owner W2b-5 Q3): not named by themselves, not on a request they raised', () => {
    const submitted = { ...order, status: 'SUBMITTED' as const }
    const mine = { approverId: 'q', required: true, decision: null }
    const carried = [{ number: null, raisedById: null }, { number: 'CR-2026-0001', raisedById: 'q' }]
    // Naming: nobody names themselves, the author's co-manager included; naming another person is allowed.
    expect(selfNamedRefusal(order, 'q', 'q')).toEqual({ code: 'SELF_NAMED', message: 'Nobody names themselves an approver of change order ECO-2026-0001: someone else names who decides it (four eyes).', words: { en: 'Nobody names themselves an approver of change order ECO-2026-0001: someone else names who decides it (four eyes).', it: 'Nessuno sceglie se stesso per approvare l’ordine di modifica ECO-2026-0001: lo sceglie un’altra persona.' } })
    expect(selfNamedRefusal(order, 'author', 'q')).toBeNull()
    expect(selfNamedRefusal(order, null, 'q')).toBeNull()
    // Deciding: an approval they named themselves to, or a carried request they raised, is refused; a third person decides.
    expect(ownWorkRefusal(submitted, 'q', { namedById: 'q', carried: [] })).toMatchObject({ code: 'SELF_NAMED' })
    expect(ownWorkRefusal(submitted, 'q', { namedById: 'author', carried })).toEqual({ code: 'OWN_REQUEST', message: 'You raised change request CR-2026-0001, which change order ECO-2026-0001 carries: a person who did not ask for the change decides it (four eyes).', words: { en: 'You raised change request CR-2026-0001, which change order ECO-2026-0001 carries: a person who did not ask for the change decides it (four eyes).', it: 'La richiesta CR-2026-0001 dentro l’ordine di modifica ECO-2026-0001 l’hai fatta tu: decide una persona che non l’ha chiesta.' } })
    expect(ownWorkRefusal(submitted, 'r', { namedById: 'author', carried })).toBeNull()
    expect(decideRefusal(submitted, mine, 'q', 'APPROVED', null, { namedById: 'q', carried: [] })).toMatchObject({ code: 'SELF_NAMED' })
    expect(decideRefusal(submitted, mine, 'q', 'REJECTED', 'Too short', { namedById: 'author', carried })).toMatchObject({ code: 'OWN_REQUEST' })
    expect(decideRefusal(submitted, mine, 'q', 'APPROVED', null, { namedById: 'author', carried: [{ number: null, raisedById: null }] })).toBeNull()
  })

  it('released once approved, not before its day; cancelled with why while still going', () => {
    const approved = { ...order, status: 'APPROVED' as const, effect: 'DATE' as const, effectiveDate: '2026-12-01' }
    expect(releaseRefusal({ ...approved, status: 'SUBMITTED' }, '2026-12-01')).toMatchObject({ code: 'NOT_APPROVED' })
    expect(releaseRefusal(approved, '2026-11-30')).toMatchObject({ code: 'NOT_YET_EFFECTIVE', message: expect.stringContaining('2026-12-01') })
    expect(releaseRefusal(approved, '2026-12-01')).toBeNull()
    expect(cancelRefusal(order, null)).toMatchObject({ code: 'CANCEL_REASON' })
    expect(cancelRefusal({ ...order, status: 'RELEASED' }, 'late')).toMatchObject({ code: 'ORDER_MOVE' })
    expect(cancelRefusal({ ...order, status: 'APPROVED' }, 'superseded')).toBeNull()
  })

  it("lines: a record by model name before → after; work in progress of an open work order of the style (MES-006)", () => {
    expect(changeLineRefusal({ recordType: 'BomLine', field: 'qty', before: '1.2', after: '1.4' })).toBeNull()
    expect(changeLineRefusal({ recordType: 'bomLine', field: null, before: 1, after: 2 })).toMatchObject({ code: 'LINE_INVALID' })
    expect(changeLineRefusal({ recordType: 'BomLine', field: '1qty', before: 1, after: 2 })).toMatchObject({ code: 'LINE_INVALID' })
    expect(changeLineRefusal({ recordType: 'BomLine', field: null, before: null, after: undefined })).toMatchObject({ code: 'LINE_INVALID' })
    expect(workInProgressRefusal({ number: 'WO-1', status: 'IN_PROGRESS', sameStyle: true })).toBeNull()
    expect(workInProgressRefusal({ number: 'WO-1', status: 'CLOSED', sameStyle: true })).toMatchObject({ code: 'WORK_ORDER_NOT_OPEN' })
    expect(workInProgressRefusal({ number: 'WO-1', status: 'RELEASED', sameStyle: false })).toMatchObject({ code: 'WORK_ORDER_NOT_OPEN' })
  })
})

describe('declarations', () => {
  it('the permissions are declared and given to templates; the events name no person or money', () => {
    for (const name of PRODUCT_CHANGES_PERMISSIONS) expect(FACTORY_PERMISSIONS.isDeclared(name)).toBe(true)
    expect(PRODUCT_CHANGES_ADDS.production_manager).toContain('product.changes.approve')
    expect(PRODUCT_CHANGES_ADDS.sales).not.toContain('product.changes.manage')
    expect(events.map((event) => event.type)).toEqual(['change_request.raised', 'change_request.changed', 'change_order.changed'])
    for (const event of events) expect(Object.keys(event.payload.shape).join(' ')).not.toMatch(/worker|amount|price|cost/i)
  })
})

// owr-s4-eb (BLOCKS.md E13; the lead's pick A): "Send back to draft" — only one waiting for approval, or approved.
describe('Send back to draft (owr-s4-eb)', () => {
  it('sends back one SUBMITTED or APPROVED; refuses every other state in words', () => {
    for (const status of ['SUBMITTED', 'APPROVED'] as const) expect(sendBackRefusal({ number: 'ECO-1', status })).toBeNull()
    for (const status of ['DRAFT', 'REJECTED', 'RELEASED', 'CANCELLED'] as const) expect(sendBackRefusal({ number: 'ECO-1', status })).toMatchObject({ code: 'ORDER_MOVE' })
    expect(sendBackWords({ number: 'ECO-1', status: 'APPROVED', revision: 3 })).toBe('Change order ECO-1 is approved: version 3 is frozen. Sent back to draft, it changes again; its decisions so far are cleared and its approvers decide again after Submit.')
  })
})
