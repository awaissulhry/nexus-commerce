/**
 * FBA v3 FB-5 — the one listener of `supply.status_changed`.
 *
 *   live       each replica's inbound and outbound bus intake hands the durable fact to its SSE as
 *              { type, productId, sku, level, nextPage, fromLevel, cause, at, ts }; NEXUS_DISABLE_SUPPLY_STATUS=1 drops it
 *   wanted     the FBA lane at risk (Out / Critical / Low with the next step on Outbound › FBA), or a receipt that made the
 *              SKU sellable again; anything else runs nothing
 *   gates      env NEXUS_ENABLE_FBA_LOW_STOCK_RUN off (default) → nothing; Watch / Off / kill switch → nothing; an event
 *              older than 6 h → nothing; NEXUS_DISABLE_SUPPLY_STATUS=1 → nothing
 *   idempotent the same event twice → the same jobId → ONE job (BullMQ drops the second; the fake queue below does the same)
 *   jobId      per business, SKU and ROME day: two events either side of Rome midnight differ even on one UTC day; two on
 *              one Rome day share it even across UTC midnight; BullMQ accepts it
 *   no booking the listener imports nothing that books, confirms, sends or calls Amazon
 *   alerts     (FB-7) every delivery goes to the alert sender once, also when the FBA run is off; an alert failure is
 *              thrown after the FBA step ran, so the broker redelivers (the sender's dedupe makes that harmless)
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Job } from 'bullmq'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventEnvelope, EventPayload } from '@nexus/events'
import { InMemoryBroker } from '../../lib/events/broker.js'
import { closeBroker, setBroker } from '../../lib/events/index.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import {
  handleSupplyStatusChanged as handleInBusiness, lowStockJobId, romeDayOf, setSupplyListenerDeps, wantsLowStockRun, type FbaLowStockJobData,
} from './supply-listener.service.js'
import { toSupplyLive } from './supply-live.js'

type Payload = EventPayload<'supply.status_changed'>
/** The broker runs every delivery inside the event's business (lib/events/subscribe.ts); so do these tests. */
const handleSupplyStatusChanged: typeof handleInBusiness = (envelope) =>
  withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, () => handleInBusiness(envelope))
const NOW = new Date('2026-12-14T10:00:00.000Z')
const payload = (over: Partial<Payload> = {}): Payload => ({
  productId: 'prod-1', sku: 'GALE-JKT-GRY-M',
  from: { level: 'OK', nextPage: null },
  to: { level: 'LOW', nextPage: 'outbound', nextWords: 'Send 40 to Amazon' },
  cause: 'movement', at: NOW.toISOString(), ...over,
})
const envelope = (p: Payload, id: string = randomUUID()): EventEnvelope => ({
  id, type: 'supply.status_changed', version: 1, occurredAt: p.at, accountId: null, subject: p.productId,
  correlationId: randomUUID(), causationId: null, source: 'other-replica', payload: p,
})

/** BullMQ's behaviour that matters here: a second add with a job id already taken adds nothing. */
const jobs = new Map<string, FbaLowStockJobData>()
const adds: string[] = []
const gate = { ok: true, why: null as string | null }
const allowed = vi.fn(async () => ({ ...gate }))
const sendAlerts = vi.fn(async () => undefined as unknown)

beforeEach(() => {
  jobs.clear()
  adds.length = 0
  allowed.mockClear()
  sendAlerts.mockReset()
  sendAlerts.mockImplementation(async () => undefined)
  Object.assign(gate, { ok: true, why: null })
  vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '1')
  vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '0')
  setSupplyListenerDeps({
    allowed,
    enqueue: async (data, jobId) => { adds.push(jobId); if (!jobs.has(jobId)) jobs.set(jobId, data) },
    now: () => NOW,
    sendAlerts,
  })
})
afterEach(() => {
  setSupplyListenerDeps(null)
  vi.unstubAllEnvs()
})

