import { isUuid } from '@nexus/factory-domain/core/ids'
import { AUDIT_AREAS, AUDIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { actorOf } from '../../../core/context'
import { barTermWith, defineExportSource } from '../../exports/source'
import { fieldLineText } from '../../threads/timeline/field-lines'
import { AUDIT_AUDIENCES, AUDIT_VIEWS, RECORD_TYPE } from '../contract'
import { AUDIT_READ } from '../read'
import { contextOf, entryViewsOf, searchPage, searchWhere, type SearchQuery } from './search'
import type { SearchEntryView } from './contract'

/**
 * Admin › Data › Audit log (SCR-018, `/admin/audit`; B-W2b-399, PLT-077 "export the result"): the search as a file, through
 * the search's own read (audit.read over the rows, the caller's grains for money: a money field of a grain the person lacks
 * says it is hidden, never its value). The address is the page's (apps/factory-web areas/admin/audit model.ts paramsOf): `view`,
 * `f` (N33: the filter bar), `type` with `record` (one record's history), and, of an older link, `who`, `surface`, `type`, `area` (an
 * action's first word), `company`, `period` (24h, 7d, 30d, 90d back from the day the export is asked; `range` with `from`, `to`), and the search's own terms for the screens of B-W2b-413: `action`, `site`, `request`, `ip`, `from`, `to`.
 * Newest first, 50 000 rows at most (the export's limit).
 */

const PERIOD_DAYS: Readonly<Record<string, number>> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }
const DAY = 864e5
const dayOf = (value: number) => businessDate(new Date(value), BUSINESS_TIME_ZONE)
/** The days of an older link's period, as its page reads them into the bar (areas/admin/audit model.ts olderDays). */
function olderDays(address: URLSearchParams): { from: string | null; to: string | null } | null {
  const days = PERIOD_DAYS[address.get('period') ?? '']
  if (days) return { from: dayOf(Date.now() - days * DAY), to: null }
  const from = Date.parse(address.get('from') ?? '')
  const to = Date.parse(address.get('to') ?? '')
  return { from: Number.isNaN(from) ? null : dayOf(from), to: Number.isNaN(to) ? null : dayOf(to - 1) }
}
const oneOf = <T extends string>(values: readonly T[], value: string | null): T | undefined => ((values as readonly string[]).includes(value ?? '') ? (value as T) : undefined)
const idOf = (value: string | null): string | undefined => (value && isUuid(value) ? value : undefined)

export const auditSearchExport = defineExportSource<SearchQuery, SearchEntryView>({
  listKey: 'admin.audit',
  permission: AUDIT_READ,
  query(address) {
    const action = address.get('action')
    const record = idOf(address.get('record'))
    const type = address.get('type')
    const ofType = type && RECORD_TYPE.test(type) ? type : null
    const request = address.get('request')
    return {
      ...(oneOf(AUDIT_VIEWS, address.get('view')) ? { view: oneOf(AUDIT_VIEWS, address.get('view')) } : {}),
      f: barTermWith(address, AUDIT_FILTERS, {
        who: idOf(address.get('who')),
        surface: oneOf(AUDIT_AUDIENCES, address.get('surface')),
        recordType: record ? null : ofType,
        area: oneOf(AUDIT_AREAS, address.get('area')),
        company: idOf(address.get('company')),
        site: idOf(address.get('site')),
        when: olderDays(address),
      }),
      ...(record && ofType ? { recordType: ofType } : {}),
      ...(record ? { recordId: record } : {}),
      ...(action && /^[a-z][A-Za-z0-9.]{0,99}$/.test(action) ? { action } : {}),
      ...(request && request.length <= 100 ? { requestId: request } : {}),
      ...(address.get('ip') ? { ip: address.get('ip')!.trim().slice(0, 45) } : {}),
    }
  },
  async read(caller, query, cursor, limit) {
    const actor = actorOf(contextOf(caller))
    return caller.withClient(async (client) => {
      const where = await searchWhere(client, actor, query)
      const { rows, nextBefore } = await searchPage(client, where, cursor, limit)
      return { rows: await entryViewsOf(client, actor, rows), next: nextBefore }
    })
  },
  columns: {
    at: { value: (row) => ({ at: row.at }) },
    who: { value: (row, words) => row.actorName ?? (row.deviceName ? `${words(`surface.${row.audience}`)} · ${row.deviceName}` : words(`surface.${row.audience}`)) },
    surface: { value: (row, words) => words(`surface.${row.audience}`) },
    action: { value: (row) => row.action },
    record: { value: (row) => row.recordId ? `${row.recordType} · ${row.recordId}` : row.recordType },
    changed: { value: (row, words) => row.lines.map((line) => fieldLineText(line, words('hidden'))).join('; ') },
    reason: { value: (row) => row.reason },
    request: { value: (row) => row.requestId },
  },
  words: {
    it: {
      'surface.OFFICE': 'Ufficio',
      'surface.FLOOR': 'Reparto',
      'surface.PARTNER': 'Portale',
      'surface.LINK': 'Link',
      'surface.SYSTEM': 'Sistema',
      hidden: 'nascosto',
    },
    en: {
      'surface.OFFICE': 'Office',
      'surface.FLOOR': 'Floor',
      'surface.PARTNER': 'Portal',
      'surface.LINK': 'Link',
      'surface.SYSTEM': 'System',
      hidden: 'hidden',
    },
  },
})
