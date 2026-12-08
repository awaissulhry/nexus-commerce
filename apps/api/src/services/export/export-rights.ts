/**
 * EXP-1 (Bulk Operations, 2026-12-08) — money columns in an export follow people's rights.
 *
 * Export writers bypass the response filter (`lib/auth/field-filter.ts` header), so an export decides it itself:
 *   - MAKING a file: every run follows the rights of the person who made the export, as they are NOW in the export's
 *     business. A cost / margin / fee column that person may not see is left out, and the run records the left-out
 *     columns' labels (`ExportJob.withheldColumns`) so the page can say so. No person (an old row, an API key, a
 *     scheduled run before EXP-2 records its creator) = no money columns: fail closed.
 *   - DOWNLOADING a file: the person who downloads must see every money column the file holds. A file whose column
 *     list cannot be read counts as holding cost columns (fail closed).
 *
 * "May see" is the bulk sheet read's own rule (`financialSight`: `financials.view` or the column's own permission),
 * not a second one. The field filter is off when permissions are not enforced (shadow mode, local development): then
 * every page shows money, and so does every export.
 */

import type { PrismaClient } from '@prisma/client'
import prisma from '../../db.js'
import { RESTRICTED_FIELDS } from '../../lib/auth/financial-fields.js'
import { financialPayloadCopy } from '../../lib/auth/field-filter.js'
import { hasPermission, resolvePermissions, type ResolvedPermissions } from '../../lib/auth/rbac.js'
import { WorkspaceError } from '../../lib/workspace-context.js'
import { createWorkspaceService } from '../workspace.service.js'
import { financialSight } from '../pim/studio-catalogue-sheet.service.js'
import { MASTER_FIELDS } from '../flat-file/registry/master-fields.js'
import { CHANNEL_MARKET_FIELDS, CHANNEL_SHARED_FIELDS } from '../flat-file/registry/channel-fields.js'
import { EBAY_SHARED_FIELDS } from '../flat-file/registry/ebay-provider.js'
import type { ColumnSpec } from './renderers.js'

const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key)

/** Whether permissions are enforced: the field filter's own switch (`field-filter.ts`, `permissionCheckerFor`). */
const enforcing = () => process.env.NEXUS_RBAC_MODE === 'enforce' || process.env.NEXUS_WORKSPACES_ENABLED === '1'

/** Everyone sees everything when permissions are not enforced (the response filter is off then too). */
const EVERYTHING: ResolvedPermissions = { isOwner: true, permissions: new Set() }
const NOTHING: ResolvedPermissions = { isOwner: false, permissions: new Set() }

/** `can(permission)` → `sees(columnPermission)`, by the bulk sheet read's rule. */
export function sightOf(resolved: ResolvedPermissions): (permission: string) => boolean {
  return financialSight((permission) => hasPermission(resolved, permission))
}

/** The permission that reveals a column, or null for an open column. A dot path is restricted by any of its keys. */
export function columnPermission(columnId: string): string | null {
  for (const key of columnId.split('.')) {
    if (own(RESTRICTED_FIELDS, key)) return RESTRICTED_FIELDS[key]
  }
  return null
}

/** The money fields a Catalogue workbook can hold (any sheet), each with the permission that reveals it. */
export function workbookMoneyFields(): { label: string; column: string; permission: string }[] {
  const seen = new Set<string>()
  const out: { label: string; column: string; permission: string }[] = []
  for (const field of [...MASTER_FIELDS, ...CHANNEL_SHARED_FIELDS, ...EBAY_SHARED_FIELDS, ...CHANNEL_MARKET_FIELDS]) {
    const permission = columnPermission(field.source.column)
    if (!permission || seen.has(field.label)) continue
    seen.add(field.label)
    out.push({ label: field.label, column: field.source.column, permission })
  }
  return out
}

/**
 * The rights of the person who made an export, as they are now in its business. With business profiles on: their
 * membership of that business (as a signed-in request reads it); off: their login roles. Nobody, or a person who can no
 * longer act there = no rights at all.
 */
