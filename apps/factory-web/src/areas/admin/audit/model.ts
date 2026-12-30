import { businessDate } from '@nexus/factory-domain/core/time'
import { letterDayOf } from '@nexus/factory-domain/production/settings/monitoring'
import { AUDIT_AREAS, AUDIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { parseTerm } from '@nexus/factory-domain/views/filters/term'
import { olderWindow, termOfAddress, withOlder } from '../../../list-frame/filters/model'
import { GRAINS, type Loaded } from '../shared/model'
import { AUDIT_SURFACES, AUDIT_TILES, AUDIT_VIEWS, type AuditTileName, type AuditCounts, type AuditEntry, type AuditQuery, type AuditViewName } from './api'
import { looksLikeAddress } from '../security/events/model'
import type { WhoLookedModel } from './reads/view/WhoLookedCard'

/**
 * SCR-018 Audit log (design 02 admin.audit; PLT-072, PLT-073, PLT-077, PLT-084): every audited write the person may
 * read, newest first, as sentences for the Owner (Story) or one row per write (Table); saved views as tiles; filters
 * kept in the address (`?view=&f=&type=&record=&ip=&mode=&open=`: the filter bar is `f` (N33), read also from an older
 * link's `who`, `surface`, `type`, `area`, `company`, `period`, `from`, `to`); one entry in a
 * centred DetailModal (`?open=<id>`, J / K) with every field before → after, its context and the other rows of the same
 * request. Pure: the container (AuditPage.tsx) reads, the view draws, the tests hold every rule.
 *
 * Words are message keys of `admin-audit` (`audit.*`). An action is said by its own words when this page knows it
 * (`audit.did.<action with _>`), else as "changed" (`audit.did.other`) with the action's code beside it in the table and
 * the entry: never the API's words, never a guess. A floor worker is never named in the log (Owner answer W1): "A worker on
 * <device>".
 */

export const AUDIT_MODES = ['story', 'table'] as const
export type AuditMode = (typeof AUDIT_MODES)[number]

const DAY = 864e5
/** The windows of an older link (`?period=`), in days back from today. */
const PERIOD_DAYS: Readonly<Record<string, number>> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }

/** The tiles count the last 30 days (the same window for every tile, so the tiles and the list agree when chosen). */
const TILE_DAYS = 30

/** The areas of the action filter (an action's first part: `numbering` for `numbering.createSeries`). */
export const ACTION_AREAS = AUDIT_AREAS
export type ActionArea = (typeof ACTION_AREAS)[number]

/** The record types the bar offers: those this page has words for; the types of the rows read stand beside them. */
export const RECORD_TYPES = [
  'Company',
  'Site',
  'Line',
  'WorkCentre',
  'Station',
  'User',
  'Role',
  'Device',
  'Worker',
  'NumberSeries',
  'EmailIdentity',
  'IntegrationAccount',
  'ImportJob',
  'Printer',
  'StoredFile',
  'Thread',
  'Party',
  'Quote',
  'SalesOrder',
  'PurchaseOrder',
  'WorkOrder',
  'Lot',
  'Shipment',
  'Ddt',
  'Invoice',
  'Badge',
  'Bundle',
  'EmailOutbound',
  'FloorSession',
  'InboundEmail',
  'Invitation',
  'Material',
  'NumberBlock',
  'PortalSignInCode',
  'PrivacyNotice',
  'RoleAssignment',
  'Session',
  'Style',
] as const

export interface AuditFilters {
  view: AuditViewName | null
  /** One record's history (a link from the record): its type and id together, read through the record. */
  recordType: string | null
  recordId: string | null
  /** B-W2b-413: an address typed (matched through the sessions signed in from it: GET /audit/search `ip`). */
  ip: string | null
  /** N33: the filter bar's term. */
  f: string
}

export const NO_FILTERS: AuditFilters = { view: null, recordType: null, recordId: null, ip: null, f: '' }

const isOne = <T extends string>(list: readonly T[], value: string | null | undefined): value is T => typeof value === 'string' && (list as readonly string[]).includes(value)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/
const TYPE = /^[A-Z][A-Za-z0-9]{0,63}$/

