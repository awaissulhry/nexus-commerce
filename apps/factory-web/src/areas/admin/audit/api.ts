import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'

/**
 * The Audit log's call (B-W0-28, SCR-018): `GET /audit` (apps/factory-api platform/audit, audit.read), checked against
 * its shape. Mirrors the API's `auditListContract` (named per field); the web never imports the API's source.
 */

export const AUDIT_SURFACES = ['OFFICE', 'FLOOR', 'PARTNER', 'LINK', 'SYSTEM'] as const
export type AuditSurface = (typeof AUDIT_SURFACES)[number]
/** The saved views the API answers (platform/audit read.ts AUDIT_VIEW_ACTIONS). */
/** `alone`: what one person said yes to alone. Opened by its address (Today's line of a second person); it has no tile. */
export const AUDIT_VIEWS = ['roles', 'access', 'deletes', 'settings', 'alone'] as const
export const AUDIT_TILES = ['roles', 'access', 'deletes', 'settings'] as const satisfies readonly (typeof AUDIT_VIEWS)[number][]
export type AuditTileName = (typeof AUDIT_TILES)[number]
export type AuditViewName = (typeof AUDIT_VIEWS)[number]

export const auditEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  audience: z.enum(AUDIT_SURFACES),
  /** null: about a person who is hurt, and not for this reader. */
  actorId: z.string().nullable(),
  deviceId: z.string().nullable(),
  deviceTime: z.string().nullable(),
  companyId: z.string().nullable(),
  siteId: z.string().nullable(),
  partyId: z.string().nullable(),
  action: z.string(),
  recordType: z.string(),
  recordId: z.string().nullable(),
  /** What the command recorded; money the reader may not see is left out by the API (grainedJson). */
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  reason: z.string().nullable(),
  requestId: z.string(),
  idempotencyKey: z.string().nullable(),
  actorName: z.string().nullable(),
  deviceName: z.string().nullable(),
  /** What the record is called, where its line does not carry it (the view of what was said yes to alone). */
  recordName: z.string().optional(),
})
export type AuditEntry = z.infer<typeof auditEntrySchema>

const countsSchema = z.object({ roles: z.number(), access: z.number(), deletes: z.number(), settings: z.number() })
export type AuditCounts = z.infer<typeof countsSchema>

const listSchema = z.object({ entries: z.array(auditEntrySchema), nextBefore: z.string().nullable(), counts: countsSchema.nullable() })
export type AuditPage = z.infer<typeof listSchema>

export interface AuditQuery {
  actorId?: string | null
  audience?: AuditSurface | null
  recordType?: string | null
  recordId?: string | null
  action?: string | null
  companyId?: string | null
  siteId?: string | null
  requestId?: string | null
  view?: AuditViewName | null
  /** N33: the filter bar's term. */
  f?: string
  from?: string | null
  to?: string | null
  /** B-W2b-413: an address typed: the search (GET /audit/search) is asked instead (search/api.ts). */
  ip?: string | null
  before?: string | null
  limit?: number
  withCounts?: boolean
}

/** One page of the log, newest first (`nextBefore` asks for the next one). Empty filters are not sent. */
export function listAudit(api: ApiClient, query: AuditQuery = {}): Promise<AuditPage> {
  return api.get('/audit', {
    query: {
      actorId: query.actorId ?? undefined,
      audience: query.audience ?? undefined,
      recordType: query.recordType ?? undefined,
      recordId: query.recordId ?? undefined,
      action: query.action ?? undefined,
      companyId: query.companyId ?? undefined,
      siteId: query.siteId ?? undefined,
      requestId: query.requestId ?? undefined,
      f: query.f || undefined,
      view: query.view ?? undefined,
      from: query.from ?? undefined,
      to: query.to ?? undefined,
      before: query.before ?? undefined,
      limit: query.limit,
      withCounts: query.withCounts ? 'true' : undefined,
    },
    schema: listSchema,
  })
}