export async function creatorRights(
  createdBy: string | null | undefined,
  workspaceId: string | null | undefined,
  db: PrismaClient = prisma,
): Promise<ResolvedPermissions> {
  if (!enforcing()) return EVERYTHING
  if (!createdBy) return NOTHING
  if (process.env.NEXUS_WORKSPACES_ENABLED === '1') {
    if (!workspaceId) return NOTHING
    try {
      const access = await createWorkspaceService(db).membership(createdBy, workspaceId)
      return { isOwner: access.isOwner, permissions: access.permissions }
    } catch (error) {
      if (error instanceof WorkspaceError) return NOTHING
      throw error
    }
  }
  const user = await db.userProfile.findUnique({
    where: { id: createdBy },
    select: { id: true, status: true, permissionsVersion: true, roleAssignments: { select: { role: { select: { key: true } } } } },
  })
  if (!user || user.status !== 'active') return NOTHING
  return resolvePermissions({
    id: user.id,
    permissionsVersion: user.permissionsVersion,
    roleKeys: user.roleAssignments.map((assignment) => assignment.role.key),
  })
}

/** The rights of the person asking, from the permissions the request already resolved. */
export function requestRights(resolved: ResolvedPermissions | undefined): ResolvedPermissions {
  if (!enforcing()) return EVERYTHING
  return resolved ?? NOTHING
}

/** The picked columns the creator may see, and the labels of the ones left out. */
export function splitColumns(
  columns: readonly ColumnSpec[],
  resolved: ResolvedPermissions,
): { kept: ColumnSpec[]; withheld: string[] } {
  const sees = sightOf(resolved)
  const kept: ColumnSpec[] = []
  const withheld: string[] = []
  for (const column of columns) {
    const permission = columnPermission(column.id)
    if (permission && !sees(permission)) withheld.push(column.label)
    else kept.push(column)
  }
  return { kept, withheld }
}

/**
 * The Product / listing columns a workbook made for this person leaves out (for `buildCatalogWorkbook`'s `withheld`),
 * and their labels in the file.
 */
export function workbookWithheld(resolved: ResolvedPermissions): { columns: Set<string>; labels: string[] } {
  const sees = sightOf(resolved)
  const columns = new Set<string>()
  const labels: string[] = []
  for (const field of workbookMoneyFields()) {
    if (sees(field.permission)) continue
    columns.add(field.column)
    labels.push(field.label)
  }
  return { columns, labels }
}

/** Rows with every money value the creator may not see taken out, nested ones too (a column may name a JSON blob). */
export function rowsFor<T>(rows: T, resolved: ResolvedPermissions): T {
  return financialPayloadCopy(rows, resolved)
}

/** The parts of a stored job the download rule reads. */
export interface ExportJobColumns {
  format: string
  targetEntity: string
  columns: unknown
  withheldColumns?: readonly string[] | null
}

const COST_PERMISSION = RESTRICTED_FIELDS.costPrice

/**
 * The permissions a person needs to download this file: one per kind of money column it holds. A workbook holds every
 * money field it was not made without. A file whose column list cannot be read counts as holding cost columns.
 */
export function filePermissions(job: ExportJobColumns): string[] {
  const withheld = new Set(job.withheldColumns ?? [])
  const needed = new Set<string>()
  if (job.format === 'workbook' || job.targetEntity === 'catalog') {
    for (const field of workbookMoneyFields()) if (!withheld.has(field.label)) needed.add(field.permission)
    return [...needed]
  }
  if (!Array.isArray(job.columns) || job.columns.length === 0) return [COST_PERMISSION]
  for (const column of job.columns as unknown[]) {
    const id = (column as { id?: unknown } | null)?.id
    const label = (column as { label?: unknown } | null)?.label
    if (typeof id !== 'string') return [COST_PERMISSION]
    const permission = columnPermission(id)
    if (permission && !(typeof label === 'string' && withheld.has(label))) needed.add(permission)
  }
  return [...needed]
}

/** The permissions this person lacks to download the file (empty = they may). */
export function missingToDownload(job: ExportJobColumns, resolved: ResolvedPermissions): string[] {
  const sees = sightOf(resolved)
  return filePermissions(job).filter((permission) => !sees(permission))
}