/** The days of an older link's period (`?period=7d`, `?period=range&from=&to=`), as the bar asks them; `to` was the day after the last. */
function olderDays(get: (name: string) => string | null, now: Date): string | null {
  const period = get('period') ?? ''
  const days = PERIOD_DAYS[period]
  if (days) return olderWindow(businessDate(new Date(now.getTime() - days * DAY)), null)
  if (period !== 'range') return null
  const instant = (name: string) => {
    const value = get(name)
    return value && INSTANT.test(value) && !Number.isNaN(Date.parse(value)) ? Date.parse(value) : null
  }
  const from = instant('from')
  const to = instant('to')
  return olderWindow(from === null ? null : businessDate(new Date(from)), to === null ? null : businessDate(new Date(to - 1)))
}

/** The filters, the mode and the open entry as the address holds them; anything malformed of an older link is left out (a wrong `f` is said by the bar). */
export function stateFromParams(params: { get(name: string): string | null } | null | undefined, now: Date = new Date()): { filters: AuditFilters; mode: AuditMode; open: string | null } {
  const get = (name: string) => params?.get(name) ?? null
  const id = (name: string) => {
    const value = get(name)
    return value && UUID.test(value) ? value : null
  }
  const one = (list: readonly string[], name: string) => (isOne(list, get(name)) ? get(name) : null)
  const view = get('view')
  const mode = get('mode')
  const named = get('type')
  const type = named && TYPE.test(named) ? named : null
  const record = id('record')
  const ip = get('ip')
  return {
    filters: {
      view: isOne(AUDIT_VIEWS, view) ? view : null,
      recordType: record ? type : null,
      recordId: record,
      ip: ip && looksLikeAddress(ip) ? ip.trim() : null,
      f: withOlder(AUDIT_FILTERS, termOfAddress(params), { who: id('who'), surface: one(AUDIT_SURFACES, 'surface'), recordType: record ? null : type, area: one(ACTION_AREAS, 'area'), company: id('company'), site: id('site'), when: olderDays(get, now) }),
    },
    mode: isOne(AUDIT_MODES, mode) ? mode : 'story',
    open: id('open'),
  }
}

/** The address's query for these filters (the Story mode is the default, left out). */
export function paramsOf(filters: AuditFilters, mode: AuditMode, open: string | null = null): string {
  const out = new URLSearchParams()
  if (filters.view) out.set('view', filters.view)
  if (filters.recordType) out.set('type', filters.recordType)
  if (filters.recordId) out.set('record', filters.recordId)
  if (filters.ip) out.set('ip', filters.ip)
  if (filters.f) out.set('f', filters.f)
  if (mode !== 'story') out.set('mode', mode)
  if (open) out.set('open', open)
  return out.toString()
}

/** `path?query` (no `?` when there is nothing to say). */
export const withQuery = (path: string, query: string) => (query ? `${path}?${query}` : path)

/** The API query for the filters. */
export const queryOf = (filters: AuditFilters): AuditQuery => ({ ...filters })

/** The tiles' query: under the bar and the record, over the last 30 days unless the bar asks other days. An address typed has no counts. */
export function tilesQueryOf(filters: AuditFilters, now: Date): AuditQuery | null {
  if (filters.ip) return null
  return { recordType: filters.recordType, recordId: filters.recordId, f: filters.f, from: asksDays(filters.f) ? null : new Date(now.getTime() - TILE_DAYS * DAY).toISOString(), withCounts: true, limit: 1 }
}
export const asksDays = (term: string): boolean => parseTerm(term).clauses.some((clause) => clause.key === 'when')

/** Whether anything narrows the log beside the bar (a saved view, one record, an address typed). */
export const narrowed = (filters: AuditFilters): boolean => filters.view !== null || filters.recordId !== null || filters.ip !== null

// ---- words --------------------------------------------------------------------------------------------------------------

export interface Words {
  key: string
  params?: Readonly<Record<string, string | number>>
}

/** Who did it, in words: the office person's name; a floor worker NEVER by name (Owner answer W1). */
export function whoOf(entry: Pick<AuditEntry, 'audience' | 'actorName' | 'deviceName'>): Words {
  switch (entry.audience) {
    case 'OFFICE':
      return entry.actorName ? { key: 'audit.who.person', params: { name: entry.actorName } } : { key: 'audit.who.officeUnknown' }
    case 'FLOOR':
      return entry.deviceName ? { key: 'audit.who.floorOn', params: { device: entry.deviceName } } : { key: 'audit.who.floor' }
    case 'PARTNER':
      return { key: 'audit.who.partner' }
    case 'LINK':
      return { key: 'audit.who.link' }
    default:
      return { key: 'audit.who.system' }
  }
}

