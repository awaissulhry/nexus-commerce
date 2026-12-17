import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { ACCIDENT_LOG_FILTERS, ASKED_DECLARATION_FILTERS, DECLARATION_FILTERS, GATE_FEED_FILTERS, LOT_TEST_FILTERS, MATERIAL_PROFILE_FILTERS, REGISTER_FILTERS, SAFETY_REPORT_FILTERS, STATUS_BOARD_FILTERS, SUSTAINABILITY_CLAIM_FILTERS, TECHNICAL_FILE_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import type { CommandCaller } from '../../core/command'
import { listCertificates } from '../../modules/compliance/certificates/certificates'
import { listDeclarations } from '../../modules/compliance/declarations/read'
import { listRequests } from '../../modules/compliance/declarations-asked/read'
import { listProfiles } from '../../modules/compliance/material-profiles/profiles'
import { claimCounts, listClaims } from '../../modules/compliance/claims/reads'
import { gateFeed } from '../../modules/compliance/gates/events'
import { statusActions, statusBoard } from '../../modules/compliance/status/board'
import { countEntries, listEntries } from '../../modules/compliance/register/register'
import { listFiles } from '../../modules/compliance/techfiles/files'
import { countLots, listLots } from '../../modules/quality/lab/lots'
import { accidentLog, keptAccidents } from '../../modules/sales/safety-reports/accidents'
import { listReports, reportCounts } from '../../modules/sales/safety-reports/office'
import { askOnlyCaller, askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — every way the bars of the compliance lists can ask is a question the database knows, on the page and on its tiles (no
 * database here: what they find is the *.pg tests'). An unknown field is refused, never dropped.
 */

const { client } = askOnlyClient()
type Ask = (caller: CommandCaller, f: string) => Promise<unknown>

const LISTS: readonly [ListFilterSpec, right: string, Ask, ...Ask[]][] = [
  [TECHNICAL_FILE_FILTERS, 'compliance.certificates.view', (caller, f) => listFiles(caller as never, { f })],
  [DECLARATION_FILTERS, 'compliance.certificates.view', (caller, f) => listDeclarations(caller, { f }), (caller, f) => listDeclarations(caller, { f, recent: 'SUPERSEDED', limit: 10, skip: 10 })],
  [LOT_TEST_FILTERS, 'quality.lots.view', (caller, f) => listLots(caller, { f, view: 'waiting', limit: 10 }), (caller, f) => countLots(caller, { f, q: 'L' })],
  [ASKED_DECLARATION_FILTERS, 'compliance.certificates.view', (caller, f) => listRequests(caller as never, { f, q: 'A' })],
  [MATERIAL_PROFILE_FILTERS, 'compliance.certificates.view', (caller, f) => listProfiles(caller as never, { f, q: 'A' })],
  [REGISTER_FILTERS, 'compliance.register.view', (caller, f) => listEntries(caller, { f, view: 'recalls', limit: 10 }), (caller, f) => countEntries(caller, { f, q: 'A' })],
  [STATUS_BOARD_FILTERS, 'compliance.certificates.view', (caller, f) => statusBoard(caller as never, { f, q: 'A' }), (caller, f) => statusActions(caller as never, { f })],
  [GATE_FEED_FILTERS, 'compliance.certificates.view', (caller, f) => gateFeed(caller as never, { f, q: 'WO' })],
  [SUSTAINABILITY_CLAIM_FILTERS, 'compliance.certificates.view', (caller, f) => listClaims(caller, { f, state: 'all', q: 'A' }), (caller, f) => claimCounts(caller, { f })],
  [SAFETY_REPORT_FILTERS, 'sales.safety.view', (caller, f) => listReports(caller, { f, view: 'notSeen' }), (caller, f) => reportCounts(caller, { f, q: 'A' })],
  [ACCIDENT_LOG_FILTERS, 'sales.safety.view', (caller, f) => accidentLog(caller, { f, view: 'toTell' })],
]

describe('N33 — the compliance lists', () => {
  for (const [spec, right, ...asks] of LISTS) {
    it(`${spec.list} answers every field and refuses an unknown one`, async () => {
      const caller = askOnlyCaller(client, [right] as never)
      for (const ask of asks) {
        for (const f of everyAsk(spec)) await expect(ask(caller, f), f).resolves.toBeDefined()
        await expect(ask(caller, 'notAField:X')).rejects.toThrow(/does not know one of these filters/)
      }
    })
  }

  it('the certificates: a person of some customers gets the names of the covered products of those only, never another brand’s', async () => {
    const brand = '0190f0e2-7777-7000-8000-000000000001'
    const seen: string[] = []
    const spy = { certificate: { findMany: async (args: { select: { coverage: { where: unknown } } }) => (seen.push(JSON.stringify(args.select.coverage.where)), client.certificate.findMany(args as never)) } }
    const read = (parties: 'all' | string[]) => {
      const caller = askOnlyCaller(spy as never, ['compliance.certificates.view']) as unknown as { factoryContext: { grants: { parties: unknown }[] } }
      caller.factoryContext.grants[0]!.parties = parties
      return listCertificates(caller as never, {})
    }
    await expect(read('all')).resolves.toMatchObject({ certificates: [] })
    await expect(read([brand])).resolves.toMatchObject({ certificates: [] })
    expect(seen[0]).not.toContain('brandPartyId')
    // Its styles, and the finished items of its styles.
    expect(seen[1]!.split('brandPartyId').length - 1).toBeGreaterThanOrEqual(2)
    expect(seen[1]).toContain(brand)
  })

  it('the accident log: "to tell" and the order are decided over every accident, not over the page', () => {
    const row = (reportId: string, day: string, outcome: string, told: string | null, style: string | null = null) => ({ reportId, occurredOn: new Date(day), outcome, authorityToldAt: told ? new Date(told) : null, report: { style: style ? { id: style } : null } })
    const rows = [row('a', '2026-05-01', 'MINOR_HARM', null, 's1'), row('b', '2026-01-01', 'DEATH', null), row('c', '2026-06-01', 'SERIOUS_HARM', '2026-06-02'), row('d', '2026-04-01', 'SERIOUS_HARM', null)]
    const ids = (...args: Parameters<typeof keptAccidents>) => keptAccidents(...args).map((kept) => kept.reportId)
    expect(ids(rows, {})).toEqual(['d', 'b', 'c', 'a'])
    expect(ids(rows, { view: 'toTell' })).toEqual(['d', 'b'])
    expect(ids(rows, { told: 'no', from: '2026-04-15' as never })).toEqual(['a'])
    expect(ids(rows, {}, (kept) => kept.styleId === 's1')).toEqual(['a'])
  })
})
