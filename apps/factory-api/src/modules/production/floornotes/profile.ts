import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { businessDate, businessDayStart } from '@nexus/factory-domain/core/time'
import { FLOOR_PROBLEM_CODES } from '@nexus/factory-domain/production/baskets/signals'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { floorSteppedUp } from '../../../platform/auth/floor/step-up'
import { floorOf, systemView } from '../scans/access'
import { scanSubjectFor } from '../settings/subject'

/**
 * The Me page's read (owb- order workflow, S5 fl3 step 4; design floorMe; GET /floor/me stays the session's, platform/auth/floor):
 *
 *   GET /floor/me/profile   my team and its leader, the departments I may work in, today's done count for my eyes, my language
 *                           and the site's floor languages
 *
 * floor.work, the signed-in worker only. The floor role reads no People: after the session is checked the API reads the worker's
 * own rows in the tenant's system view (as My day). No new data:
 *   - team: the worker's live team at the site (Worker → employee → TeamMember, as floornotes/asks.ts reads it); its leader
 *     (the team's live lead) by their floor name only where the site names workers (else `{ name: null }`); owr-s5-20 step 8 (look F7;
 *     P/floor.js floorMe `T.lead !== UI.person`): `self` — the leader IS the reader (the same employee), so a team leader's own Me
 *     hides "Team leader: <herself>" by identity, never by role and name (a namesake). A yes or no of the reader's own: no id goes back;
 *   - departments: owr-s3-fin3 (finish audit row 6, Way B; prototype floor.js:96 skillsOf) — the departments the office pressed on
 *     for the worker's person (EmployeeDepartment in force, people/employees/departments.ts), the worker's OWN rows only; none
 *     known → every active department (`departmentsFrom: 'ALL'`). `SKILLS` keeps its name in the floor's contract and now means
 *     "the person's own departments" (it read the skills' operations before; the skills are no longer read here);
 *   - doneToday: the baskets I reported today and did not undo, ONLY after the PIN step-up (My day's rule: every figure asks the
 *     PIN again; Owner answer F1) and only where the site names workers; else null. Never anyone else's figure;
 *   - locale: the worker's floor language; floorLocales: the site's (a language is added only with its worker notice in force).
 */

const asWords = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}

const DEPARTMENT = { id: true, number: true, name: true, shortName: true, tone: true, icon: true, nameI18n: true } as const

export interface ProfileAnswer {
  readonly subject: 'WORKER' | 'STATION'
  readonly team: { readonly id: string; readonly name: string } | null
  /** owr-s5-20 step 8: `self` — the team's leader is the reader (the same employee). */
  readonly leader: { readonly name: string | null; readonly self: boolean } | null
  readonly departments: { readonly id: string; readonly number: number; readonly name: string; readonly shortName: string; readonly tone: string; readonly icon: string; readonly nameI18n: Record<string, string> }[]
  readonly departmentsFrom: 'SKILLS' | 'ALL'
  readonly doneToday: number | null
  readonly locale: string
  readonly floorLocales: string[]
}

/** GET /floor/me/profile. */
export async function myProfile(caller: CommandCaller): Promise<ProfileAnswer> {
  const context = floorOf(caller)
  const now = serverClock.now()
  // The session's PIN proof (the device's current session, the worker signed in now).
  const pinVerifiedAt = await caller.withClient(async (db) => {
    const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } })
    if (!device?.currentSessionId) return null
    const session = await db.floorSession.findUnique({ where: { id: device.currentSessionId }, select: { workerId: true, pinVerifiedAt: true } })
    return session && session.workerId === context.actorId ? session.pinVerifiedAt : null
  })
  return systemView(caller).withClient(async (db) => {
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { companyId: true, timezone: true, floorLocales: true } })
    if (!site) throw new NotFoundError('Site not found.', 'Stabilimento non trovato.')
    const subject = await scanSubjectFor(db, context.siteId)
    const worker = await db.worker.findUnique({ where: { id: context.actorId }, select: { employeeId: true, locale: true } })
    const today = businessDate(now, site.timezone)
    const day = new Date(`${today}T00:00:00.000Z`)
    const live = { since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }] }

    // My team and its leader.
    const membership = worker?.employeeId
      ? await db.teamMember.findFirst({ where: { employeeId: worker.employeeId, siteId: context.siteId, ...live, team: { status: 'ACTIVE' } }, orderBy: [{ since: 'desc' }, { id: 'asc' }], select: { team: { select: { id: true, name: true } } } })
      : null
    let leader: { readonly name: string | null; readonly self: boolean } | null = null
    if (membership) {
      const lead = await db.teamMember.findFirst({ where: { teamId: membership.team.id, isLead: true, ...live }, orderBy: [{ since: 'desc' }, { id: 'asc' }], select: { employeeId: true } })
      if (lead) {
        const name = subject === 'WORKER' ? ((await db.worker.findFirst({ where: { employeeId: lead.employeeId, siteId: context.siteId, status: 'ACTIVE' }, select: { displayName: true } }))?.displayName ?? null) : null
        leader = { name, self: worker?.employeeId === lead.employeeId }
      }
    }

    // The departments I may work in: the ones the office pressed on for me (owr-s3-fin3), else every active one.
    const mine = worker?.employeeId ? await db.employeeDepartment.findMany({ where: { employeeId: worker.employeeId, until: null }, select: { departmentId: true } }) : []
    const fromSkills = [...new Set(mine.map((row) => row.departmentId))]
    const activeDepartments = (only: readonly string[] | null) =>
      db.department.findMany({
        where: { status: 'ACTIVE', OR: [{ companyId: null }, { companyId: site.companyId }], ...(only ? { id: { in: [...only] } } : {}) },
        orderBy: [{ seq: 'asc' }, { number: 'asc' }],
        select: DEPARTMENT,
      })
    const skilled = fromSkills.length > 0 ? await activeDepartments(fromSkills) : []
    const departmentRows = skilled.length > 0 ? skilled : await activeDepartments(null)

    // Today's done count, for my eyes only after the PIN step-up (My day's rule).
    let doneToday: number | null = null
    if (subject === 'WORKER' && floorSteppedUp(pinVerifiedAt, now)) {
      const reports = await db.operationScan.findMany({
        where: { siteId: context.siteId, workerId: context.actorId, kind: 'REPORT', serverTime: { gte: businessDayStart(today, site.timezone) } },
        select: { id: true, correctedBy: { where: { kind: 'UNDO' }, select: { id: true } } },
      })
      doneToday = reports.filter((report) => report.correctedBy.length === 0).length
    }

    return {
      subject,
      team: membership ? { id: membership.team.id, name: membership.team.name } : null,
      leader,
      departments: departmentRows.map((row) => ({ ...row, nameI18n: asWords(row.nameI18n) })),
      departmentsFrom: skilled.length > 0 ? 'SKILLS' : 'ALL',
      doneToday,
      locale: worker?.locale ?? 'it',
      floorLocales: [...site.floorLocales],
    }
  })
}