describe('the on-low-stock FBA run', () => {
  it('the same event delivered twice (relay retry, outbox prune double-fire) makes ONE job', async () => {
    const e = envelope(payload())
    expect(await handleSupplyStatusChanged(e)).toBe('enqueued')
    expect(await handleSupplyStatusChanged(e)).toBe('enqueued')
    expect(adds).toHaveLength(2)
    expect(new Set(adds).size).toBe(1)
    expect([...jobs.values()]).toEqual([{ productId: 'prod-1', sku: 'GALE-JKT-GRY-M', day: '2026-12-14', level: 'LOW', cause: 'movement', eventId: e.id }])
  })

  it('a second change of the same SKU the same Rome day adds nothing; another SKU gets its own job', async () => {
    await handleSupplyStatusChanged(envelope(payload()))
    await handleSupplyStatusChanged(envelope(payload({ to: { level: 'CRITICAL', nextPage: 'outbound', nextWords: 'Send 60 to Amazon' } })))
    await handleSupplyStatusChanged(envelope(payload({ productId: 'prod-2', sku: 'AIREON-VEST-YEL-L' })))
    expect(jobs.size).toBe(2)
  })

  it('jobId is per Rome day: either side of Rome midnight differs on one UTC day, one Rome day spans UTC midnight', () => {
    // Winter: Rome = UTC+1. 22:30Z = 23:30 Rome (14th), 23:30Z = 00:30 Rome (15th), 08:00Z on the 15th = the 15th.
    expect(romeDayOf(new Date('2026-12-14T22:30:00Z'))).toBe('2026-12-14')
    expect(romeDayOf(new Date('2026-12-14T23:30:00Z'))).toBe('2026-12-15')
    expect(romeDayOf(new Date('2026-12-15T08:00:00Z'))).toBe('2026-12-15')
    // Summer: Rome = UTC+2. 22:30Z = 00:30 Rome the next day.
    expect(romeDayOf(new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
    expect(romeDayOf(new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02')
    expect(lowStockJobId('ws1', 'prod-1', '2026-12-15')).toBe('fba-low-stock-ws1-prod-1-2026-12-15')
  })

  it('crossing Rome midnight: the event\'s own time picks the day, so a redelivery the next morning keeps its job id', async () => {
    const late = new Date('2026-12-14T22:50:00Z') // 23:50 Rome, the 14th
    setSupplyListenerDeps({ allowed, enqueue: async (_d, id) => { adds.push(id) }, now: () => new Date('2026-12-15T01:00:00Z'), sendAlerts })
    const e = envelope(payload({ at: late.toISOString() }))
    await handleSupplyStatusChanged(e)
    await handleSupplyStatusChanged(envelope(payload({ at: '2026-12-14T23:10:00Z' }))) // 00:10 Rome, the 15th
    expect(adds[0]).toMatch(/-2026-12-14$/)
    expect(adds[1]).toMatch(/-2026-12-15$/)
  })

  it('the job id passes BullMQ, also with the business prefix WorkspaceQueue adds', () => {
    const refusal = (jobId: string) => {
      const queue = { opts: {}, keys: {}, toKey: (k: string) => k, qualifiedName: 'bull:check', client: Promise.resolve({}) }
      try {
        const job = new Job(queue as never, 'check', {}, { jobId })
        ;(job as unknown as { validateOptions(d: unknown): void }).validateOptions(job.asJSON())
        return null
      } catch (error) { return (error as Error).message }
    }
    const id = lowStockJobId('nexus_legacy_workspace', 'cmuq0qwvo0033n7s4gs9klmj5', '2026-12-14')
    expect(id).not.toContain(':')
    expect(refusal(id)).toBeNull()
    expect(refusal(`w_nexus_legacy_workspace_${id}`)).toBeNull()
  })

  it('a receipt that made the SKU sellable again runs, even when its next step is not on Outbound', async () => {
    const p = payload({ cause: 'receive', from: { level: 'OUT', nextPage: 'inbound' }, to: { level: 'OK', nextPage: null, nextWords: 'Nothing to do' } })
    expect(wantsLowStockRun(p)).toBe('RECEIPT')
    expect(await handleSupplyStatusChanged(envelope(p))).toBe('enqueued')
    expect([...jobs.values()][0]).toMatchObject({ cause: 'receive', level: 'OK' })
  })

  it('runs only for the FBA lane at risk or a receipt out of Out', () => {
    expect(wantsLowStockRun(payload({ to: { level: 'OUT', nextPage: 'outbound', nextWords: 'x' } }))).toBe('LOW_STOCK')
    expect(wantsLowStockRun(payload({ to: { level: 'CRITICAL', nextPage: 'outbound', nextWords: 'x' } }))).toBe('LOW_STOCK')
    // The own lane acts (a PO, an inbound): not an FBA send.
    expect(wantsLowStockRun(payload({ to: { level: 'LOW', nextPage: 'replenishment', nextWords: 'x' } }))).toBeNull()
    expect(wantsLowStockRun(payload({ to: { level: 'OK', nextPage: null, nextWords: 'x' } }))).toBeNull()
    expect(wantsLowStockRun(payload({ to: { level: 'OVER', nextPage: 'outbound', nextWords: 'x' } }))).toBeNull()
    // A receipt that leaves it Out, or a movement out of Out, is not the receipt case.
    expect(wantsLowStockRun(payload({ cause: 'receive', from: { level: 'OUT', nextPage: 'inbound' }, to: { level: 'OUT', nextPage: 'inbound', nextWords: 'x' } }))).toBeNull()
    expect(wantsLowStockRun(payload({ cause: 'movement', from: { level: 'OUT', nextPage: 'inbound' }, to: { level: 'OK', nextPage: null, nextWords: 'x' } }))).toBeNull()
  })

  it('env NEXUS_ENABLE_FBA_LOW_STOCK_RUN off (the default) → nothing, not even the gate read', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '')
    expect(await handleSupplyStatusChanged(envelope(payload()))).toBe('run-off')
    vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '0')
    expect(await handleSupplyStatusChanged(envelope(payload()))).toBe('run-off')
    expect(allowed).not.toHaveBeenCalled()
    expect(adds).toEqual([])
  })

  it('NEXUS_DISABLE_SUPPLY_STATUS=1 → nothing at all', async () => {
    vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '1')
    expect(await handleSupplyStatusChanged(envelope(payload()))).toBe('disabled')
    expect(allowed).not.toHaveBeenCalled()
    expect(adds).toEqual([])
  })

  it('Watch, Off or the kill switch (the gate says no) → nothing', async () => {
    for (const why of ['The business level is OBSERVE', 'The business level is OFF', 'Stopped by kill switch']) {
      Object.assign(gate, { ok: false, why })
      expect(await handleSupplyStatusChanged(envelope(payload()))).toBe('not-allowed')
    }
    expect(adds).toEqual([])
  })

  it('an event older than 6 h (a replayed backlog) → nothing', async () => {
    expect(await handleSupplyStatusChanged(envelope(payload({ at: '2026-12-14T03:00:00.000Z' })))).toBe('too-old')
    expect(adds).toEqual([])
  })

  it('a failed enqueue throws, so the broker redelivers the event', async () => {
    setSupplyListenerDeps({ allowed, enqueue: async () => { throw new Error('redis down') }, now: () => NOW, sendAlerts })
    await expect(handleSupplyStatusChanged(envelope(payload()))).rejects.toThrow('redis down')
  })

  it('alerts (FB-7): every delivery reaches the alert sender once, also with the FBA run off; not when supply is off', async () => {
    const e = envelope(payload())
    await handleSupplyStatusChanged(e)
    vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '0')
    expect(await handleSupplyStatusChanged(e)).toBe('run-off')
    expect(sendAlerts).toHaveBeenCalledTimes(2)
    expect(sendAlerts).toHaveBeenCalledWith(e)
    vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '1')
    await handleSupplyStatusChanged(e)
    expect(sendAlerts).toHaveBeenCalledTimes(2)
  })

  it('alerts (FB-7): a failed alert step still lets the FBA run go, then throws so the broker redelivers', async () => {
    sendAlerts.mockImplementation(async () => { throw new Error('database down') })
    await expect(handleSupplyStatusChanged(envelope(payload()))).rejects.toThrow('database down')
    expect(jobs.size).toBe(1)
  })

  it('never books, confirms, sends or calls Amazon: the listener and its worker import none of it', () => {
    for (const file of ['supply-listener.service.ts', '../../workers/fba-low-stock.worker.ts']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8')
      expect(source).not.toMatch(/from '[^']*(fba-inbound|gateway|draft\.service|proposals\.service|send\.service)[^']*'/)
      expect(source).not.toMatch(/import\('[^']*(fba-inbound|gateway|draft\.service|proposals\.service|send\.service)[^']*'\)/)
    }
  })
})

