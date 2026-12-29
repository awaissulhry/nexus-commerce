import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { ACCIDENT_LOG_FILTERS, ASKED_DECLARATION_FILTERS, DECLARATION_FILTERS, GATE_FEED_FILTERS, LOT_TEST_FILTERS, MATERIAL_PROFILE_FILTERS, REGISTER_FILTERS, SAFETY_REPORT_FILTERS, STATUS_BOARD_FILTERS, SUSTAINABILITY_CLAIM_FILTERS, TECHNICAL_FILE_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import type { CommandCaller } from '../../core/command'
import { certificateDetail, listCertificates } from '../../modules/compliance/certificates/certificates'
import { certificateDepth } from '../../modules/compliance/certificates-depth/depth'
import { changeViews } from '../../modules/compliance/register-of-rules/store'
import { renewalsView } from '../../modules/compliance/renewals/renewals'
import { expiriesOf } from '../../modules/compliance/reports/facts'
import { actorOf } from '../../core/context'
import { listDeclarations } from '../../modules/compliance/declarations/read'
import { listRequests } from '../../modules/compliance/declarations-asked/read'
import { listProfiles } from '../../modules/compliance/material-profiles/profiles'
import { claimCounts, listClaims } from '../../modules/compliance/claims/reads'
import { gateFeed } from '../../modules/compliance/gates/events'
import { comingUp } from '../../modules/insights/coming-up'
import { whereUsed } from '../../modules/product/where-used/where-used'
import { datedFor } from '../alerts/evaluators'
import { statusActions, statusBoard, statusExpiries } from '../../modules/compliance/status/board'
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
    const spy = { company: client.company, certificate: { findMany: async (args: { select: { coverage: { where: unknown } } }) => (seen.push(JSON.stringify(args.select.coverage.where)), client.certificate.findMany(args as never)) } }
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

  it('the brand wall on every read of a certificate: its page, its parts, its renewal, a change of a standard, "What expires next", Home, "Where used" and its alert', async () => {
    const brand = '0190f0e2-7777-7000-8000-000000000001'
    const id = '0190f0e2-7777-7000-8000-000000000002'
    const day = new Date('2026-01-01')
    const row = { id, companyId: null, holderPartyId: null, standard: 'EN 17092-3:2020', number: 'C-1', status: 'VALID', validFrom: day, validTo: day, createdAt: day, updatedAt: day, statusChangedAt: null, notifiedBodyId: null, notifiedBodyNumber: '0000', performanceLevels: null, baseCertificateId: null, successorId: id, successor: { id, number: 'C-2', validFrom: day, validTo: day, status: 'VALID' }, renews: null }
    const asked = async (parties: 'all' | string[], read: (db: never, actor: never, context: never, caller: never) => Promise<unknown>, rows: Readonly<Record<string, unknown[]>> = {}) => {
      const seen: Record<string, string[]> = { certificate: [], certificateCoverage: [], sustainabilityClaim: [], supplierDeclarationRequest: [], style: [] }
      const spied = Object.fromEntries(Object.keys(seen).map((model) => [model, new Proxy({}, {
        get: (_, method: string) => async (args: { where?: unknown }) => {
          if (method === 'findMany' || method === 'count') seen[model]!.push(JSON.stringify(args.where))
          if (method === 'count') return 3
          return method.startsWith('findUnique') || method === 'findFirst' ? (model === 'certificate' ? row : { id, companyId: null, brandPartyId: null, sizeScaleId: null, measurementTemplateId: null, copiedFromStyleId: null, copiedFromRevisionId: null }) : (rows[model] ?? [])
        },
      })]))
      const db = new Proxy(client as object, { get: (target, key: string) => spied[key] ?? (target as Record<string, unknown>)[key] })
      const caller = askOnlyCaller(db as never, ['compliance.certificates.view', 'compliance.certificates.manage', 'product.styles.view']) as unknown as { factoryContext: { grants: { parties: unknown }[] } }
      caller.factoryContext.grants[0]!.parties = parties
      const answer = await read(db as never, actorOf(caller.factoryContext as never) as never, caller.factoryContext as never, caller as never)
      return { answer, seen }
    }
    // Its page: the names of the customers the person works with; the count as it is, as the list says it.
    const page = (parties: 'all' | string[]) => asked(parties, (db, actor) => certificateDetail(db, actor, id))
    expect((await page('all')).seen.certificateCoverage!.join()).not.toContain('brandPartyId')
    const limited = await page([brand])
    expect(limited.seen.certificateCoverage!.filter((where) => where.includes('brandPartyId') && where.includes(brand))).toHaveLength(1)
    expect(limited.answer).toMatchObject({ coverage: [], coverageCount: 3 })
    // Its parts and its renewal.
    for (const read of [(db: never, _actor: never, context: never) => certificateDepth(db, context, id, new Date('2026-01-02T12:00:00.000Z')), (db: never, actor: never) => renewalsView(db, actor, id, id, new Date('2026-01-02T12:00:00.000Z'))]) {
      const { seen } = await asked([brand], read)
      expect(seen.certificateCoverage!.length).toBeGreaterThan(0)
      for (const where of seen.certificateCoverage!) expect(where).toContain('brandPartyId')
    }
    // A change of a standard names no certificate another customer holds; the calendar neither (nor its claims).
    const change = { id, standardId: id, newStandardId: null, certificateIds: [id], typeChangeReviewIds: [], taskId: null, noticedById: null, assessedById: null, closedById: null, kind: 'AMENDED', status: 'NOTICED', noticedAt: day, createdAt: day, transitionEndsOn: null, assessedAt: null, closedAt: null }
    expect((await asked([brand], (db, actor) => changeViews(db, [change] as never, '2026-01-02', actor))).seen.certificate!.join()).toContain('holderPartyId')
    const calendar = await asked([brand], (db, actor) => expiriesOf(db, { actor, company: null, brand: null, today: '2026-01-02', sight: { certificates: true, register: false, lots: false, shipments: false } }, 12, null))
    expect(calendar.seen.certificate!.join()).toContain('holderPartyId')
    expect(calendar.seen.supplierDeclarationRequest!.join()).toContain('partyId')
    const board = await asked([brand], (db, _actor, context) => statusExpiries({ factoryContext: context, withClient: (work: (client: never) => unknown) => work(db) } as never, {}))
    expect(board.seen.sustainabilityClaim!.join()).toContain('brandPartyId')
    // Home "Coming up", "Where used" of a style, and the alert of a certificate that expires.
    const tomorrow = new Date(Date.now() + 2 * 86_400_000)
    const others = { certificate: [{ id, number: 'C-1', companyId: id, holderPartyId: '0190f0e2-7777-7000-8000-000000000003', validTo: tomorrow }] }
    const coming = await asked([brand], (_db, _actor, _context, caller) => comingUp(caller, {}), others)
    expect(coming.seen.certificate!.join()).toContain('holderPartyId')
    expect(JSON.stringify(coming.answer)).not.toContain('C-1')
    expect((await asked([brand], (_db, _actor, _context, caller) => whereUsed(caller, id), { certificateCoverage: [{ certificateId: id, sizes: [], status: 'ACTIVE' }] })).seen.certificate!.join()).toContain('holderPartyId')
    const alert = await asked('all', (db) => datedFor('CERTIFICATE_EXPIRING', db, { companyId: null, siteId: null, threshold: { daysBefore: 90, workingDays: false } } as never, new Date()), others)
    expect(alert.answer).toMatchObject([{ label: 'C-1', scope: { partyId: others.certificate[0]!.holderPartyId } }])
  })

  it('the accident log: "to tell" and the order are decided over every accident, not over the page', () => {
    const row = (reportId: string, day: string, outcome: string, told: string | null, style: string | null = null) => ({ companyId: 'co-a', reportId, occurredOn: new Date(day), outcome, authorityToldAt: told ? new Date(told) : null, report: { style: style ? { id: style } : null } })
    const rows = [row('a', '2026-05-01', 'MINOR_HARM', null, 's1'), row('b', '2026-01-01', 'DEATH', null), row('c', '2026-06-01', 'SERIOUS_HARM', '2026-06-02'), row('d', '2026-04-01', 'SERIOUS_HARM', null)]
    const ids = (...args: Parameters<typeof keptAccidents>) => keptAccidents(...args).map((kept) => kept.reportId)
    expect(ids(rows, {})).toEqual(['d', 'b', 'c', 'a'])
    expect(ids(rows, { view: 'toTell' })).toEqual(['d', 'b'])
    expect(ids(rows, { told: 'no', from: '2026-04-15' as never })).toEqual(['a'])
    expect(ids(rows, {}, (kept) => kept.styleId === 's1')).toEqual(['a'])
  })
})
