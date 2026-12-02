import { createHash } from 'node:crypto'
import { EmployeeContract, EmployeeKind, NoticeAckChannel, PartnerKind, PrivacyNoticeKind, UserAudience, UserStatus, WorkerStatus } from '../src/generated/prisma/enums'
import type { ProtoContext } from './_proto'

/**
 * 10-people (the data pack's step 3; design/data-like-prototype-2026-12-02 BUILD-BRIEF, handed to S1 by the lead) — the prototype's
 * people the Owner's test data lacks (prototype js/core.js:78-99 PEOPLE / CREW / STAFF, teams.js:18-26), made up and harmless:
 *
 *   office     Dina Designer, Dev Designer (Factory designer), Sara Sales (Sales) — company A
 *   portal     Dario Designer (customer-designer), Fiona Finance (customer-finance), Rico Race-manager (customer-viewer: no "team
 *              manager" role exists) — Seed Racing (SEED-C1, found by its code), within its own portal settings on :3300
 *   floor      Tilde Team-leader, Omar Operator, Lena Leader, Pavel Pattern, Carla Cutter, Petra Printer, Stan Stitcher, Quinn Quality,
 *              Pia Packer — an Employee and a Worker each (Worker.employeeId), at plant A1
 *   lines      line:tilde "Line 2" (L2) and line:lena "Line 3" (L3) at A1, in the Owner's Sewing hall (SEW-HALL, read by its code)
 *   teams      Team Tilde (lead Tilde; Omar, Petra, Stan) on Line 2 and Team Lena (lead Lena; Carla) on Line 3
 *   notices    each new office person's OFFICE_STAFF acknowledgement, each portal person's PORTAL_TERMS, each worker's WORKER_FLOOR
 *              IN FORCE (read at run time: the published notice of company A, its label and text) on PAPER (the office recorded it)
 *   branding   company A's portal name "Seed Factory A" (the Owner's 2A; BUILD-BRIEF rule 9: one of the two Owner rows it may change)
 *
 * Names on the data only: no password, no two-factor, no session, no PIN, no badge — nobody here can sign in (BUILD-BRIEF rule 7; the
 * Owner's own people untouched, 1A). Ids `ctx.key('person:<first>')`, `worker:<first>`, `team:tilde` / `team:lena` (§ 3); a row is
 * written only when its id is missing (a second run adds and changes nothing; rule 2).
 */

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const DAY = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)

const OFFICE = [
  { first: 'dina', displayName: 'Dina Designer', role: 'designer' },
  { first: 'dev', displayName: 'Dev Designer', role: 'designer' },
  { first: 'sara', displayName: 'Sara Sales', role: 'sales' },
] as const
const PORTAL = [
  { first: 'dario', displayName: 'Dario Designer', role: 'customer-designer' },
  { first: 'fiona', displayName: 'Fiona Finance', role: 'customer-finance' },
  { first: 'rico', displayName: 'Rico Race-manager', role: 'customer-viewer' },
] as const
/** The floor (core.js:84-92 with CREW's departments, teams.js:18 Lena): first name · last name · department · job. */
const FLOOR = [
  { first: 'tilde', last: 'Team-leader', department: 'Stitching', job: 'Team leader', since: '2019-03-04' },
  { first: 'omar', last: 'Operator', department: 'Stitching', job: 'Machinist', since: '2023-05-02' },
  { first: 'lena', last: 'Leader', department: 'Cutting', job: 'Team leader', since: '2020-09-14' },
  { first: 'pavel', last: 'Pattern', department: 'Pattern', job: 'Pattern maker', since: '2018-01-15' },
  { first: 'carla', last: 'Cutter', department: 'Cutting', job: 'Cutter', since: '2021-06-07' },
  { first: 'petra', last: 'Printer', department: 'Patch & print', job: 'Printer', since: '2022-02-21' },
  { first: 'stan', last: 'Stitcher', department: 'Stitching', job: 'Machinist', since: '2020-11-09' },
  { first: 'quinn', last: 'Quality', department: 'Quality check', job: 'Inspector', since: '2021-10-04' },
  { first: 'pia', last: 'Packer', department: 'Packing', job: 'Packer', since: '2024-04-08' },
] as const
/** The two teams, each on a PACK line at A1 (the lead, 2026-12-02: never the Owner's L1): line:tilde "Line 2" (L2), line:lena "Line 3" (L3),
 * both in the Owner's Sewing hall (area SEW-HALL, read by its code); S4's stations sit on line:tilde, S5's floor reads a team's line. */
