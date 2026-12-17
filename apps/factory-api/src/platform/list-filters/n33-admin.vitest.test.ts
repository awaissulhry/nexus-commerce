import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { AUDIT_FILTERS, SECURITY_EVENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin'
import { AUDIT_AUDIENCES } from '../audit/contract'
import { listAudit } from '../audit/read'
import { searchAudit } from '../audit/search/search'
import { SECURITY_EVENT_KINDS, SECURITY_SURFACES } from '../audit/security-events/contract'
import { listSecurityEvents } from '../audit/security-events/read'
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

  it('the bar names every surface and kind the logs keep', () => {
    const valuesOf = (spec: ListFilterSpec, key: string) => spec.fields.flatMap((field) => (field.key === key && field.kind === 'choice' ? (field.values ?? []) : []))
    expect(valuesOf(AUDIT_FILTERS, 'surface')).toEqual(AUDIT_AUDIENCES)
    expect(valuesOf(SECURITY_EVENT_FILTERS, 'event')).toEqual(SECURITY_EVENT_KINDS)
    expect(valuesOf(SECURITY_EVENT_FILTERS, 'surface')).toEqual(SECURITY_SURFACES)
  })
})
