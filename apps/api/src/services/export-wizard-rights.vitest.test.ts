/**
 * EXP-1 — an export follows the rights of the person who made it, on every run, and the download follows the rights
 * of the person who downloads. Stateful mock Prisma (no database), permissions enforced, business profiles on: the
 * creator's rights come from their membership (`$queryRaw`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { DownloadRefused, ExportWizardService } from './export-wizard.service.js'

const COSTS = FIELDS.financialsCostsView
const nobody: ResolvedPermissions = { isOwner: false, permissions: new Set() }
const costsOnly: ResolvedPermissions = { isOwner: false, permissions: new Set([COSTS]) }

const COLUMNS = [
  { id: 'sku', label: 'SKU' },
  { id: 'costPrice', label: 'Cost price', format: 'currency' },
]

function makeDb(rolesByUser: Record<string, { key: string; permissions: string[] }[]>) {
  const jobs = new Map<string, Record<string, unknown>>()
  let n = 0
  return {
    jobs,
    exportJob: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const job = { id: `job${++n}`, workspaceId: 'w1', createdAt: new Date('2026-12-08T10:00:00Z'), status: 'PENDING', withheldColumns: [], rowCount: 0, bytes: 0, ...data }
        jobs.set(job.id as string, job)
        return job
      },
      findUnique: async ({ where }: { where: { id: string } }) => jobs.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const job = { ...jobs.get(where.id), ...data }
        jobs.set(where.id, job)
        return job
      },
      // The list's select never names the file.
      findMany: async () => [...jobs.values()].map(({ artifactBase64: _a, artifactUrl: _u, ...row }) => row),
    },
    product: {
      findMany: async () => [{ sku: 'A', costPrice: 12.5 }],
    },
    userProfile: { findMany: async (): Promise<{ id: string; displayName: string; email: string }[]> => [] },
    scheduledExport: { findMany: async () => [] },
    $queryRaw: async (_strings: TemplateStringsArray, workspaceId: string, userId: string) => {
      const roles = rolesByUser[userId]
      if (!roles || workspaceId !== 'w1') return []
      return [{
        id: `m-${userId}`, status: 'active', version: 1, userId, createdAt: new Date(),
        user: { status: 'active' }, workspace: { id: 'w1', name: 'W', status: 'active', version: 1 },
        roles: roles.map((role, i) => ({ role: { id: `r${i}`, name: role.key, ...role } })),
      }]
    },
  }
}

const ENV = ['NEXUS_RBAC_MODE', 'NEXUS_WORKSPACES_ENABLED'] as const
let saved: Record<string, string | undefined> = {}
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]))
  process.env.NEXUS_RBAC_MODE = 'enforce'
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
})
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

const roles = {
  boss: [{ key: 'OWNER', permissions: [] }],
  clerk: [{ key: 'CLERK', permissions: ['products.export'] }],
}

async function csvOf(service: ExportWizardService, id: string): Promise<string> {
  const out = await service.download(id, null)
  return out!.bytes.toString('utf8')
}

describe('making a file', () => {
  it('a creator who may not see costs gets a file without the Cost price column, and the run says so', async () => {
    const db = makeDb(roles)
    const service = new ExportWizardService(db as never)
    const job = await service.create({ jobName: 'Products', format: 'csv', targetEntity: 'product', columns: COLUMNS as never, createdBy: 'clerk' })
    expect(job.status).toBe('COMPLETED')
    expect(job.withheldColumns).toEqual(['Cost price'])
    const csv = await csvOf(service, job.id)
    expect(csv).toContain('SKU')
    expect(csv).not.toContain('Cost price')
    expect(csv).not.toContain('12.5')
  })

  it('a creator who may see costs gets the column; nothing is left out', async () => {
    const db = makeDb(roles)
    const service = new ExportWizardService(db as never)
    const job = await service.create({ jobName: 'Products', format: 'csv', targetEntity: 'product', columns: COLUMNS as never, createdBy: 'boss' })
    expect(job.withheldColumns).toEqual([])
    expect(await csvOf(service, job.id)).toContain('12.50')
  })

  it('no creator (an API key, a scheduled run before EXP-2, a person no longer in the business) = no money columns', async () => {
    for (const createdBy of [null, 'scheduled-export', 'gone']) {
      const service = new ExportWizardService(makeDb(roles) as never)
      const job = await service.create({ jobName: 'Products', format: 'csv', targetEntity: 'product', columns: COLUMNS as never, createdBy })
      expect(job.withheldColumns).toEqual(['Cost price'])
    }
  })

  it('every picked column a money column the creator may not see = the run fails with words, no empty file', async () => {
    const service = new ExportWizardService(makeDb(roles) as never)
    const job = await service.create({ jobName: 'Costs', format: 'csv', targetEntity: 'product', columns: [COLUMNS[1]] as never, createdBy: 'clerk' })
    expect(job.status).toBe('FAILED')
    expect(job.errorMessage).toMatch(/may not see/)
  })
})

describe('downloading a file', () => {
  it('a downloader with the rights gets a file that holds costs; one without is refused', async () => {
    const service = new ExportWizardService(makeDb(roles) as never)
    const job = await service.create({ jobName: 'Products', format: 'csv', targetEntity: 'product', columns: COLUMNS as never, createdBy: 'boss' })
    expect((await service.download(job.id, costsOnly))?.bytes.byteLength).toBeGreaterThan(0)
    await expect(service.download(job.id, nobody)).rejects.toEqual(new DownloadRefused([COSTS]))
  })

  it('an old file without a column list is refused for a downloader without the rights', async () => {
    const db = makeDb(roles)
    const service = new ExportWizardService(db as never)
    const job = await service.create({ jobName: 'Old', format: 'csv', targetEntity: 'product', columns: [COLUMNS[0]] as never, createdBy: 'boss' })
    db.jobs.set(job.id, { ...db.jobs.get(job.id), columns: null })
    await expect(service.download(job.id, nobody)).rejects.toBeInstanceOf(DownloadRefused)
    expect(await service.download(job.id, costsOnly)).not.toBeNull()
  })

  it('the list never carries the file, and says what THIS viewer lacks to download it', async () => {
    const db = makeDb(roles)
    db.userProfile.findMany = async () => [{ id: 'boss', displayName: 'Pat Doe', email: 'b@example.test' }]
    const service = new ExportWizardService(db as never)
    await service.create({ jobName: 'Products', format: 'csv', targetEntity: 'product', columns: COLUMNS as never, createdBy: 'boss' })
    const [row] = await service.list({}, nobody)
    expect(row).not.toHaveProperty('artifactBase64')
    expect(row).not.toHaveProperty('createdBy')
    expect(row.madeBy).toEqual({ kind: 'person', name: 'Pat Doe' })
    expect(row.downloadMissing).toEqual([COSTS])
    expect((await service.list({}, costsOnly))[0].downloadMissing).toEqual([])
  })
})
