import { DELIVERY_STATES } from '../../../email-delivery/rules'
import { SUPPRESSION_REASONS } from '../../../email/rules'
import { FIELD_AUDIENCES, FIELD_STATUSES, FIELD_TYPES } from '../../../fields/rules'
import { ERROR_SOURCES } from '../../../integration-health/errors'
import { INTEGRATION_PROVIDERS } from '../../../ports/provider'
import { DATA_REQUEST_KINDS, DATA_REQUEST_STATUSES, DATA_SUBJECT_KINDS } from '../../../privacy/retention/requests'
import { TEMPLATE_LANGUAGES } from '../../../templates/language'
import { REPLY_RECORD_TYPES } from '../../../templates/replies'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST } from '../spec'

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

const USER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const

/** Admin › Users, office people. The page reads them whole: its rows give the choices. `company`: where a role applies. */
export const OFFICE_USER_FILTERS = listFilters({
  list: 'admin.users.office',
  fields: [
    { key: 'role', kind: 'choice', none: true },
    { key: 'status', kind: 'choice', values: USER_STATUSES },
    { key: 'twoFactor', kind: 'choice', values: ['ON', 'OFF'] },
    { key: 'company', kind: 'choice' },
    { key: 'lastSignIn', kind: 'day', words: [...PAST, 'none'] },
  ],
})

/** The floor workers: their badge and their site, never how they work. */
export const FLOOR_USER_FILTERS = listFilters({
  list: 'admin.users.floor',
  fields: [
    { key: 'role', kind: 'choice', none: true },
    { key: 'site', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'INACTIVE'] },
    { key: 'pin', kind: 'choice', values: ['SET', 'MUST_CHANGE', 'NONE'] },
    { key: 'language', kind: 'choice', codes: true },
  ],
})

/** The people of the partner organisations. */
export const PARTNER_USER_FILTERS = listFilters({
  list: 'admin.users.partners',
  fields: [
    { key: 'organisation', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR', 'GUEST'] },
    { key: 'role', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: USER_STATUSES },
    { key: 'accessEnds', kind: 'day', words: [...DEADLINE, 'none'] },
    { key: 'lastSignIn', kind: 'day', words: [...PAST, 'none'] },
  ],
})

// ---- Admin › Documents & numbering: five lists, each read whole by its page (the company is the page's own switch) ----
const YES_NO = ['yes', 'no'] as const

/** The number series. */
export const NUMBER_SERIES_FILTERS = listFilters({
  list: 'admin.documents.numbers',
  fields: [
    { key: 'kind', kind: 'choice', codes: true },
    { key: 'state', kind: 'choice', values: ['ACTIVE', 'CLOSED'] },
    { key: 'year', kind: 'choice', codes: true, none: true },
    { key: 'fiscal', kind: 'choice', values: YES_NO },
    { key: 'lastIssued', kind: 'day', words: [...PAST, 'none'] },
  ],
})

/** The layouts of the documents. */
export const DOCUMENT_TEMPLATE_FILTERS = listFilters({
  list: 'admin.documents.templates',
  fields: [
    { key: 'kind', kind: 'choice', codes: true },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'inUse', kind: 'choice', values: ['OWN', 'FIXED'] },
    { key: 'draft', kind: 'choice', values: YES_NO },
    { key: 'changed', kind: 'day', words: [...PAST, 'none'] },
  ],
})

/** The words of the mails Nexus sends by itself. */
export const MAIL_TEMPLATE_FILTERS = listFilters({
  list: 'admin.documents.mail',
  fields: [
    { key: 'mail', kind: 'choice', codes: true },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'inUse', kind: 'choice', values: ['COMPANY', 'ALL', 'CODE'] },
    { key: 'draft', kind: 'choice', values: YES_NO },
    { key: 'changed', kind: 'day', words: [...PAST, 'none'] },
  ],
})

/** The saved replies people send: their own and the shared ones. */
export const SAVED_REPLY_FILTERS = listFilters({
  list: 'admin.documents.replies',
  fields: [
    { key: 'language', kind: 'choice', codes: true },
    { key: 'recordType', kind: 'choice', values: [...REPLY_RECORD_TYPES, 'ANY'] },
    { key: 'whose', kind: 'choice', values: ['SHARED', 'OWN'] },
    { key: 'changed', kind: 'day', words: PAST },
  ],
})

/** The documents a record needs before it moves. */
export const REQUIRED_DOCUMENT_FILTERS = listFilters({
  list: 'admin.documents.required',
  fields: [
    { key: 'recordType', kind: 'choice', codes: true },
    { key: 'document', kind: 'choice', codes: true },
    { key: 'before', kind: 'choice', codes: true },
    { key: 'party', kind: 'choice', codes: true },
    { key: 'level', kind: 'choice', values: ['BLOCK', 'WARN'] },
  ],
})

