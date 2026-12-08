/**
 * EXP-1 — money columns in an export follow people's rights (`export-rights.ts`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import type { ResolvedPermissions } from '../../lib/auth/rbac.js'
import {
  columnPermission,
  creatorRights,
  filePermissions,
  missingToDownload,
  requestRights,
  rowsFor,
  splitColumns,
  workbookMoneyFields,
  workbookWithheld,
} from './export-rights.js'

const COSTS = FIELDS.financialsCostsView
const MARGINS = FIELDS.financialsMarginsView
const FEES = FIELDS.financialsFeesView

const nobody: ResolvedPermissions = { isOwner: false, permissions: new Set() }
const costsOnly: ResolvedPermissions = { isOwner: false, permissions: new Set([COSTS]) }
const allMoney: ResolvedPermissions = { isOwner: false, permissions: new Set([FIELDS.financialsView]) }
const owner: ResolvedPermissions = { isOwner: true, permissions: new Set() }

const COLUMNS = [
  { id: 'sku', label: 'SKU' },
  { id: 'basePrice', label: 'Base price', format: 'currency' as const },
  { id: 'costPrice', label: 'Cost price', format: 'currency' as const },
  { id: 'minMargin', label: 'Min margin' },
]

const ENV = ['NEXUS_RBAC_MODE', 'NEXUS_WORKSPACES_ENABLED'] as const
let saved: Record<string, string | undefined> = {}
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]))
  process.env.NEXUS_RBAC_MODE = 'enforce'
  delete process.env.NEXUS_WORKSPACES_ENABLED
})
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

describe('columnPermission', () => {
  it('names the permission of a money column, also inside a dot path, and nothing for an open column', () => {
    expect(columnPermission('costPrice')).toBe(COSTS)
    expect(columnPermission('minMargin')).toBe(MARGINS)
    expect(columnPermission('amazonMetadata.estimatedFbaFee')).toBe(FEES)
    expect(columnPermission('sku')).toBeNull()
    expect(columnPermission('basePrice')).toBeNull()
    expect(columnPermission('constructor')).toBeNull()
  })
})

describe('splitColumns — making a file', () => {
  it('leaves out every money column the creator may not see, and names them', () => {
    const { kept, withheld } = splitColumns(COLUMNS, nobody)
    expect(kept.map((c) => c.id)).toEqual(['sku', 'basePrice'])
    expect(withheld).toEqual(['Cost price', 'Min margin'])
  })

  it('keeps a column of a grain the creator has, by the sheet read rule (the grain or financials.view)', () => {
    expect(splitColumns(COLUMNS, costsOnly).withheld).toEqual(['Min margin'])
    expect(splitColumns(COLUMNS, allMoney).withheld).toEqual([])
    expect(splitColumns(COLUMNS, owner).withheld).toEqual([])
  })

  it('takes nested money out of the rows too (a column may name a JSON blob)', () => {
    const rows = rowsFor([{ sku: 'A', costPrice: 10, amazonMetadata: { estimatedFbaFee: 3, title: 't' } }], nobody)
    expect(rows).toEqual([{ sku: 'A', amazonMetadata: { title: 't' } }])
  })
})

describe('workbookWithheld — a Catalogue workbook', () => {
  it('knows the workbook money fields (cost, margin, fees)', () => {
    const columns = workbookMoneyFields().map((f) => f.column)
    expect(columns).toEqual(expect.arrayContaining(['costPrice', 'minMargin', 'estimatedFbaFee', 'referralFeePercent']))
  })

  it('leaves out the fields the creator may not see, and nothing for a creator who sees all money', () => {
    const none = workbookWithheld(nobody)
    expect([...none.columns]).toEqual(expect.arrayContaining(['costPrice', 'minMargin', 'estimatedFbaFee']))
    expect(none.labels).toEqual(expect.arrayContaining(['Cost Price', 'Min Margin %']))
    expect(workbookWithheld(costsOnly).columns.has('costPrice')).toBe(false)
    expect(workbookWithheld(allMoney).columns.size).toBe(0)
  })
})

describe('filePermissions / missingToDownload — downloading a file', () => {
  const file = { format: 'csv', targetEntity: 'product', columns: COLUMNS.slice(0, 3), withheldColumns: [] }

  it('a downloader with the rights gets the file; one without is refused', () => {
    expect(filePermissions(file)).toEqual([COSTS])
    expect(missingToDownload(file, costsOnly)).toEqual([])
    expect(missingToDownload(file, allMoney)).toEqual([])
    expect(missingToDownload(file, owner)).toEqual([])
    expect(missingToDownload(file, nobody)).toEqual([COSTS])
  })

  it('a column the run left out is not in the file', () => {
    expect(missingToDownload({ ...file, withheldColumns: ['Cost price'] }, nobody)).toEqual([])
  })

  it('an old file without a readable column list counts as holding cost columns', () => {
    for (const columns of [null, [], 'x', [{ label: 'no id' }]]) {
      const old = { format: 'csv', targetEntity: 'product', columns, withheldColumns: [] }
      expect(missingToDownload(old, nobody)).toEqual([COSTS])
      expect(missingToDownload(old, costsOnly)).toEqual([])
    }
  })

  it('a workbook made before this change holds every workbook money field; one made without them holds none', () => {
    const old = { format: 'workbook', targetEntity: 'catalog', columns: [], withheldColumns: [] }
    expect(missingToDownload(old, nobody)).toEqual(expect.arrayContaining([COSTS, MARGINS, FEES]))
    expect(missingToDownload(old, allMoney)).toEqual([])
    const lean = { ...old, withheldColumns: workbookWithheld(nobody).labels }
    expect(missingToDownload(lean, nobody)).toEqual([])
  })
})

describe('creatorRights / requestRights', () => {
  it('everyone sees everything while permissions are not enforced (the response filter is off then too)', async () => {
    delete process.env.NEXUS_RBAC_MODE
    expect((await creatorRights(null, null)).isOwner).toBe(true)
    expect(requestRights(undefined).isOwner).toBe(true)
  })

  it('no person = no money columns; a request with no resolved rights has none', async () => {
    expect(await creatorRights(null, 'w1')).toEqual(nobody)
    expect(requestRights(undefined)).toEqual(nobody)
    expect(requestRights(costsOnly)).toBe(costsOnly)
  })

  it('profiles off: a person who is gone or inactive has no rights; an owner has all', async () => {
    const db = (user: unknown) => ({ userProfile: { findUnique: async () => user } }) as never
    expect(await creatorRights('u1', null, db(null))).toEqual(nobody)
    expect(await creatorRights('u1', null, db({ id: 'u1', status: 'disabled', permissionsVersion: 1, roleAssignments: [] }))).toEqual(nobody)
    const ownerUser = { id: 'u1', status: 'active', permissionsVersion: 1, roleAssignments: [{ role: { key: 'OWNER' } }] }
    expect((await creatorRights('u1', null, db(ownerUser))).isOwner).toBe(true)
  })

  it('profiles on: the creator\'s membership of the export\'s business, now; no membership = no rights', async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    const member = (permissions: string[]) => ({
      $queryRaw: async () => [{
        id: 'm1', status: 'active', version: 1, userId: 'u1', createdAt: new Date(),
        user: { status: 'active' }, workspace: { id: 'w1', name: 'W', status: 'active', version: 1 },
        roles: [{ role: { id: 'r1', key: 'EDITOR', name: 'Editor', permissions } }],
      }],
    }) as never
    const withCosts = await creatorRights('u1', 'w1', member([COSTS]))
    expect(withCosts.isOwner).toBe(false)
    expect(withCosts.permissions.has(COSTS)).toBe(true)
    expect((await creatorRights('u1', 'w1', member([]))).permissions.has(COSTS)).toBe(false)
    expect(await creatorRights('u1', 'w1', { $queryRaw: async () => [] } as never)).toEqual(nobody)
    expect(await creatorRights('u1', null, member([COSTS]))).toEqual(nobody)
  })
})
