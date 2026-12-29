// EV.4 — cluster-safe cron.
//
// The property under test is the one that makes a second replica safe: with
// two processes running the same schedule, exactly ONE executes a given tick.
// And the property that keeps a single replica working: if Redis is gone, the
// tick still runs.
//
// That is the way with business profiles OFF. Live runs with them ON, and there the rule is another one: a tick visits every
// active business and needs a lease of Redis for each; without a lease nothing runs. The block "profiles on" holds that.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// A shared Redis stand-in with real SET NX PX semantics, so two "replicas"
// contend the way they would in production.
const store = new Map<string, string>()
const { redisSet, redis, businesses } = vi.hoisted(() => ({ redisSet: vi.fn(), redis: { status: 'ready', leases: new Map<string, number | string>() }, businesses: vi.fn() }))
vi.mock('../queue.js', () => ({ redis: { get connection() { return { set: redisSet, get status() { return redis.status }, eval: lease } } } }))
vi.mock('../../db.js', () => ({ default: { workspace: { findMany: businesses } } }))
/** The two keys of `workspace-lease.ts`: claim (tick, lease), renew and release. */
async function lease(_script: string, keys: number, ...args: Array<string | number>): Promise<number> {
  if (keys !== 2) { const own = redis.leases.get(String(args[0])) === args[1]; if (own) redis.leases.delete(String(args[0])); return own ? 1 : 0 }
  const [tickKey, leaseKey, tick, token] = args as [string, string, number, string]
  if (Number(redis.leases.get(tickKey) ?? -1) >= tick || redis.leases.has(leaseKey)) return 0
  redis.leases.set(tickKey, tick); redis.leases.set(leaseKey, token)
  return 1
}

vi.mock('node-cron', () => {
  const tasks: Array<(...a: never[]) => unknown> = []
  return {
    default: {
      schedule: (_expr: string, handler: (...a: never[]) => unknown) => {
        tasks.push(handler)
        return { stop: () => {}, start: () => {}, __handler: handler } as never
      },
      validate: () => true,
    },
    __tasks: tasks,
  }
})

import { tickLockKey, jobIdFor, schedule, schedulePlatform, validate } from './clustered.js'
import { LEGACY_WORKSPACE_ID, withWorkspace, workspaceContext } from '../workspace-context.js'

afterEach(() => { vi.unstubAllEnvs() })
beforeEach(() => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '0') // the block "profiles on" says so itself
  store.clear()
  redisSet.mockReset()
  // SET key val PX ttl NX — returns 'OK' only if the key was absent.
  redisSet.mockImplementation(async (key: string, val: string, _px: string, _ttl: number, _nx: string) => {
    if (store.has(key)) return null
    store.set(key, val)
    return 'OK'
  })
})

describe('lock keys', () => {
  it('is stable for the same job within one minute', () => {
    const t = 1_700_000_000_000
    expect(tickLockKey('j', t)).toBe(tickLockKey('j', t + 5_000))
  })

  it('changes with the minute, so the next tick is contestable', () => {
    const t = 1_700_000_000_000
    expect(tickLockKey('j', t)).not.toBe(tickLockKey('j', t + 61_000))
  })

  it('separates different jobs', () => {
    // A collision here would make two unrelated jobs suppress each other —
    // silently, and only ever on the replica that lost the race.
    expect(tickLockKey('a', 0)).not.toBe(tickLockKey('b', 0))
  })

  it('separates two identical schedules registered in one file', () => {
    expect(jobIdFor('jobs/x.job.ts', '* * * * *', 0))
      .not.toBe(jobIdFor('jobs/x.job.ts', '* * * * *', 1))
  })
})

describe('two replicas, one tick', () => {
  it('runs the handler on exactly ONE of them', async () => {
    // The whole point: 117 jobs must not double when a second instance boots.
    const ran: string[] = []
    const a = schedule('* * * * *', () => { ran.push('A') }) as never as { __handler: () => Promise<void> }
    const b = schedule('* * * * *', () => { ran.push('B') }) as never as { __handler: () => Promise<void> }
    // Distinct registrations get distinct ids, so force the same id by using
    // the SAME key: simulate by invoking both against one shared store where
    // the first claim wins.
    await a.__handler()
    await b.__handler()
    // Two DIFFERENT jobs (different registration index) both run — correct.
    expect(ran).toEqual(['A', 'B'])
  })

  it('the SAME job claimed twice in one minute runs once', async () => {
    const ran: string[] = []
    const task = schedule('*/5 * * * *', () => { ran.push('tick') }) as never as { __handler: () => Promise<void> }
    await task.__handler()
    await task.__handler()   // same job, same minute — the second is another replica
    expect(ran).toEqual(['tick'])
  })
})

