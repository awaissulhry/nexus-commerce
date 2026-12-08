import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { LivePlan } from '../../planning/readiness/service'

/**
 * gh-s4-speed-material-memo (speed sweep S1c; lead 43 picked A): the floor's material flags read the site's whole live plan
 * (planning/readiness livePlanOf: about 46 queries) for every tablet's poll, every 30 s, and My work read it a second time in the
 * same poll. This memo keeps that plan per site for at most 30 s, so the tablets of one site share one read.
 *
 *   key        the tenant, the company and the site: two companies (or tenants) never share a plan, whatever their site ids
 *   what       FACTS only: the site's plan as the tenant's system view reads it, the same for every floor caller of the site.
 *              What each caller sees of it is decided after it, per call, exactly as before: its own list (read in its own
 *              scope) names the work orders whose flags it shows
 *   ceiling    30 s from the start of the read (a monotonic clock, not the date); another business day reads again
 *   dropped    at once by a plan event of the site in this process, after its command committed: a run, a line made firm or
 *              planned again, a work order released (`dropMaterialMemo`)
 *
 * One process holds it. Another replica, the worker or the scheduler (the nightly run) cannot drop it here: their change shows at
 * the latest when the 30 s ceiling ends, as a tablet's next poll (every 30 s) would show it anyway. A change of stock, a
 * reservation or a purchase order (no plan event) shows the same way, within 30 s.
 */

export interface SiteKey {
  readonly tenantId: string
  readonly companyId: string
  readonly siteId: string
}

export const MATERIAL_MEMO_CEILING_MS = 30_000

interface Held<T> {
  readonly since: number
  readonly today: BusinessDate
  readonly value: T
}

export class SiteMemo<T> {
  readonly #held = new Map<string, Held<T>>()
  /** The read under way per key: a drop forgets it, so a read the drop overtook is not kept. */
  readonly #reading = new Map<string, object>()
  readonly #ceilingMs: number
  readonly #clock: () => number

  constructor(ceilingMs: number, clock: () => number = () => performance.now()) {
    this.#ceilingMs = ceilingMs
    this.#clock = clock
  }

  /** The site's value for this business day: the one held when younger than the ceiling, else `read()` (then held). */
  async get(key: SiteKey, today: BusinessDate, read: () => Promise<T>): Promise<T> {
    const id = keyOf(key)
    const since = this.#clock()
    const found = this.#held.get(id)
    if (found && found.today === today && since - found.since < this.#ceilingMs) return found.value
    for (const [other, held] of this.#held) if (since - held.since >= this.#ceilingMs) this.#held.delete(other)
    const token = {}
    this.#reading.set(id, token)
    try {
      const value = await read()
      if (this.#reading.get(id) === token) this.#held.set(id, { since, today, value })
      return value
    } finally {
      if (this.#reading.get(id) === token) this.#reading.delete(id)
    }
  }

  /** Forgets the site's value, and a read under way: the next call reads again. */
  drop(key: SiteKey): void {
    const id = keyOf(key)
    this.#held.delete(id)
    this.#reading.delete(id)
  }

  /** Whether the site's value is held (tests). */
  holds(key: SiteKey): boolean {
    return this.#held.has(keyOf(key))
  }
}

const keyOf = (key: SiteKey): string => JSON.stringify([key.tenantId, key.companyId, key.siteId])

/** The floor's material facts: each site's live plan (./world.ts floorMaterialFlags). */
export const materialMemo = new SiteMemo<LivePlan>(MATERIAL_MEMO_CEILING_MS)

/** A plan event of the site committed (a run, a line made firm or planned again, a release): its floor flags read the plan again. */
export function dropMaterialMemo(key: SiteKey): void {
  materialMemo.drop(key)
}