/** The action's area (its first part), when this page knows it. */
export function areaOf(action: string): ActionArea | null {
  const first = action.split('.')[0] ?? ''
  return isOne(ACTION_AREAS, first) ? first : null
}

/** The key of what was done (`audit.did.<action with _>`); the view falls back to "changed" when it has no words. */
export function didKey(action: string): string {
  return `audit.did.${action.replace(/[^A-Za-z0-9]+/g, '_')}`
}

/** A record type in words (`audit.type.<Type>`), else the type itself. */
export const typeKey = (recordType: string) => `audit.type.${recordType}`

/** The record's own name or number as the write recorded it (never a floor worker's name: W1). */
export function recordLabel(entry: Pick<AuditEntry, 'recordType' | 'before' | 'after'>): string | null {
  if (entry.recordType === 'Worker') return null
  const fields = ['number', 'formatted', 'code', 'name', 'legalName', 'label', 'domain', 'displayName', 'email', 'key', 'originalName']
  for (const side of [entry.after, entry.before]) {
    if (!side || typeof side !== 'object' || Array.isArray(side)) continue
    for (const field of fields) {
      const value = (side as Record<string, unknown>)[field]
      if (typeof value === 'string' && value.trim() !== '') return value.length > 60 ? `${value.slice(0, 59)}…` : value
      if (typeof value === 'number') return String(value)
    }
  }
  return null
}

/** The record's page, for the types the Office has a page for. */
export function recordHref(prefix: string, entry: Pick<AuditEntry, 'recordType' | 'recordId' | 'companyId'>): string | null {
  if (entry.recordId === null) return null
  const id = encodeURIComponent(entry.recordId)
  switch (entry.recordType) {
    case 'Company':
      return `${prefix}/admin/companies/${id}`
    case 'Site':
      return entry.companyId ? `${prefix}/admin/companies/${encodeURIComponent(entry.companyId)}/sites/${id}` : null
    case 'User':
      return `${prefix}/admin/users/${id}`
    case 'Role':
      return `${prefix}/admin/roles/${id}`
    case 'Device':
      return `${prefix}/admin/devices/${id}`
    case 'Worker':
      return `${prefix}/admin/users/floor/${id}`
    case 'NumberSeries':
      return `${prefix}/admin/documents?series=${id}`
    case 'IntegrationAccount':
      return `${prefix}/admin/connections/${id}`
    default:
      return null
  }
}

/** A short form of an id, for a record the page cannot name ("…3f9a12"). */
export const shortId = (id: string) => `…${id.replace(/-/g, '').slice(-6)}`

/** Company › site in words (the names the page read), or null when unknown. */
export function whereOf(entry: Pick<AuditEntry, 'companyId' | 'siteId'>, companies: AuditViewModel['companies']): string | null {
  if (!entry.companyId) return null
  const company = companies.find((item) => item.id === entry.companyId)
  if (!company) return null
  const site = entry.siteId ? company.sites.find((item) => item.id === entry.siteId) : null
  return site ? `${company.name} › ${site.name}` : company.name
}

// ---- before → after -----------------------------------------------------------------------------------------------------

export interface ChangeRow {
  field: string
  /** Display text; null: the field was not there on that side (unknown is "—" on screen). */
  from: string | null
  to: string | null
  changed: boolean
}

/** A recorded value as text: scalars as written, lists joined, objects as compact JSON (cut at 120 characters). */
export function valueText(value: unknown): string | null {
  if (value === undefined) return null
  if (value === null) return null
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value) && value.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item))) return value.map((item) => (item === null ? '—' : String(item))).join(', ')
  const json = JSON.stringify(value)
  return json.length > 120 ? `${json.slice(0, 119)}…` : json
}

const objectOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** Every field of the write, before → after, in the order recorded (after's fields first); changed ones marked. */
export function changeRows(before: unknown, after: unknown): ChangeRow[] {
  const from = objectOf(before)
  const to = objectOf(after)
  const fields = [...new Set([...Object.keys(to), ...Object.keys(from)])]
  return fields.map((field) => {
    const a = valueText(from[field])
    const b = valueText(to[field])
    return { field, from: a, to: b, changed: JSON.stringify(from[field] ?? null) !== JSON.stringify(to[field] ?? null) }
  })
}

/** The changed fields only (the table's "What changed" shows the first two, then "+ N more"). */
export const changedRows = (before: unknown, after: unknown) => changeRows(before, after).filter((row) => row.changed)

/** A field in words (`audit.field.<name>`), else its name split into words ("startValue" → "start value"). */
export const fieldKey = (field: string) => `audit.field.${field.replace(/[^A-Za-z0-9]+/g, '_')}`
export const fieldWords = (field: string) =>
  field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.]+/g, ' ')
    .toLowerCase()
    .trim()

