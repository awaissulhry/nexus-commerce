import { listFilters, PAST } from '../spec'

/** N33 — the filter bars of the admin pages. */

/** Who wrote: the surfaces of the audit log (apps/factory-api platform/audit contract AUDIT_AUDIENCES). */
export const AUDIT_SURFACES = ['OFFICE', 'FLOOR', 'PARTNER', 'LINK', 'SYSTEM'] as const

/** The areas of the audit log: the first word of an action (`numbering.issue` → numbering). */
export const AUDIT_AREAS = [
  'auth',
  'users',
  'roles',
  'workers',
  'devices',
  'org',
  'companies',
  'numbering',
  'email',
  'integration',
  'imports',
  'files',
  'threads',
  'print',
  'privacy',
  'parties',
  'quotes',
  'orders',
  'purchasing',
  'inventory',
  'production',
  'workorders',
  'shipping',
  'invoices',
  'payments',
  'quality',
  'product',
  'compliance',
  'planning',
  'costing',
  'sales',
  'links',
] as const

/** Admin › Audit log. `who`: an office person (a floor worker is never named, so never asked by name). */
export const AUDIT_FILTERS = listFilters({
  list: 'admin.audit',
  fields: [
    { key: 'who', kind: 'choice' },
    { key: 'surface', kind: 'choice', values: AUDIT_SURFACES },
    { key: 'recordType', kind: 'choice', codes: true },
    { key: 'area', kind: 'choice', values: AUDIT_AREAS },
    { key: 'company', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'when', kind: 'day', words: PAST },
  ],
})

/** Admin › Security › Security events: the kinds, where from and how it ended (platform/audit/security-events contract). */
export const SECURITY_EVENT_KINDS = ['SIGN_IN', 'SIGN_IN_FAILED', 'LOCKOUT', 'MFA_CHANGED', 'PERMISSION_DENIED', 'ROLE_CHANGED', 'API_KEY_USED', 'EXPORT', 'STEP_UP_LOCKED'] as const
export const SECURITY_EVENT_SURFACES = ['OFFICE', 'PORTAL', 'FLOOR', 'LINK', 'API', 'SYSTEM'] as const
export const SECURITY_EVENT_RESULTS = ['SUCCEEDED', 'REFUSED', 'LOCKED', 'DONE'] as const

/** `who`: an office or portal person the events name. */
export const SECURITY_EVENT_FILTERS = listFilters({
  list: 'admin.security',
  fields: [
    { key: 'event', kind: 'choice', values: SECURITY_EVENT_KINDS },
    { key: 'who', kind: 'choice' },
    { key: 'surface', kind: 'choice', values: SECURITY_EVENT_SURFACES },
    { key: 'result', kind: 'choice', values: SECURITY_EVENT_RESULTS },
    { key: 'when', kind: 'day', words: PAST },
  ],
})
