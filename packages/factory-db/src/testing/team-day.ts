import { seedUuid, type SeedContext } from '../seeding'

/**
 * owb-fl-lm4 (order workflow build, S5 LM round; the guards of …_floor_team_day_guards): a row of the new table TeamDayMissing that no
 * CLI seed writes, for the tests. The generated isolation test (isolation.pg.vitest.test.ts) writes it with this fixture in each
 * tenant, as testing/floor-baskets.ts does for fl0's wave. Per tenant of seed/_core.ts, at plant A1 of company A:
 *
 *   TeamDayMissing   team L1-A (seed/people.ts) has 2 people missing on 27 Nov, set by A1's team lead on the cutting tablet
 *                    (the first row)
 *
 * Written as the app does, in the floor scope of A1 signed in as the lead. The first row (an id that starts with eight zeros) is the
 * plain one a generated copy may repeat (the copy's day moves a thousand years: one row per team and day). Idempotent: inserted once
 * (skipped when it exists). Needs the people and production seeds of the same namespace first.
 */

/** A fixed day before the day this was built (history: it never moves). */
const DAY = new Date('2026-11-27T00:00:00.000Z')
const AT = new Date('2026-11-27T07:30:00.000Z')

export interface TeamDayFixture {
  readonly tenantId: string
  readonly companyId: string
  /** Plant A1. */
  readonly siteId: string
  /** Team L1-A of A1. */
  readonly teamId: string
  /** A1's team lead (a worker) and the cutting tablet. */
  readonly leadId: string
  readonly deviceId: string
  readonly ids: { readonly missing: string }
}

export async function seedTeamDay(context: SeedContext): Promise<TeamDayFixture> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `team-day:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const made: TeamDayFixture = {
    tenantId: base('tenant'),
    companyId: base('company:A'),
    siteId: base('site:A1'),
    teamId: base('people:team:A1:L1-A'),
    leadId: base('worker:A1:lead'),
    deviceId: base('device:A1:cutting'),
    ids: { missing: firstId('missing:L1-A:2026-11-27') },
  }
  const floor = { audience: 'floor', tenantId: made.tenantId, actorId: made.leadId, siteId: made.siteId } as const

  await db.withScope(floor, async (client) => {
    const lead = await client.worker.findUnique({ where: { id: made.leadId }, select: { employeeId: true } })
    if (!lead) throw new Error("team-day fixture: needs A1's team lead (seed/people.ts, seed/production.ts) of the same namespace")
    await client.teamDayMissing.createMany({
      data: [
        {
          id: made.ids.missing,
          companyId: made.companyId,
          siteId: made.siteId,
          teamId: made.teamId,
          day: DAY,
          missing: 2,
          setByWorkerId: made.leadId,
          employeeId: lead.employeeId,
          deviceId: made.deviceId,
          clientEventId: 'seed-team-day-missing-1',
          createdAt: AT,
          updatedAt: AT,
        },
      ],
      skipDuplicates: true,
    })
  })
  return made
}