/** The fields that hold the basis for naming workers: the floor rules' and a purpose of people data's. */
const BASIS_FIELDS: readonly string[] = ['monitoringBasis', 'basis']
/**
 * A recorded value in words, where this page has some: a code of a list (`audit.value.<field>.<CODE>`; the view shows the value itself
 * when the catalogue has none), and the day the workers got the letter. Null: no words, show the value.
 */
export function valueKey(field: string, value: string | null): { key: string; params?: Record<string, string> } | null {
  const day = letterDayOf(value)
  if (day) return { key: 'audit.value.letterOn', params: { day } }
  return value !== null && /^[A-Z][A-Z_]+$/.test(value) ? { key: `audit.value.${BASIS_FIELDS.includes(field) ? 'basis' : field.replace(/[^A-Za-z0-9]+/g, '_')}.${value}` } : null
}

/** The money grains the person does not hold (permissions `money.<grain>`): their values are left out of the log. */
export function hiddenGrains(permissions: readonly string[]): string[] {
  const held = new Set(permissions)
  return GRAINS.filter((grain) => !held.has(`money.${grain}`))
}

/** The device recorded its own time, and it differs from the server's by a second or more. */
export function deviceTimeDiffers(entry: Pick<AuditEntry, 'at' | 'deviceTime'>): boolean {
  if (!entry.deviceTime) return false
  return Math.abs(new Date(entry.deviceTime).getTime() - new Date(entry.at).getTime()) >= 1000
}

/** Rows that match the "find on this page" words (who, action, record, reason). */
export function findOnPage(entries: readonly AuditEntry[], find: string, words: (entry: AuditEntry) => string): AuditEntry[] {
  const needle = find
    .trim()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
  if (needle === '') return [...entries]
  return entries.filter((entry) =>
    words(entry)
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .includes(needle),
  )
}

// ---- the view model -----------------------------------------------------------------------------------------------------

export interface AuditOpen {
  id: string
  /** Null: not among the rows read (the API reads no single entry yet). */
  entry: AuditEntry | null
  /** The other rows the same request wrote. */
  siblings: Loaded<AuditEntry>
  /** B-W2b-413 ("IP in the table"): the country of the session it was written in; null none known; undefined still reading. */
  country?: string | null
}

export interface AuditViewModel {
  /** `/w/<company>`. */
  prefix: string
  mode: AuditMode
  filters: AuditFilters
  entries: Loaded<AuditEntry>
  /** More, older rows exist ("Show older"). */
  nextBefore: string | null
  older?: { loading: boolean; problem: string | null }
  /** The saved views' counts under the bar, over the last 30 days unless the bar asks other days; null while unknown ("—"). */
  counts: AuditCounts | null
  asOf: string | null
  /** The office people for the Who filter; null: not offered (the person may not see people: users.view). */
  people: ReadonlyArray<{ id: string; name: string }> | null
  /** The companies and sites the person may see, for "Where" and the company filter. */
  companies: ReadonlyArray<{ id: string; name: string; sites: ReadonlyArray<{ id: string; name: string }> }>
  /** The person may read the log (audit.read). */
  canRead: boolean
  /** The grains whose values are left out for this person. */
  hiddenGrains: readonly string[]
  /** Find on the rows shown (a page of 50 and the older pages loaded). */
  find: string
  open: AuditOpen | null
  /** The record the filters name, in words, when known (the "Record's history" chip). */
  recordWords?: string | null
  /** B-W2b-413: Who looked (audit.reads.view; reads/), absent without the right. */
  reads?: WhoLookedModel | null
}

/** The address of one entry on this page (filters kept). */
export const entryHref = (prefix: string, model: Pick<AuditViewModel, 'filters' | 'mode'>, id: string) => withQuery(`${prefix}/admin/audit`, paramsOf(model.filters, model.mode, id))

/** The log filtered to one record (its whole history), from an entry. */
export function recordHistoryFilters(entry: Pick<AuditEntry, 'recordType' | 'recordId'>): AuditFilters {
  return { ...NO_FILTERS, recordType: entry.recordType, recordId: entry.recordId }
}

/** Tiles in the design's order. */
export const TILES: readonly AuditTileName[] = AUDIT_TILES