// ---- owb-fl-lm8 (S5 LM round 2; LF look/S5.md row 14): My day's three numbers ------------------------------------------------

export interface MyDayAnswer {
  /** Today's counts for the signed-in worker's own eyes; null at a site that records stations (its scans name no person). */
  readonly counts: { readonly started: number; readonly done: number; readonly problems: number } | null
}

/**
 * GET /floor/me/day — the three tiles of Me's "My day" (P/floor.js floorMe `day`; the lead's settle of 2026-11-28: counts only, no
 * money, no PIN — the money of My day stays behind the PIN on its own page):
 *
 *   started    the baskets I worked on today, each once for each step: started again after a pause, or when it came back, it is the same
 *              one. So "Started 5 · Done 3" says that two are in my hands, and never that something was lost
 *   done       those of them that I finished and did not undo: my REPORT, or my second Done of a basket that came back (a move on: ../baskets/
 *              second-done.ts writes no second report)
 *   problems   the problems I told today (my help calls of the floor's problem types: MATERIAL, DAMAGED, UNCLEAR, MACHINE, PAPER)
 *
 * floor.work, the signed-in worker only, never anyone else's numbers; nothing is stored and nobody else reads them ("Only you see
 * this."). Only where the site names workers (scanSubject WORKER): a site that records stations answers `counts: null` — its scans
 * carry no person, so a zero there would not be true. Read in the tenant's system view after the session is checked (as the profile).
 */
export async function myDay(caller: CommandCaller): Promise<MyDayAnswer> {
  const context = floorOf(caller)
  const now = serverClock.now()
  return systemView(caller).withClient(async (db) => {
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
    if (!site) throw new NotFoundError('Site not found.', 'Stabilimento non trovato.')
    if ((await scanSubjectFor(db, context.siteId)) !== 'WORKER') return { counts: null }
    const since = businessDayStart(businessDate(now, site.timezone), site.timezone)
    const mine = { siteId: context.siteId, workerId: context.actorId }
    const scans = await db.operationScan.findMany({ where: { ...mine, kind: { in: ['START', 'REPORT'] }, serverTime: { gte: since } }, select: { kind: true, bundleId: true, workOrderOperationId: true, correctedBy: { where: { kind: 'UNDO' }, select: { id: true } } } })
    const moves = await db.basketMove.findMany({ where: { workerId: context.actorId, serverTime: { gte: since }, kind: { in: ['FORWARD', 'UNDO'] } }, select: { id: true, kind: true, undoesId: true, bundleId: true, fromOperationId: true, serverTime: true } })
    // A part that is split off takes the moves of its basket with it (../baskets/parted.ts): made before the part was there, they are no second act.
    const madeAt = new Map((await db.bundle.findMany({ where: { id: { in: [...new Set(moves.map((move) => move.bundleId))] } }, select: { id: true, createdAt: true } })).map((bundle) => [bundle.id, bundle.createdAt]))
    const taken = (move: (typeof moves)[number]): boolean => move.serverTime < (madeAt.get(move.bundleId) ?? move.serverTime)
    const work = (bundleId: string, operationId: string | null) => `${bundleId}|${operationId}`
    const begun = new Set(scans.filter((scan) => scan.kind === 'START').map((scan) => work(scan.bundleId, scan.workOrderOperationId)))
    const undone = new Set(moves.flatMap((move) => move.undoesId ?? []))
    const done = new Set([
      ...scans.filter((scan) => scan.kind === 'REPORT' && scan.correctedBy.length === 0).map((scan) => work(scan.bundleId, scan.workOrderOperationId)),
      // Moved on by their own hand after their own Start of today; a move of a basket they never worked on is no work of theirs.
      ...moves.filter((move) => move.kind === 'FORWARD' && !undone.has(move.id) && !taken(move)).map((move) => work(move.bundleId, move.fromOperationId)).filter((key) => begun.has(key)),
    ])
    const problems = await db.helpCall.count({ where: { ...mine, sentAt: { gte: since }, type: { code: { in: [...FLOOR_PROBLEM_CODES] } } } })
    return { counts: { started: new Set([...begun, ...done]).size, done: done.size, problems } }
  })
}