/** Admin › Fields & lists: the own fields of one record type, read whole. Archived ones show when asked for (the switch, or the bar). */
export const OWN_FIELD_FILTERS = listFilters({
  list: 'admin.fields',
  fields: [
    { key: 'type', kind: 'choice', values: FIELD_TYPES },
    { key: 'state', kind: 'choice', values: FIELD_STATUSES },
    { key: 'audience', kind: 'choice', values: FIELD_AUDIENCES },
    { key: 'section', kind: 'choice', codes: true },
    { key: 'required', kind: 'choice', values: YES_NO },
    { key: 'portal', kind: 'choice', values: YES_NO },
    { key: 'customer', kind: 'choice', codes: true },
  ],
})

// ---- Admin › Connections & API ----

/** Every mail the factory sent. `link`: it carried a one-off link; `when`: the time of its latest state, the one the list shows. */
export const MAIL_LOG_FILTERS = listFilters({
  list: 'admin.connections.delivery',
  fields: [
    { key: 'state', kind: 'choice', values: DELIVERY_STATES },
    { key: 'kind', kind: 'choice', values: ['RECORD', 'SIGN_IN', 'DIGEST'] },
    { key: 'recordType', kind: 'choice', codes: true },
    { key: 'link', kind: 'choice', values: YES_NO },
    { key: 'company', kind: 'choice' },
    { key: 'when', kind: 'day', words: PAST },
  ],
})

/** The addresses no mail goes to. */
export const BLOCKED_ADDRESS_FILTERS = listFilters({
  list: 'admin.connections.blocked',
  fields: [
    { key: 'reason', kind: 'choice', values: SUPPRESSION_REASONS },
    { key: 'since', kind: 'day', words: PAST },
  ],
})

/** The error queue (its states are the switch above it). `provider` NONE: Nexus itself (an event or a job, no outside service). */
export const ERROR_QUEUE_FILTERS = listFilters({
  list: 'admin.connections.errors',
  fields: [
    { key: 'provider', kind: 'choice', values: [...INTEGRATION_PROVIDERS, 'NONE'] },
    { key: 'source', kind: 'choice', values: ERROR_SOURCES },
    { key: 'operation', kind: 'choice', codes: true },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'company', kind: 'choice' },
    { key: 'lastFailed', kind: 'day', words: PAST },
  ],
})

/** Admin › Import: where an import is, in the words of the list (a failed one is told apart by its plan). */
export const IMPORT_PHASES = ['reading', 'planned', 'planFailed', 'applying', 'applyFailed', 'applied', 'cancelled'] as const

/** `who`: the names are for a reader of the users (as in the list's own column). `refused`: some rows of the sheet were refused. */
export const IMPORT_FILTERS = listFilters({
  list: 'admin.import',
  fields: [
    { key: 'importer', kind: 'choice', codes: true },
    { key: 'state', kind: 'choice', values: IMPORT_PHASES },
    { key: 'who', kind: 'choice', needs: ['users.view'] },
    { key: 'company', kind: 'choice' },
    { key: 'started', kind: 'day', words: PAST },
    { key: 'refused', kind: 'choice', values: YES_NO },
  ],
})

/** Admin › Privacy › Data requests. `due` is a moment: Late says it as the list does (the clock ran out and the request is still open). Never a person: the choices would name them. */
export const DATA_REQUEST_FILTERS = listFilters({
  list: 'admin.privacy.requests',
  fields: [
    { key: 'state', kind: 'choice', values: DATA_REQUEST_STATUSES },
    { key: 'kind', kind: 'choice', values: DATA_REQUEST_KINDS },
    { key: 'personKind', kind: 'choice', values: DATA_SUBJECT_KINDS },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'extended', kind: 'choice', values: YES_NO },
  ],
})

/** Admin › Languages › per partner contact: what goes out, the language they read (their own, else their organisation's) and which of the two it is. */
export const CONTACT_LANGUAGE_FILTERS = listFilters({
  list: 'admin.languages.partners',
  fields: [
    { key: 'out', kind: 'choice', values: TEMPLATE_LANGUAGES },
    { key: 'reads', kind: 'choice', codes: true },
    { key: 'from', kind: 'choice', values: ['CONTACT', 'PARTY'] },
    { key: 'organisation', kind: 'choice' },
    { key: 'email', kind: 'choice', values: YES_NO },
  ],
})

/** All results (the search page). The words typed stay its search box; a customer is found by name there (an entry names one customer, shared work none: a filter would leave it out). */
export const SEARCH_FILTERS = listFilters({
  list: 'search.results',
  fields: [
    { key: 'type', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', codes: true },
    { key: 'company', kind: 'choice' },
  ],
})
