import { describe, expect, it } from 'vitest'
import type { Actor, Grant } from '../core/permissions'
import { EVENT_CATALOGUE } from '../events/catalogue'
import { isMoneyField } from '../events/define'
import type { EventEnvelope } from '../events/envelope'
import { liveMessageFor, liveViewFor } from '../events/live'

/**
 * owr-s5-2 step 1 (lane owr-, S5 the floor; plan.md § 1 "Floor": live Do this first · Will be late; R4 § 6) — the contract of the two
 * new live events (written, run at the end: the Owner's rule). Strict payloads of ids; the work order's customer's id for the office's
 * live wall (B-PR-09), never a live field; no person, no device, no reason, no money (events/define.ts MONEY); the floor receives them
 * with floor.work at its own site only, the office with workorders.view within its customers. Every id is made up.
 */

const TENANT = '0190a000-0000-7000-8000-000000000001'
const COMPANY = '0190a000-0000-7000-8000-0000000000c1'
const SITE = '0190a000-0000-7000-8000-0000000000a1'
const OTHER_SITE = '0190a000-0000-7000-8000-0000000000a2'
const WO = '0190a000-0000-7000-8000-0000000000d1'
const B1 = '0190a000-0000-7000-8000-0000000000b1'
const B2 = '0190a000-0000-7000-8000-0000000000b2'
const WARNING = '0190a000-0000-7000-8000-0000000000f1'
const BRAND_A = '0190a000-0000-7000-8000-0000000000e1'
const BRAND_B = '0190a000-0000-7000-8000-0000000000e2'

// owr-s5-ov-c4 (BLOCKS.md C41): + the quality inspector's send back (the team leader is told), the same contract.
const TYPES = ['production.basket_flag_changed', 'production.basket_late_told', 'production.basket_late_changed', 'production.basket_sent_back', 'production.design_on_floor_changed'] as const
const definitionOf = (type: (typeof TYPES)[number]) => EVENT_CATALOGUE.get(type, 1)

const FLAG = { workOrderId: WO, partyId: BRAND_A, bundleIds: [B1, B2], kind: 'FIRST', on: true }
const LATE = { workOrderId: WO, partyId: BRAND_A, warningId: WARNING, bundleId: null, bundleIds: [B1, B2] }
const SENT_BACK = { workOrderId: WO, partyId: BRAND_A, groupId: WARNING, bundleIds: [B1] }
const PAYLOAD: Record<(typeof TYPES)[number], Record<string, unknown>> = { 'production.basket_flag_changed': FLAG, 'production.basket_late_told': LATE, 'production.basket_late_changed': { workOrderId: WO, partyId: BRAND_A, warningId: WARNING, bundleId: B1 }, 'production.basket_sent_back': SENT_BACK, 'production.design_on_floor_changed': { workOrderId: WO, partyId: BRAND_A } }

/** Keys that would name a person, a device, a reason or a customer in words: never on these events. */
const NOT_ON_A_FLOOR_EVENT = ['workerId', 'employeeId', 'deviceId', 'userId', 'actorId', 'reason', 'days', 'name', 'customerCode', 'code', 'words']

const envelope = (type: (typeof TYPES)[number], payload: unknown, scope: Partial<EventEnvelope> = {}): EventEnvelope => ({
  eventId: '0190a000-0000-7000-8000-0000000000aa',
  type,
  version: 1,
  context: 'production',
  tenantId: TENANT,
  companyId: COMPANY,
  siteId: SITE,
  subject: WO,
  correlationId: 'req-owr-s5-2',
  causationId: null,
  source: 'production.flagBaskets',
  occurredAt: '2026-11-30T09:00:00.000Z',
  payload,
  ...scope,
})

const floorRole: Grant = { permissions: ['floor.work'], companies: 'all', sites: 'all', parties: 'all' }
const floor = (siteId = SITE, grants: Grant[] = [floorRole]): Actor => ({ audience: 'floor', tenantId: TENANT, siteId, grants })
const office = (parties: Grant['parties'], permissions: Grant['permissions'] = ['workorders.view']): Actor => ({ audience: 'office', tenantId: TENANT, grants: [{ permissions, companies: 'all', sites: 'all', parties }] })