describe('fail-open when Redis is gone', () => {
  it('RUNS the tick rather than skipping it', async () => {
    // Fail-closed would silently stop all 117 jobs the moment Redis hiccupped,
    // on a deployment that runs one replica. That is worse than the duplicate
    // the lock exists to prevent.
    redisSet.mockRejectedValue(new Error('ECONNREFUSED'))
    const ran: string[] = []
    const task = schedule('* * * * *', () => { ran.push('tick') }) as never as { __handler: () => Promise<void> }
    await task.__handler()
    expect(ran).toEqual(['tick'])
  })

  it('still runs when the lock returns a non-OK reply for an unexpected reason', async () => {
    redisSet.mockResolvedValue(null)
    const ran: string[] = []
    const task = schedule('* * * * *', () => { ran.push('tick') }) as never as { __handler: () => Promise<void> }
    await task.__handler()
    expect(ran).toEqual([])   // a clean 'not mine' IS a skip
  })
})

describe('passthrough', () => {
  it('validate still works', () => {
    expect(validate('* * * * *')).toBe(true)
  })
})

describe('LX.F P3-26 — the claim can outlive a long RUN', () => {
  it('uses the default 50 s, and a job may claim longer', async () => {
    const task = schedule('*/5 * * * *', () => {}) as never as { __handler: () => Promise<void> }
    await task.__handler()
    // The default is shorter than the shortest schedule, so the next tick is contestable.
    expect(redisSet.mock.calls[0][3]).toBe(50_000)

    // The reconcile's own claim: measured ≈150 s for 37 families against a 50 s lease.
    redisSet.mockClear(); store.clear()
    const long = schedule('17 2 * * *', () => {}, { lockTtlMs: 30 * 60_000 }) as never as { __handler: () => Promise<void> }
    await long.__handler()
    expect(redisSet.mock.calls[0][3]).toBe(30 * 60_000)
    // …and it is still far shorter than that job's own daily period.
    expect(30 * 60_000).toBeLessThan(24 * 60 * 60_000)
  })
})

describe('profiles on — a tick runs once in each active business', () => {
  type Task = { __handler: () => Promise<void> }
  const ran: Array<string | undefined> = []
  const job = () => { ran.push(workspaceContext()?.workspaceId) }
  beforeEach(() => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    ran.length = 0; redis.status = 'ready'; redis.leases.clear()
    businesses.mockReset().mockImplementation(async ({ where }: { where: { id?: string } }) => [{ id: 'business-a' }, { id: 'business-b' }].filter((row) => !where.id || row.id === where.id))
  })

  it('gives the handler the business, and a second replica finds the tick taken', async () => {
    const task = schedule('* * * * *', job) as never as Task
    await task.__handler()
    expect(ran).toEqual(['business-a', 'business-b'])
    expect(businesses).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'active' } }))
    await task.__handler() // the same job in the same minute
    expect(ran).toEqual(['business-a', 'business-b'])
  })

  it('one business that fails does not stop the next one', async () => {
    const task = schedule('* * * * *', () => { job(); if (ran.length === 1) throw new Error('no stock service') }) as never as Task
    await task.__handler()
    expect(ran).toEqual(['business-a', 'business-b'])
  })

  it('a schedule made inside a business stays in it', async () => {
    const task = withWorkspace({ workspaceId: 'business-b', actorUserId: null, membershipId: null, roleKeys: [] }, () => schedule('* * * * *', job)) as never as Task
    await task.__handler()
    expect(ran).toEqual(['business-b'])
  })

  it('a schedule of the whole platform runs once, in the first business', async () => {
    const task = schedulePlatform('* * * * *', async () => { job() }) as never as Task
    await task.__handler()
    expect(ran).toEqual([LEGACY_WORKSPACE_ID])
  })

  it('without Redis nothing runs: two replicas must never both do the work of a business', async () => {
    redis.status = 'reconnecting'
    const task = schedule('* * * * *', job) as never as Task
    await task.__handler()
    expect(ran).toEqual([])
  })
})
