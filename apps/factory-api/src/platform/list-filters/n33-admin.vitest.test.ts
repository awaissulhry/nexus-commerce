import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { AUDIT_FILTERS, BLOCKED_ADDRESS_FILTERS, CONTACT_LANGUAGE_FILTERS, DATA_REQUEST_FILTERS, ERROR_QUEUE_FILTERS, IMPORT_FILTERS, MAIL_LOG_FILTERS, SEARCH_FILTERS, SECURITY_EVENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin'
import { AUDIT_AUDIENCES } from '../audit/contract'
import { listAudit } from '../audit/read'
import { searchAudit } from '../audit/search/search'
import { SECURITY_EVENT_KINDS, SECURITY_SURFACES } from '../audit/security-events/contract'
import { listSecurityEvents } from '../audit/security-events/read'
import { listErrors } from '../admin/errors/errors'
import { listBlocked, listDelivery } from '../email-out/delivery/log'
import { listImports } from '../imports/jobs'
import { listRequests } from '../privacy/requests/read'
import { searchRecords } from '../search/search'
import { contactLanguages } from '../templates/language'
import { actorOf } from '../../core/context'
import type { CommandCaller } from '../../core/command'
import { askOnlyCaller, askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — every way the bars of the admin pages can ask is a question the database knows, on the page and on its tiles (no database here:
 * what they find is the *.pg tests'). An unknown field is refused, never dropped.
 */
const { client } = askOnlyClient()

type Ask = (caller: CommandCaller, f: string) => Promise<unknown>
const LISTS: readonly [ListFilterSpec, right: string, Ask, ...Ask[]][] = [
  [AUDIT_FILTERS, 'audit.read', async (caller, f) => listAudit(client, actorOf(caller.factoryContext!), { f, view: 'roles', withCounts: true, limit: 50 }), (caller, f) => searchAudit(caller, { f, ip: '192.0.2.10', limit: 50 })],
  [SECURITY_EVENT_FILTERS, 'security.events.view', (caller, f) => listSecurityEvents(caller, { f, view: 'exports', limit: 50 })],
  [MAIL_LOG_FILTERS, 'email.delivery.view', (caller, f) => listDelivery(caller, { f })],
  [BLOCKED_ADDRESS_FILTERS, 'email.delivery.view', (caller, f) => listBlocked(caller, { f, state: 'UNBLOCKED' })],
  [CONTACT_LANGUAGE_FILTERS, 'parties.view', (caller, f) => contactLanguages(caller, { f, limit: 50 })],
  [SEARCH_FILTERS, 'orders.view', (caller, f) => searchRecords(caller, { f, q: 'pista', limit: 50, offset: 0 })],
  [DATA_REQUEST_FILTERS, 'privacy.requests.view', (caller, f) => listRequests(caller, { f, view: 'all' }, new Date())],
  [IMPORT_FILTERS, 'imports.view,users.view', (caller, f) => listImports(caller, { f })],
  [ERROR_QUEUE_FILTERS, 'integrations.view', (caller, f) => listErrors(caller, { f, view: 'all', limit: 50 })],
]

describe('N33 — the admin lists', () => {
  for (const [spec, right, ...asks] of LISTS) {
    it(`${spec.list} answers every field and refuses an unknown one`, async () => {
      const caller = askOnlyCaller(client, right.split(',') as never)
      for (const ask of asks) {
        for (const f of everyAsk(spec)) await expect(ask(caller, f), f).resolves.toBeDefined()
        await expect(ask(caller, 'notAField:X')).rejects.toThrow(/does not know one of these filters/)
      }
    })
  }

  it('a search asks its bar beside the wall: the results by type, the count of each type without it; messages only when asked', async () => {
    const { client: db, asked } = askOnlyClient()
    const caller = askOnlyCaller(db, ['orders.view'] as never)
    const sql = async (f: string, type?: string) => {
      asked.length = 0
      await searchRecords(caller, { f, type, q: 'pista', limit: 50, offset: 0 })
      return asked.filter((text) => text.includes('"SearchEntry" e'))
    }
    const [rows, counts] = await sql('type:SalesOrder,Quote;status:READY;company:0190f0e2-1111-7000-8000-000000000001')
    expect(rows).toMatch(/"viewPermission" = ANY\(.*e\."status" IN \(\$\d+\).*e\."companyId"::text IN \(\$\d+\) AND e\."recordType" IN \(\$\d+, \$\d+\)/s)
    expect(counts).toMatch(/e\."status" IN .* GROUP BY/s)
    expect(counts).not.toMatch(/"recordType" IN/)
    // The wall around some conversations names messages too, in brackets of its own: only the plain word leaves all of them out.
    expect(rows).toMatch(/AND e\."recordType" <> 'Message'(?! OR)/)
    expect((await sql('type:SalesOrder', 'Message'))[0]).not.toMatch(/AND e\."recordType" <> 'Message'(?! OR)/)
  })

  it('the bar names every surface and kind the logs keep', () => {
    const valuesOf = (spec: ListFilterSpec, key: string) => spec.fields.flatMap((field) => (field.key === key && field.kind === 'choice' ? (field.values ?? []) : []))
    expect(valuesOf(AUDIT_FILTERS, 'surface')).toEqual(AUDIT_AUDIENCES)
    expect(valuesOf(SECURITY_EVENT_FILTERS, 'event')).toEqual(SECURITY_EVENT_KINDS)
    expect(valuesOf(SECURITY_EVENT_FILTERS, 'surface')).toEqual(SECURITY_SURFACES)
  })
})