describe('live pages (SSE through the inbound and outbound buses)', () => {
  let broker: InMemoryBroker
  beforeEach(async () => {
    // The bus's check of who may listen (a live membership) has its own tests; these prove what the message holds.
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '0')
    await closeBroker()
    broker = new InMemoryBroker()
    setBroker(broker)
  })
  afterEach(async () => { await closeBroker() })

  it('the lean message: type, productId, sku, level, nextPage (+ fromLevel, cause, at, ts)', () => {
    const ts = Date.parse(NOW.toISOString())
    expect(toSupplyLive({ type: 'supply.status_changed', ts, ...payload() })).toEqual({
      type: 'supply.status_changed', productId: 'prod-1', sku: 'GALE-JKT-GRY-M', level: 'LOW', nextPage: 'outbound',
      fromLevel: 'OK', cause: 'movement', at: NOW.toISOString(), ts,
    })
    expect(toSupplyLive({ type: 'supply.status_changed', ts, ...payload({ from: null }) })?.fromLevel).toBeNull()
  })

  it('a durable supply.status_changed from the relay reaches the inbound (Stock, Inbound, Replenishment) and outbound (FBA) SSE', async () => {
    const inbound = await import('../inbound-events.service.js')
    const outbound = await import('../outbound-events.service.js')
    await inbound.startInboundEventIntake()
    await outbound.startOutboundEventIntake()
    const seenIn: unknown[] = []
    const seenOut: unknown[] = []
    const offIn = inbound.subscribeInboundEvents((e) => seenIn.push(e))
    const offOut = outbound.subscribeOutboundEvents((e) => seenOut.push(e))
    try {
      await broker.publish([envelope(payload())])
      const want = { type: 'supply.status_changed', productId: 'prod-1', sku: 'GALE-JKT-GRY-M', level: 'LOW', nextPage: 'outbound', fromLevel: 'OK' }
      expect(seenIn).toEqual([expect.objectContaining(want)])
      expect(seenOut).toEqual([expect.objectContaining(want)])
      // Lean: none of the payload's nested shape goes to the browser.
      expect(seenIn[0]).not.toHaveProperty('to')

      vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '1')
      await broker.publish([envelope(payload())])
      expect(seenIn).toHaveLength(1)
      expect(seenOut).toHaveLength(1)
    } finally {
      offIn(); offOut()
      await inbound.stopInboundEventIntake()
      await outbound.stopOutboundEventIntake()
    }
  })
})
