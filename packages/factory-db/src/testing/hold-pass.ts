import { seedAt } from '../seed-calendar'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * owr-s5-c15 (#2671, owr-s5-c15-fold; the guards of …_production_floor_overrides_guards): a row of the new table HoldPass that no
 * CLI seed writes, for the tests. The generated isolation test (isolation.pg.vitest.test.ts) writes it with this fixture in each
 * tenant, as testing/team-day.ts does for its wave. Per tenant of seed/_core.ts, at plant A1 of company A, on SEED-WO-0001's
 * bundle 2 (seed/production.ts):
 *
 *   QualityHold  two standing (ACTIVE) quality holds of bundle 2, placed by A1's operator on the cutting tablet and numbered from
 *                company A's HOLD series there, as seed/holds.ts places HLD-2026-0001 (a pass needs a standing record of its kind;
 *                no seed leaves one on a basket). Bundle 2 only: the generated OperationScan copy reports on bundle 1, which a
 *                hold would refuse.
 *   HoldPass     A1's team lead lets bundle 2 work on under the first hold, with a reason, on the cutting tablet (the first row).
 *                The second hold stays without a pass: the free record the isolation test's adjustCopy gives a copied pass (a
 *                pass is given once per record, kind and basket).
 *
 * Written as the app does, in the floor scope of A1: the pass in the same transaction as the override kit's declaration
 * (factory_override_allow QUALITY_HOLD with the reason, as platform/overrides passChecks does; the HoldPass guard asks
 * factory_override_allows). The first row (an id that starts with eight zeros) is the plain one a generated copy may repeat; the
 * holds and their numbers get ids that start with eight f's, so those tables' first rows stay the ones their seeds chose. Every
 * word is made up. Idempotent: each row is written once (skipped when it exists). Needs the people, production and holds seeds of
 * the same namespace first.
 */

const YEAR = '2026'
/** The seeds' future (seed-calendar.ts): the afternoon of the day seed/holds.ts holds hide SEED-HIDE-0002. */
const T = {
  day: seedAt('2026-11-21T00:00:00.000Z'),
  held: [seedAt('2026-11-21T14:00:00.000Z'), seedAt('2026-11-21T14:05:00.000Z')] as const,
  passed: seedAt('2026-11-21T14:30:00.000Z'),
} as const
const REASON = 'Seed: the shade is checked at the end of the line; the sleeves go on meanwhile.'

export interface HoldPassFixture {
  readonly tenantId: string
  readonly companyId: string
  /** Plant A1. */
  readonly siteId: string
  /** SEED-WO-0001 (A1) and its bundle 2, under both holds. */
  readonly workOrderId: string
  readonly bundleId: string
  /** A1's operator (who placed the holds), A1's team lead (who gave the pass) and the cutting tablet. */
  readonly operatorId: string
  readonly leadId: string
  readonly deviceId: string
  readonly ids: { readonly holds: readonly [string, string]; readonly pass: string }
}

export async function seedHoldPass(context: SeedContext): Promise<HoldPassFixture> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `hold-pass:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const lastId = (key: string): string => `ffffffff${id(key).slice(8)}`
  const made: HoldPassFixture = {
    tenantId: base('tenant'),
    companyId: base('company:A'),
    siteId: base('site:A1'),
    workOrderId: base('production:work-order:WO-0001'),
    bundleId: base('production:bundle:WO-0001:2'),
    operatorId: base('worker:A1:operator'),
    leadId: base('worker:A1:lead'),
    deviceId: base('device:A1:cutting'),
    ids: { holds: [lastId('hold:WO-0001:2:1'), lastId('hold:WO-0001:2:2')], pass: firstId('pass:WO-0001:2:1') },
  }
  const select = { id: true } as const
  const holdSeriesId = `ffffffff${base(`series:A:HOLD:MAIN:${YEAR}`).slice(8)}` // seed/numbering.ts
  const floor = (actorId: string) => ({ audience: 'floor', tenantId: made.tenantId, actorId, siteId: made.siteId }) as const

  // The holds: the operator holds bundle 2 at the cutting table, twice; each numbered from the HOLD series by the tablet, as
  // allocateNumber does there (the series row locked, its next number recorded, the counter moved).
  for (const [index, holdId] of made.ids.holds.entries()) {
    await db.withScope(floor(made.operatorId), (client) =>
      client.$transaction(async (tx) => {
        if (await tx.qualityHold.findUnique({ where: { id: holdId }, select })) return
        const bundle = await tx.bundle.findUnique({ where: { id: made.bundleId }, select })
        const [series] = await tx.$queryRaw<{ nextValue: number }[]>`SELECT "nextValue" FROM "NumberSeries" WHERE "id" = ${holdSeriesId}::uuid FOR UPDATE`
        if (!bundle || !series) throw new Error("hold-pass fixture: needs SEED-WO-0001's bundle 2 (seed/production.ts) and company A's HOLD series (seed/numbering.ts) of the same namespace")
        const value = series.nextValue
        const number = `HLD-${YEAR}-${String(value).padStart(4, '0')}`
        await tx.numberAllocation.create({
          data: {
            id: lastId(`allocation:HOLD:WO-0001:2:${index + 1}`),
            companyId: made.companyId,
            seriesId: holdSeriesId,
            kind: 'HOLD',
            value,
            formatted: number,
            documentDate: T.day,
            recordType: 'QualityHold',
            recordId: holdId,
            allocatedAt: T.held[index]!,
            // The floor's ledger names the tablet, never the worker.
            allocatedById: made.deviceId,
            requestId: `seed-hold-pass-${namespace}-hold-${index + 1}`,
          },
          select,
        })
        await tx.numberSeries.update({ where: { id: holdSeriesId }, data: { nextValue: value + 1, lastIssuedDate: T.day, updatedAt: T.held[index]! }, select })
        await tx.qualityHold.create({
          data: {
            id: holdId,
            number,
            companyId: made.companyId,
            siteId: made.siteId,
            subjectType: 'Bundle',
            subjectIds: [made.bundleId],
            reasonCode: 'QUALITY_CHECK',
            reasonNote: index === 0 ? 'Seed: the sleeves look a shade lighter than the body.' : 'Seed: a loose thread end at the cuff, to be checked.',
            placedAt: T.held[index]!,
            placedByWorkerId: made.operatorId,
            createdAt: T.held[index]!,
            updatedAt: T.held[index]!,
            createdById: made.operatorId,
          },
          select,
        })
      }),
    )
  }

  // The pass: the team lead lets bundle 2 work on under the first hold, with a reason, in the act that declares QUALITY_HOLD.
  await db.withScope(floor(made.leadId), (client) =>
    client.$transaction(async (tx) => {
      if (await tx.holdPass.findUnique({ where: { id: made.ids.pass }, select })) return
      const lead = await tx.worker.findUnique({ where: { id: made.leadId }, select: { employeeId: true } })
      if (!lead) throw new Error("hold-pass fixture: needs A1's team lead (seed/people.ts, seed/production.ts) of the same namespace")
      await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY['QUALITY_HOLD']::text[], ${REASON}) AS ok`
      await tx.holdPass.create({
        data: {
          id: made.ids.pass,
          companyId: made.companyId,
          siteId: made.siteId,
          workOrderId: made.workOrderId,
          bundleId: made.bundleId,
          kind: 'QUALITY_HOLD',
          recordId: made.ids.holds[0],
          reason: REASON,
          givenAt: T.passed,
          givenByUserId: null,
          givenByWorkerId: made.leadId,
          employeeId: lead.employeeId,
          deviceId: made.deviceId,
        },
        select,
      })
    }),
  )
  return made
}
