/**
 * EXP-2 — scheduled exports, safely: the allowed list and the public-address check (at save and on every send), the
 * run's delivery result, the schedule's person (session only; "Save again" with an audit row), and what the list says.
 * Mock Prisma, fake DNS answers and a fake https server (nothing leaves the machine).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'

const net = vi.hoisted(() => ({
  dns: new Map<string, string[]>(),
  answer: 200,
  posts: [] as { host: string; headers: Record<string, string>; bytes: number }[],
}))

vi.mock('node:dns/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns/promises')>()
  const lookup = async (hostname: string) => {
    const answers = net.dns.get(hostname) ?? (/^[\d.]+$/.test(hostname) ? [hostname] : undefined)
    if (!answers) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' })
    return answers.map((address) => ({ address, family: 4 }))
  }
  return { ...real, default: { ...real, lookup }, lookup }
})

function fakeRequest(url: URL, options: { headers: Record<string, string> }, callback: (res: unknown) => void) {
  const request = Object.assign(new EventEmitter(), {
    end(body: Uint8Array) {
      net.posts.push({ host: url.hostname, headers: options.headers, bytes: body.byteLength })
      queueMicrotask(() => callback(Object.assign(Readable.from([]), { statusCode: net.answer, headers: {} })))
    },
    destroy() {},
  })
  return request
}
vi.mock('node:https', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:https')>()
  return { ...real, default: { ...real, request: fakeRequest }, request: fakeRequest }
})

import { ScheduledExportService, webhookRefusal } from './scheduled-export.service.js'
import { SafeFetchError, assertPublicUrl, safePost } from './net/safe-fetch.js'

const COLUMNS = [{ id: 'sku', label: 'SKU' }, { id: 'costPrice', label: 'Cost price' }]

function makeDb() {
  const schedules = new Map<string, Record<string, unknown>>()
  const jobs = new Map<string, Record<string, unknown>>()
  const audits: Record<string, unknown>[] = []
  const notifications: Record<string, unknown>[] = []
  const jobCreates: Record<string, unknown>[] = []
  const db = {
    schedules, jobs, audits, notifications, jobCreates,
    scheduledExport: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `s${schedules.size + 1}`, runCount: 0, createdAt: new Date(), ...data }
        schedules.set(row.id as string, row)
        return row
      },
      findUnique: async ({ where }: { where: { id: string } }) => schedules.get(where.id) ?? null,
      findMany: async () => [...schedules.values()],
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = { ...schedules.get(where.id), ...data }
        schedules.set(where.id, row)
        return row
      },
    },
    exportJob: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        jobCreates.push(data)
        const job = { id: `job${jobs.size + 1}`, workspaceId: 'w1', createdAt: new Date(), status: 'PENDING', withheldColumns: [], rowCount: 0, bytes: 0, ...data }
        jobs.set(job.id as string, job)
        return job
      },
      findUnique: async ({ where }: { where: { id: string } }) => jobs.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const job = { ...jobs.get(where.id), ...data }
        jobs.set(where.id, job)
        return job
      },
    },
    product: { findMany: async () => [{ sku: 'A', costPrice: 12.5 }] },
    userProfile: { findMany: async () => [{ id: 'u1', displayName: 'Pat Doe', email: 'p@example.test' }] },
    notification: { create: async ({ data }: { data: Record<string, unknown> }) => { notifications.push(data); return data } },
    auditLog: { create: (args: { data: Record<string, unknown> }) => ({ __audit: args.data }) },
    $transaction: async (ops: unknown[]) => {
      const out: unknown[] = []
      for (const op of ops) {
        const value = await op
        if (value && typeof value === 'object' && '__audit' in value) { audits.push((value as { __audit: Record<string, unknown> }).__audit); out.push(value) } else out.push(value)
      }
      return out
    },
  }
  return db
}

const ENV = ['EXPORT_WEBHOOK_HOSTS', 'NEXUS_RBAC_MODE', 'NEXUS_WORKSPACES_ENABLED'] as const
let saved: Record<string, string | undefined> = {}
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
  process.env.EXPORT_WEBHOOK_HOSTS = 'erp.example.test, files.example.test'
  delete process.env.NEXUS_RBAC_MODE
  delete process.env.NEXUS_WORKSPACES_ENABLED
  net.dns.clear()
  net.dns.set('erp.example.test', ['93.184.216.34'])
  net.dns.set('files.example.test', ['192.168.1.20'])
  net.answer = 200
  net.posts.length = 0
})
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

const base = { name: 'Nightly feed', format: 'csv' as const, targetEntity: 'product' as const, columns: COLUMNS, cronExpression: '0 2 * * *' }

describe('webhookRefusal — the allowed list and the address form', () => {
  it('only https hosts on EXPORT_WEBHOOK_HOSTS; an empty list allows none', () => {
    expect(webhookRefusal('https://erp.example.test/in')).toBeNull()
    expect(webhookRefusal('https://ERP.example.test/in')).toBeNull()
    expect(webhookRefusal('http://erp.example.test/in')).toBe('The webhook address must start with https://.')
    expect(webhookRefusal('https://other.example.test/in')).toBe('other.example.test is not on the allowed list of webhook hosts.')
    expect(webhookRefusal('not a url')).toBe('The webhook address is not a full https:// address.')
    process.env.EXPORT_WEBHOOK_HOSTS = ''
    expect(webhookRefusal('https://erp.example.test/in')).toMatch(/^No webhook host is allowed yet/)
  })
})

describe('safePost / assertPublicUrl', () => {
  it('refuses private, loopback, link-local and metadata addresses before any request', async () => {
    for (const address of ['https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://169.254.169.254/latest', 'https://files.example.test/x']) {
      await expect(safePost(address, new Uint8Array(1), { timeoutMs: 1000, headers: {}, httpsOnly: true })).rejects.toBeInstanceOf(SafeFetchError)
      await expect(assertPublicUrl(address)).rejects.toBeInstanceOf(SafeFetchError)
    }
    await expect(safePost('http://erp.example.test/x', new Uint8Array(1), { timeoutMs: 1000, headers: {}, httpsOnly: true })).rejects.toThrow(/https/)
    await expect(assertPublicUrl('https://user:pw@erp.example.test/x')).rejects.toBeInstanceOf(SafeFetchError)
    expect(net.posts).toHaveLength(0)
  })

  it('posts to a public address and answers its status', async () => {
    expect(await safePost('https://erp.example.test/in', new Uint8Array(3), { timeoutMs: 1000, headers: { 'X-A': '1' }, httpsOnly: true })).toEqual({ status: 200 })
    expect(net.posts).toEqual([{ host: 'erp.example.test', headers: { 'X-A': '1', 'Content-Length': '3' }, bytes: 3 }])
  })
})

describe('saving a schedule', () => {
  it('the person is the session person; a webhook must be allowed AND public', async () => {
    const db = makeDb()
    const service = new ScheduledExportService(db as never)
    const s = await service.create({ ...base, delivery: 'webhook', deliveryTarget: 'https://erp.example.test/in', createdById: 'u1' })
    expect(s.createdById).toBe('u1')
    await expect(service.create({ ...base, delivery: 'webhook', deliveryTarget: 'https://files.example.test/in' }))
      .rejects.toThrow(/webhook delivery refused: It points to a private network address/)
    await expect(service.create({ ...base, delivery: 'webhook', deliveryTarget: 'https://other.example.test/in' }))
      .rejects.toThrow(/not on the allowed list/)
    await expect(service.create({ ...base, delivery: 'webhook', deliveryTarget: 'http://erp.example.test/in' }))
      .rejects.toThrow(/https/)
  })

  it('a Catalogue workbook can be scheduled; a workbook format needs the catalogue', async () => {
    const service = new ScheduledExportService(makeDb() as never)
    const s = await service.create({ ...base, format: 'workbook', targetEntity: 'catalog', columns: [], delivery: 'email' })
    expect(s.format).toBe('workbook')
    await expect(service.create({ ...base, format: 'workbook', delivery: 'email' })).rejects.toThrow(/workbook/)
  })
})

describe('a run', () => {
  async function scheduled(db: ReturnType<typeof makeDb>, extra: Record<string, unknown>) {
    const service = new ScheduledExportService(db as never)
    const s = await service.create({ ...base, delivery: 'email', createdById: 'u1' })
    const row = { ...(await db.scheduledExport.update({ where: { id: s.id }, data: extra })) }
    return { service, row }
  }

  it('follows the schedule\'s person (never a fixed robot name); e-mail = a notification for that person', async () => {
    const db = makeDb()
    const { service, row } = await scheduled(db, {})
    const result = await service.fireOnce(row as never)
    expect(db.jobCreates[0].createdBy).toBe('u1')
    expect(result).toMatchObject({ status: 'NOTIFICATION_SAVED', error: null })
    expect(db.notifications[0].userId).toBe('u1')
  })

  it('a webhook run: SENT on 2xx; NOT_SENT with the reason on a refused host, a private address or an error answer', async () => {
    const db = makeDb()
    const { service, row } = await scheduled(db, { delivery: 'webhook', deliveryTarget: 'https://erp.example.test/in' })
    expect(await service.fireOnce(row as never)).toMatchObject({ status: 'SENT', error: null })
    expect(net.posts).toHaveLength(1)

    net.answer = 500
    expect(await service.fireOnce(row as never)).toMatchObject({ status: 'NOT_SENT', error: 'The webhook answered HTTP 500.' })

    // The allowed list changed since the save: checked again on every send.
    process.env.EXPORT_WEBHOOK_HOSTS = 'files.example.test'
    expect((await service.fireOnce(row as never)).error).toBe('erp.example.test is not on the allowed list of webhook hosts.')

    // The host now resolves to a private address (DNS changed since the save).
    process.env.EXPORT_WEBHOOK_HOSTS = 'erp.example.test'
    net.dns.set('erp.example.test', ['10.1.2.3'])
    expect((await service.fireOnce(row as never)).error).toMatch(/private network address/)
    expect(net.posts).toHaveLength(2)
  })
})

describe('"Save again" and the list', () => {
  it('stamps the signed-in person with an audit row (before and after)', async () => {
    const db = makeDb()
    const service = new ScheduledExportService(db as never)
    const s = await service.create({ ...base, delivery: 'email' })
    expect(s.createdById).toBeNull()
    const saved = await service.setPerson(s.id as string, 'u1')
    expect(saved.createdById).toBe('u1')
    expect(db.audits).toEqual([expect.objectContaining({
      userId: 'u1', entityType: 'ScheduledExport', entityId: s.id, action: 'scheduled-export.person',
      before: { createdById: null }, after: { createdById: 'u1' },
    })])
  })

  it('says who the runs follow, which schedule needs saving again, and why a webhook cannot receive files', async () => {
    const db = makeDb()
    const service = new ScheduledExportService(db as never)
    await service.create({ ...base, delivery: 'email' })                                   // old: nobody, a cost column
    await service.create({ ...base, delivery: 'email', createdById: 'u1' })                 // a person
    await service.create({ ...base, columns: [COLUMNS[0]], delivery: 'email' })             // nobody, no money column
    const s4 = await service.create({ ...base, delivery: 'webhook', deliveryTarget: 'https://erp.example.test/in', createdById: 'u1' })
    process.env.EXPORT_WEBHOOK_HOSTS = ''
    const rows = await service.listRows()
    expect(rows.map((r) => [r.personName, r.needsPerson])).toEqual([[null, true], ['Pat Doe', false], [null, false], ['Pat Doe', false]])
    expect(rows.find((r) => r.id === s4.id)?.webhookRefusal).toMatch(/^No webhook host is allowed yet/)
  })
})