describe('owr-s5-2 — the two live basket events (contract)', () => {
  it.each(TYPES)('%s is declared once, version 1, with a strict payload of the production module', (type) => {
    const definition = definitionOf(type)
    expect(definition.context).toBe('production')
    expect(definition.version).toBe(1)
    expect(definition.payload.safeParse(PAYLOAD[type]).success).toBe(true)
    // Strict: an unknown key fails loudly at the writer (a person or a device could never slip in).
    for (const key of ['workerId', 'deviceId', 'reason']) expect(definition.payload.safeParse({ ...PAYLOAD[type], [key]: 'x' }).success, `${type}: ${key}`).toBe(false)
  })

  it.each(TYPES)('%s: ids only — no person, device, reason, words or money key; every live field an id', (type) => {
    const definition = definitionOf(type)
    const keys = Object.keys(definition.payload.shape)
    for (const key of keys) {
      expect(NOT_ON_A_FLOOR_EVENT, `${type}: ${key}`).not.toContain(key)
      expect(isMoneyField(key), `${type}: ${key}`).toBe(false)
    }
    expect(definition.live).toMatchObject({ permission: 'workorders.view', floor: 'floor.work' })
    for (const field of definition.live!.fields) expect(field, `${type}: a live field is an id`).toMatch(/Ids?$/)
  })

  it.each(TYPES)('%s names its work order\'s customer by id (optional, nullable) for the wall, never copied to the browser', (type) => {
    const definition = definitionOf(type)
    const field = definition.payload.shape.partyId
    expect(field).toBeDefined()
    expect(field!.safeParse(BRAND_A).success).toBe(true)
    expect(field!.safeParse(null).success).toBe(true)
    expect(field!.safeParse(undefined).success).toBe(true)
    expect(field!.safeParse('Made-up Racing').success).toBe(false)
    expect(definition.live!.fields).not.toContain('partyId')
  })

  it('a flag change names at least one basket; a late warning names its one basket or none (the whole work order)', () => {
    const flag = definitionOf('production.basket_flag_changed')
    expect(flag.payload.safeParse({ ...FLAG, bundleIds: [] }).success).toBe(false)
    expect(flag.payload.safeParse({ ...FLAG, kind: 'LATER' }).success).toBe(false)
    const late = definitionOf('production.basket_late_told')
    expect(late.payload.safeParse({ ...LATE, bundleId: B1, bundleIds: [B1] }).success).toBe(true)
    expect(late.payload.safeParse({ ...LATE, bundleId: 'B-0431' }).success).toBe(false)
    // owr-s5-ov-c4 (C41): a send back names its act and at least one basket.
    const sent = definitionOf('production.basket_sent_back')
    expect(sent.payload.safeParse({ ...SENT_BACK, bundleIds: [] }).success).toBe(false)
    expect(sent.payload.safeParse({ ...SENT_BACK, groupId: 'B-0431' }).success).toBe(false)
  })
})

describe('owr-s5-2 — who receives them live (walls)', () => {
  it.each(TYPES)('%s reaches a floor device of its own site with floor.work, with ids only', (type) => {
    const definition = definitionOf(type)
    const message = liveMessageFor(envelope(type, PAYLOAD[type]), definition)!
    const view = liveViewFor(message, floor(), EVENT_CATALOGUE)
    expect(view).not.toBeNull()
    expect(Object.keys(view!.fields).sort()).toEqual([...definition.live!.fields].sort())
    expect(view!.fields).not.toHaveProperty('partyId')
    expect(JSON.stringify(view)).not.toContain(BRAND_A)
  })

  it.each(TYPES)('%s never reaches another site\'s device, nor a device without floor.work', (type) => {
    const message = liveMessageFor(envelope(type, PAYLOAD[type]), definitionOf(type))!
    expect(liveViewFor(message, floor(OTHER_SITE), EVENT_CATALOGUE)).toBeNull()
    expect(liveViewFor(message, floor(SITE, [{ permissions: ['production.scan'], companies: 'all', sites: 'all', parties: 'all' }]), EVENT_CATALOGUE)).toBeNull()
  })

  it.each(TYPES)('%s: the brand wall — an office person of brand B never receives brand A\'s; brand A\'s and every brand\'s do', (type) => {
    const message = liveMessageFor(envelope(type, PAYLOAD[type]), definitionOf(type))!
    expect(liveViewFor(message, office([BRAND_B]), EVENT_CATALOGUE)).toBeNull()
    expect(liveViewFor(message, office([BRAND_A]), EVENT_CATALOGUE)).not.toBeNull()
    expect(liveViewFor(message, office('all'), EVENT_CATALOGUE)).not.toBeNull()
    // Without the work orders' read, nothing.
    expect(liveViewFor(message, office('all', ['orders.view']), EVENT_CATALOGUE)).toBeNull()
  })

  it.each(TYPES)('%s of a work order of no customer reaches only people of every customer', (type) => {
    const message = liveMessageFor(envelope(type, { ...PAYLOAD[type], partyId: null }), definitionOf(type))!
    expect(liveViewFor(message, office([BRAND_A]), EVENT_CATALOGUE)).toBeNull()
    expect(liveViewFor(message, office('all'), EVENT_CATALOGUE)).not.toBeNull()
  })
})
