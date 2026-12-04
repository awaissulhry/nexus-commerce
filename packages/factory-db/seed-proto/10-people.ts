import { createHash } from 'node:crypto'
import { hashPin, pinKeyring } from '@nexus/factory-domain/auth/floor/pin'
import { SEED_PIN_PEPPER } from '../seed/floor-auth'
import { EmployeeContract, EmployeeKind, NoticeAckChannel, PartnerKind, PrivacyNoticeKind, RoleAudience, UserAudience, UserStatus, WorkerStatus } from '../src/generated/prisma/enums'
import type { FactoryClient } from '../src/client'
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
 * The office and portal people are names on the data only: no password, no two-factor, no session — they cannot sign in (BUILD-BRIEF
 * rule 7; the Owner's own people untouched, 1A). ROUND 3 (the lead, 2026-12-03; S5 found on the look copy that nobody could sign in on
 * the floor as P's people): each floor person gets a floor role and a made-up PIN (letSignInOnTheFloor below), so the Owner can walk
 * P's floor; still no badge and no session. Ids `ctx.key('person:<first>')`, `worker:<first>`, `worker-role:<first>`, `team:tilde` /
 * `team:lena` (§ 3); a row is written only when its id is missing (a second run adds and changes nothing; rule 2).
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

// ---- ROUND 3: the floor sign-in of the pack's floor people ---------------------------------------------------------------------

/** The floor roles the pack gives (the app's floor templates): P's team leader, P's "Quality checker", P's "Worker". */
export const FLOOR_ROLES = ['team_leader', 'floor_inspector', 'operator'] as const
export type FloorRole = (typeof FLOOR_ROLES)[number]

/**
 * Each floor person's floor role, as P names them (core.js:84-92 Tilde "Team leader", Omar "Worker"; teams.js:18 Lena leads Team Lena;
 * core.js:68 roleOf: Quinn "Quality checker", everyone else "Worker"), and a MADE-UP PIN for local test stacks only (the LOCAL pepper:
 * staging and production refuse it). The PINs are written in build/owner-test/ACCOUNTS.md and build/look-owr/ACCOUNTS.md ("data pack
 * floor people"), never in a chat message.
 */
export const FLOOR_SIGN_IN: Readonly<Record<string, { readonly role: FloorRole; readonly pin: string }>> = {
  tilde: { role: 'team_leader', pin: '623714' },
  omar: { role: 'operator', pin: '652894' },
  lena: { role: 'team_leader', pin: '645578' },
  pavel: { role: 'operator', pin: '887256' },
  carla: { role: 'operator', pin: '168560' },
  petra: { role: 'operator', pin: '788455' },
  stan: { role: 'operator', pin: '592730' },
  quinn: { role: 'floor_inspector', pin: '689908' },
  pia: { role: 'operator', pin: '200128' },
}

/** The base seed's cheap scrypt (seed/floor-auth.ts seedWorkerPinHash): the first sign-in re-hashes the PIN with the full settings. */
const PIN_COST = { logN: 12, r: 8, p: 1 } as const

/** The tenant's floor roles by key (system FLOOR roles: the base seed and the app's template sync write them); one missing = stop. */
export async function floorRoleIds(client: FactoryClient, file: string): Promise<ReadonlyMap<FloorRole, string>> {
  const rows = await client.role.findMany({ where: { key: { in: [...FLOOR_ROLES] }, audience: RoleAudience.FLOOR }, select: { id: true, key: true } })
  const ids = new Map(rows.map((row) => [row.key as FloorRole, row.id]))
  for (const key of FLOOR_ROLES) if (!ids.has(key)) throw new Error(`${file}: no floor role "${key}" in this database`)
  return ids
}

/**
 * ROUND 3: a pack worker signs in on the floor, written the way the base seed writes Seed Worker A1-1 (seed/floor-auth.ts): its PIN
 * hashed with the LOCAL pepper, only on a worker WITHOUT one (`updateMany where pinHash null`: a PIN set since, by the worker or a
 * Reset PIN, stays; rule 2), and ONE floor role at plant A1 (a WorkerRole, written once) — only when the worker has no open floor role
 * yet (a role given in the app stays as it is, as 65-structure's pools keep an Owner's own row: the look copy's look18 gave Omar,
 * Petra, Stan and Tilde a PIN and a role by hand on 12-03). Sign-in by name on an enrolled tablet; no badge, no session.
 */
export async function letSignInOnTheFloor(ctx: ProtoContext, client: FactoryClient, input: { readonly first: string; readonly role: FloorRole; readonly pin: string; readonly roles: ReadonlyMap<FloorRole, string>; readonly at: Date; readonly by: string }): Promise<void> {
  const workerId = ctx.key(`worker:${input.first}`)
  const pinHash = await hashPin(input.pin, pinKeyring(SEED_PIN_PEPPER), PIN_COST)
  await client.worker.updateMany({ where: { id: workerId, pinHash: null }, data: { pinHash, pinChangedAt: input.at } })
  const given = await client.workerRole.findFirst({ where: { workerId, endedAt: null }, select: { id: true } })
  if (given && given.id !== ctx.key(`worker-role:${input.first}`)) return
  await ctx.put(client, 'WorkerRole', `worker-role:${input.first}`, (id) =>
    client.workerRole.create({ data: { id, siteId: ctx.siteA1, workerId, roleId: input.roles.get(input.role)!, grantedById: input.by, createdAt: input.at }, select: { id: true } }),
  )
}

export async function run(ctx: ProtoContext): Promise<void> {
  const ownerId = ctx.base('actor') // the base seed's office person: the office scope's actor (never one of the Owner's ot.* people)
  const joined = ctx.ago({ days: 120 })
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
      const txc = tx as unknown as FactoryClient // ctx.put / ctx.putFile take the scoped client: the transaction's has the same tables
      // --- office people: the user, one role over company A ----------------------------------------------------------------
      for (const person of OFFICE) {
        const userId = await ctx.put(txc, 'User', `person:${person.first}`, (id) =>
          tx.user.create({ data: { id, email: `${person.first}.proto@seed-factory.example`, displayName: person.displayName, status: UserStatus.ACTIVE, requireMfa: false, locale: 'en', createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        await ctx.put(txc, 'RoleAssignment', `assignment:${person.first}`, (id) =>
          tx.roleAssignment.create({ data: { id, userId: userId.id, roleId: facts.roles.get(person.role)!, allCompanies: false, companyIds: [ctx.companyA], siteIds: [], partyIds: [], validFrom: joined, grantedById: ownerId, createdAt: joined }, select: { id: true } }),
        )
      }

      // --- Seed Racing's portal people: the user, one partner role over Seed Racing only, the portal terms acknowledged ------
      for (const person of PORTAL) {
        const userId = await ctx.put(txc, 'User', `person:${person.first}`, (id) =>
          tx.user.create({ data: { id, email: `${person.first}.proto@seed-racing.example`, displayName: person.displayName, status: UserStatus.ACTIVE, audience: UserAudience.PARTNER, partyId: facts.p1, partnerKind: PartnerKind.CUSTOMER, locale: 'en', createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        await ctx.put(txc, 'RoleAssignment', `assignment:${person.first}`, (id) =>
          tx.roleAssignment.create({ data: { id, userId: userId.id, roleId: facts.roles.get(person.role)!, allCompanies: true, companyIds: [], siteIds: [], partyIds: [facts.p1], validFrom: joined, grantedById: ownerId, createdAt: joined }, select: { id: true } }),
        )
        await ctx.put(txc, 'PartnerNoticeAck', `ack:terms:${person.first}`, (id) =>
          tx.partnerNoticeAck.create({ data: { id, companyId: ctx.companyA, noticeId: facts.terms.id, userId: userId.id, partyId: facts.p1, noticeVersion: facts.terms.version, locale: facts.terms.locale, noticeSha256: facts.terms.sha256, serverTime: joined, createdById: userId.id }, select: { id: true } }),
        )
      }

      // --- the floor: an Employee and its Worker each, then the WORKER_FLOOR notice acknowledged on paper (rule 5: first) ----
      for (const person of FLOOR) {
        const code = `PROTO-A1-${person.first.toUpperCase()}`
        const displayName = `${cap(person.first)} ${person.last}`
        const employee = await ctx.put(txc, 'Employee', `employee:${person.first}`, (id) =>
          tx.employee.create({
            data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, employeeCode: code, firstName: cap(person.first), lastName: person.last, displayName, kind: EmployeeKind.EMPLOYEE, locale: 'en', startDate: DAY(person.since), department: person.department, jobRole: person.job, contract: EmployeeContract.FULL_TIME, weeklyMinutes: 2400, createdAt: joined, createdById: ownerId },
            select: { id: true },
          }),
        )
        const worker = await ctx.put(txc, 'Worker', `worker:${person.first}`, (id) =>
          tx.worker.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, displayName, locale: 'en', employeeCode: code, employeeId: employee.id, status: WorkerStatus.ACTIVE, createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        await ctx.put(txc, 'WorkerNoticeAck', `ack:floor:${person.first}:${facts.floor.version}`, (id) =>
          tx.workerNoticeAck.create({ data: { id, siteId: ctx.siteA1, workerId: worker.id, noticeId: facts.floor.id, noticeVersion: facts.floor.version, locale: facts.floor.locale, noticeSha256: facts.floor.sha256, channel: NoticeAckChannel.PAPER, serverTime: joined, createdById: ownerId }, select: { id: true } }),
        )
      }

      // --- ROUND 3: each floor person's floor role and made-up PIN (letSignInOnTheFloor) ------------------------------------------
      const floorRoles = await floorRoleIds(txc, '10-people')
      for (const person of FLOOR) {
        const signIn = FLOOR_SIGN_IN[person.first]!
        await letSignInOnTheFloor(ctx, txc, { first: person.first, role: signIn.role, pin: signIn.pin, roles: floorRoles, at: joined, by: ownerId })
      }

      // --- the two lines and their teams at A1, the lead first (one open team per person, one open lead per team: the guard's) --
      for (const team of TEAMS) {
        const line = await ctx.put(txc, 'Line', `line:${team.key}`, (id) =>
          tx.line.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, code: team.line.code, name: team.line.name, areaId: facts.sewing, createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        const made = await ctx.put(txc, 'Team', `team:${team.key}`, (id) =>
          tx.team.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, lineId: line.id, code: team.code, name: team.name, createdAt: joined, createdById: ownerId }, select: { id: true } }),
        )
        for (const first of [team.lead, ...team.people]) {
          await ctx.put(txc, 'TeamMember', `team:${team.key}:member:${first}`, (id) =>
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
        ctx.put(client, 'StaffNoticeAck', `ack:staff:${person.first}`, (id) =>
          client.staffNoticeAck.create({ data: { id, companyId: ctx.companyA, noticeId: facts.staff.id, userId, noticeVersion: facts.staff.version, locale: facts.staff.locale, noticeSha256: facts.staff.sha256, serverTime: joined, createdById: userId }, select: { id: true } }),
        ),
      userId,
    )
  }
}