const TEAMS = [
  { key: 'tilde', code: 'TEAM-TILDE', name: 'Team Tilde', lead: 'tilde', people: ['omar', 'petra', 'stan'], line: { code: 'L2', name: 'Line 2' } },
  { key: 'lena', code: 'TEAM-LENA', name: 'Team Lena', lead: 'lena', people: ['carla'], line: { code: 'L3', name: 'Line 3' } },
] as const

const cap = (word: string): string => `${word[0]!.toUpperCase()}${word.slice(1)}`

export async function run(ctx: ProtoContext): Promise<void> {
  const ownerId = ctx.base('actor') // the base seed's office person: the office scope's actor (never one of the Owner's ot.* people)
  const joined = ctx.ago({ days: 120 })
  /** ONE row of the pack, written once: found by its id, else created (the acknowledgement tables are append-only: no upsert). */
  const once = <T>(table: string, key: string, find: (id: string) => Promise<T | null>, create: (id: string) => Promise<T>): Promise<T> =>
    ctx.put(table, key, async (id) => (await find(id)) ?? (await create(id)))

  const facts = await ctx.inTenant(async (client) => {
    const p1 = await client.party.findFirst({ where: { code: 'SEED-C1' }, select: { id: true } })
    if (!p1) throw new Error('10-people: Seed Racing (SEED-C1) is not in this database')
    const notice = async (kind: PrivacyNoticeKind) => {
      const found = await client.privacyNotice.findFirst({ where: { companyId: ctx.companyA, kind, status: 'PUBLISHED' }, select: { id: true, label: true, texts: { select: { locale: true, body: true } } } })
      const text = found?.texts.find((one) => one.locale === 'en' && one.body) ?? found?.texts.find((one) => one.body)
      if (!found || !text?.body) throw new Error(`10-people: no ${kind} notice in force for company A`)
      return { id: found.id, version: found.label, locale: text.locale, sha256: sha256(text.body) }
    }
    const roles = new Map<string, string>()
    for (const key of new Set([...OFFICE, ...PORTAL].map((person) => person.role as string))) {
      const role = await client.role.findFirst({ where: { key }, select: { id: true } })
      if (!role) throw new Error(`10-people: no role "${key}"`)
      roles.set(key, role.id)
    }
    const sewing = await client.orgArea.findFirst({ where: { siteId: ctx.siteA1, code: 'SEW-HALL' }, select: { id: true } })
    if (!sewing) throw new Error("10-people: the Owner's Sewing hall (area SEW-HALL at A1) is not in this database")
    return { p1: p1.id, roles, sewing: sewing.id, staff: await notice(PrivacyNoticeKind.OFFICE_STAFF), terms: await notice(PrivacyNoticeKind.PORTAL_TERMS), floor: await notice(PrivacyNoticeKind.WORKER_FLOOR) }
  })

  await ctx.inTenant((client) =>
    client.$transaction(async (tx) => {
      // --- office people: the user, one role over company A ----------------------------------------------------------------
      for (const person of OFFICE) {
        const userId = await once('User', `person:${person.first}`, (id) => tx.user.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.user.create({ data: { id, email: `${person.first}.proto@seed-factory.example`, displayName: person.displayName, status: UserStatus.ACTIVE, requireMfa: false, locale: 'en', createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        await once('RoleAssignment', `assignment:${person.first}`, (id) => tx.roleAssignment.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.roleAssignment.create({ data: { id, userId: userId.id, roleId: facts.roles.get(person.role)!, allCompanies: false, companyIds: [ctx.companyA], siteIds: [], partyIds: [], validFrom: joined, grantedById: ownerId, createdAt: joined }, select: { id: true } }),
        )
      }

      // --- Seed Racing's portal people: the user, one partner role over Seed Racing only, the portal terms acknowledged ------
      for (const person of PORTAL) {
        const userId = await once('User', `person:${person.first}`, (id) => tx.user.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.user.create({ data: { id, email: `${person.first}.proto@seed-racing.example`, displayName: person.displayName, status: UserStatus.ACTIVE, audience: UserAudience.PARTNER, partyId: facts.p1, partnerKind: PartnerKind.CUSTOMER, locale: 'en', createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        await once('RoleAssignment', `assignment:${person.first}`, (id) => tx.roleAssignment.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.roleAssignment.create({ data: { id, userId: userId.id, roleId: facts.roles.get(person.role)!, allCompanies: true, companyIds: [], siteIds: [], partyIds: [facts.p1], validFrom: joined, grantedById: ownerId, createdAt: joined }, select: { id: true } }),
        )
        await once('PartnerNoticeAck', `ack:terms:${person.first}`, (id) => tx.partnerNoticeAck.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.partnerNoticeAck.create({ data: { id, companyId: ctx.companyA, noticeId: facts.terms.id, userId: userId.id, partyId: facts.p1, noticeVersion: facts.terms.version, locale: facts.terms.locale, noticeSha256: facts.terms.sha256, serverTime: joined, createdById: userId.id }, select: { id: true } }),
        )
      }

      // --- the floor: an Employee and its Worker each, then the WORKER_FLOOR notice acknowledged on paper (rule 5: first) ----
      for (const person of FLOOR) {
        const code = `PROTO-A1-${person.first.toUpperCase()}`
        const displayName = `${cap(person.first)} ${person.last}`
        const employee = await once('Employee', `employee:${person.first}`, (id) => tx.employee.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.employee.create({
            data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, employeeCode: code, firstName: cap(person.first), lastName: person.last, displayName, kind: EmployeeKind.EMPLOYEE, locale: 'en', startDate: DAY(person.since), department: person.department, jobRole: person.job, contract: EmployeeContract.FULL_TIME, weeklyMinutes: 2400, createdAt: joined, createdById: ownerId },
            select: { id: true },
          }),
        )
        const worker = await once('Worker', `worker:${person.first}`, (id) => tx.worker.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.worker.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, displayName, locale: 'en', employeeCode: code, employeeId: employee.id, status: WorkerStatus.ACTIVE, createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        await once('WorkerNoticeAck', `ack:floor:${person.first}:${facts.floor.version}`, (id) => tx.workerNoticeAck.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.workerNoticeAck.create({ data: { id, siteId: ctx.siteA1, workerId: worker.id, noticeId: facts.floor.id, noticeVersion: facts.floor.version, locale: facts.floor.locale, noticeSha256: facts.floor.sha256, channel: NoticeAckChannel.PAPER, serverTime: joined, createdById: ownerId }, select: { id: true } }),
        )
      }

      // --- the two lines and their teams at A1, the lead first (one open team per person, one open lead per team: the guard's) --
      for (const team of TEAMS) {
        const line = await once('Line', `line:${team.key}`, (id) => tx.line.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.line.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, code: team.line.code, name: team.line.name, areaId: facts.sewing, createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        const made = await once('Team', `team:${team.key}`, (id) => tx.team.findUnique({ where: { id }, select: { id: true } }), (id) =>
          tx.team.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, lineId: line.id, code: team.code, name: team.name, createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        for (const first of [team.lead, ...team.people]) {
          await once('TeamMember', `team:${team.key}:member:${first}`, (id) => tx.teamMember.findUnique({ where: { id }, select: { id: true } }), (id) =>
            tx.teamMember.create({ data: { id, siteId: ctx.siteA1, teamId: made.id, employeeId: ctx.key(`employee:${first}`), isLead: first === team.lead, since: DAY('2025-01-07'), until: null, createdAt: joined, createdById: ownerId }, select: { id: true } }),
          )
        }
      }

      // --- company A's portal name, the Owner's 2A (rule 9): "Seed Factory A" — a second run changes nothing ---------------
      await tx.companyBranding.updateMany({ where: { companyId: ctx.companyA, NOT: { portalLabel: 'Seed Factory A' } }, data: { portalLabel: 'Seed Factory A' } })
    }),
  )

  // --- each new office person acknowledges the staff notice, in their own office scope (as seed/privacy.ts writes it) ------
  for (const person of OFFICE) {
    const userId = ctx.key(`person:${person.first}`)
    await ctx.inTenant(
      (client) =>
        once('StaffNoticeAck', `ack:staff:${person.first}`, (id) => client.staffNoticeAck.findUnique({ where: { id }, select: { id: true } }), (id) =>
          client.staffNoticeAck.create({ data: { id, companyId: ctx.companyA, noticeId: facts.staff.id, userId, noticeVersion: facts.staff.version, locale: facts.staff.locale, noticeSha256: facts.staff.sha256, serverTime: joined, createdById: userId }, select: { id: true } }),
        ),
      userId,
    )
  }
}
