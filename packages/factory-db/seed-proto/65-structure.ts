import { createHash } from 'node:crypto'
import { EmployeeContract, EmployeeKind, NoticeAckChannel, PrivacyNoticeKind, TeamPictureKind, WorkerStatus } from '../src/generated/prisma/enums'
import type { FactoryClient } from '../src/client'
import type { ProtoContext } from './_proto'
import { floorRoleIds, letSignInOnTheFloor, type FloorRole } from './10-people'

/**
 * 65-structure (the data pack's ROUND 2, lane S1; design/data-like-prototype-2026-12-02 GAPS-1 rows 3 and 8) — the prototype's factory
 * structure and each customer's office people, made up and harmless. It runs after 30-orders: it gives S2's structure "Molded parts"
 * (structure:PL3, made with no team) its team.
 *
 *   pools      each customer's office people (P core.js:277 S.pool): Seed Racing = Sam, Dina, Sara · Apex = Sam, Dev · Volta = Sara,
 *              Dina · Northline = Sam — PartyOfficePerson, so Bianca's portal names Sam and Dina instead of "The factory"
 *              (threads/chat/faces.ts). A person the customer already has (an open row the Owner made) is left as it is.
 *   people     the office's records for the structure (it lists Employees only, people/units/read.ts): Dina, Dev, Sara (each linked
 *              to the pack's own login of 10-people); Gina General-manager, Sven and Sofia Supervisor (records only, no login); the
 *              floor's Tariq Team-leader, Wade, Willa and Wes Worker, Chen Checker — an Employee and a Worker each, the WORKER_FLOOR
 *              notice in force acknowledged on paper first (rule 5)
 *   units      P org.js:36-44 "with a general manager": Seed Factory A (Company) → General management (Gina) → Floor A (Sven), Floor B
 *              (Sofia), Quality (Quinn; Chen), Design studio (Dina; Dev), Sales (Sara), Pattern and packing (Pavel, Pia); the top two
 *              on the app's own ready-made codes (RM-TOP, RM-GM: its ready-made then treats them as its own). Units take no orders.
 *   teams      Team Tariq (Tariq; Wade, Willa) under Floor B; Team Tilde moved under Floor A, Team Lena under Floor B, Wes into Team
 *              Lena (P teams.js:18, org.js:36); the pictures of P (needle → the app's shirt on pink, scissors on orange, layers on
 *              cyan: the app's 12 icons and 10 tones, factory-domain people/teams/picture.ts, in P's order)
 *   PL3        "Molded parts" → Team Tariq (P rules.js:24)
 *
 *   ROUND 3  the floor people sign in on the floor (10-people's letSignInOnTheFloor): Tariq a team leader (P org.js: he leads Team
 *            Tariq), Chen a floor inspector (P "Quality checker"), Wade, Willa and Wes operators; each a made-up PIN (FLOOR_SIGN_IN below)
 *
 * The lead's B (2026-12-03): Olivia (P's Otto) and Sam (ot.owner, ot.sales) get NO record here, so the company and Sales have no
 * leader yet and those two are not in the structure. Rule 2: a row is written only when its id is missing; the three moves (Team
 * Tilde, Team Lena, PL3) are updateMany on the old state, so a second run changes nothing.
 */

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const DAY = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)
const cap = (word: string): string => `${word[0]!.toUpperCase()}${word.slice(1)}`
const ID = { id: true } as const
const SINCE = DAY('2025-01-07')

/** P core.js:277 S.pool — C1 Seed Racing, C2 Apex, C3 Volta, C4 Northline (P's customers; S4's party keys). */
const POOLS = [
  { party: 'c1', people: ['sam', 'dina', 'sara'] },
  { party: 'apex', people: ['sam', 'dev'] },
  { party: 'volta', people: ['sara', 'dina'] },
  { party: 'northline', people: ['sam'] },
] as const

type Record_ = { readonly first: string; readonly last: string; readonly department: string; readonly job: string; readonly since: string }
/** Office records linked to the pack's own logins (10-people's person:<first>). */
const LINKED: readonly Record_[] = [
  { first: 'dina', last: 'Designer', department: 'Design', job: 'Designer', since: '2022-03-01' },
  { first: 'dev', last: 'Designer', department: 'Design', job: 'Designer', since: '2024-09-02' },
  { first: 'sara', last: 'Sales', department: 'Sales', job: 'Sales', since: '2023-01-16' },
]
/** P org.js:21-25 ORG_STAFF above the floor: records only (no login, no floor sign-in). */
const STAFF: readonly Record_[] = [
  { first: 'gina', last: 'General-manager', department: 'Management', job: 'General manager', since: '2017-05-02' },
  { first: 'sven', last: 'Supervisor', department: 'Floor A', job: 'Supervisor', since: '2019-02-11' },
  { first: 'sofia', last: 'Supervisor', department: 'Floor B', job: 'Supervisor', since: '2020-04-20' },
]
/** P org.js:21-25 ORG_STAFF on the floor: an Employee and a Worker each, the floor notice first. */
const FLOOR: readonly Record_[] = [
  { first: 'tariq', last: 'Team-leader', department: 'Molding', job: 'Team leader', since: '2019-08-05' },
  { first: 'wade', last: 'Worker', department: 'Molding', job: 'Worker', since: '2023-03-13' },
  { first: 'willa', last: 'Worker', department: 'Molding', job: 'Worker', since: '2024-01-08' },
  { first: 'wes', last: 'Worker', department: 'Cutting', job: 'Worker', since: '2023-10-02' },
  { first: 'chen', last: 'Checker', department: 'Quality check', job: 'Quality checker', since: '2022-06-06' },
]
/** ROUND 3: the floor role of each (P org.js:21-25) and a MADE-UP PIN, local stacks only (as 10-people's FLOOR_SIGN_IN; in the ACCOUNTS.md files). */
export const FLOOR_SIGN_IN: Readonly<Record<string, { readonly role: FloorRole; readonly pin: string }>> = {
  tariq: { role: 'team_leader', pin: '477828' },
  wade: { role: 'operator', pin: '101136' },
  willa: { role: 'operator', pin: '728977' },
  wes: { role: 'operator', pin: '813415' },
  chen: { role: 'floor_inspector', pin: '017418' },
}

type Unit = {
  readonly key: string
  readonly code: string
  readonly name: string
  readonly kind: string | null
  readonly parent: string | null
  readonly icon: string | null
  readonly tone: string
  readonly about: string | null
  readonly takesOrders: boolean
  readonly lead: string | null
  readonly people: readonly string[]
}
/** P org.js:36-44 (orgArrange 'full'), parents first; the pictures P's PIC_E / PIC_BG by index → the app's PICTURE_ICONS / TONES. */
const UNITS: readonly Unit[] = [
  { key: 'unit:company', code: 'RM-TOP', name: 'Seed Factory A', kind: 'Company', parent: null, icon: 'factory', tone: 'emerald', about: 'The whole factory.', takesOrders: false, lead: null, people: [] },
  { key: 'unit:management', code: 'RM-GM', name: 'General management', kind: 'Management', parent: 'unit:company', icon: 'briefcase', tone: 'slate', about: null, takesOrders: false, lead: 'gina', people: [] },
  { key: 'unit:floor-a', code: 'FLOOR-A', name: 'Floor A', kind: 'Group', parent: 'unit:management', icon: null, tone: 'blue', about: null, takesOrders: false, lead: 'sven', people: [] },
  { key: 'unit:floor-b', code: 'FLOOR-B', name: 'Floor B', kind: 'Group', parent: 'unit:management', icon: null, tone: 'pink', about: null, takesOrders: false, lead: 'sofia', people: [] },
  { key: 'unit:quality', code: 'QUALITY', name: 'Quality', kind: 'Service', parent: 'unit:management', icon: 'shield', tone: 'purple', about: 'Checks the pieces of every team.', takesOrders: false, lead: 'quinn', people: ['chen'] },
  { key: 'unit:design', code: 'DESIGN-STUDIO', name: 'Design studio', kind: 'Service', parent: 'unit:management', icon: 'image', tone: 'indigo', about: 'Designs and graphics for every customer.', takesOrders: false, lead: 'dina', people: ['dev'] },
  { key: 'unit:sales', code: 'SALES', name: 'Sales', kind: 'Department', parent: 'unit:management', icon: 'users', tone: 'cyan', about: null, takesOrders: false, lead: null, people: ['sara'] },
  { key: 'unit:pattern-packing', code: 'PATTERN-PACKING', name: 'Pattern and packing', kind: 'Service', parent: 'unit:management', icon: 'package', tone: 'yellow', about: 'Shared by every team.', takesOrders: false, lead: null, people: ['pavel', 'pia'] },
  { key: 'team:tariq', code: 'TEAM-TARIQ', name: 'Team Tariq', kind: null, parent: 'unit:floor-b', icon: 'layers', tone: 'cyan', about: null, takesOrders: true, lead: 'tariq', people: ['wade', 'willa'] },
]
/** 10-people's two teams: where they go and their pictures (P teams.js orgSeed: needle on 2, scissors on 1). */
const MOVES = [
  { key: 'team:tilde', parent: 'unit:floor-a', icon: 'shirt', tone: 'pink' },
  { key: 'team:lena', parent: 'unit:floor-b', icon: 'scissors', tone: 'orange' },
] as const

const must = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`65-structure: ${what} is not in this database`)
  return value
}

export async function run(ctx: ProtoContext): Promise<void> {
  const ownerId = ctx.base('actor') // the base seed's office person: the office scope's actor (never one of the Owner's ot.* people)
  const joined = ctx.ago({ days: 120 })
  const given = ctx.ago({ days: 60 })

  await ctx.inTenant(async (client: FactoryClient) => {
    // --- facts: the customers, the two Owner people of the pools (read only), the floor notice in force, the pack's rows ------
    const parties = {
      c1: must(await client.party.findFirst({ where: { code: 'SEED-C1' }, select: ID }), 'Seed Racing (SEED-C1)').id,
      apex: must(await client.party.findUnique({ where: { id: ctx.key('party:apex') }, select: ID }), 'party:apex (20-products)').id,
      volta: must(await client.party.findUnique({ where: { id: ctx.key('party:volta') }, select: ID }), 'party:volta (20-products)').id,
      northline: must(await client.party.findUnique({ where: { id: ctx.key('party:northline') }, select: ID }), 'party:northline (20-products)').id,
    }
    const ownerUser = async (prefix: string) => must(await client.user.findFirst({ where: { email: { startsWith: prefix } }, select: ID }), `the Owner's ${prefix}… login`).id
    const olivia = await ownerUser('ot.owner@')
    const users: Record<string, string> = { sam: await ownerUser('ot.sales@') }
    for (const first of ['dina', 'dev', 'sara']) users[first] = must(await client.user.findUnique({ where: { id: ctx.key(`person:${first}`) }, select: ID }), `person:${first} (10-people)`).id
    const found = await client.privacyNotice.findFirst({ where: { companyId: ctx.companyA, kind: PrivacyNoticeKind.WORKER_FLOOR, status: 'PUBLISHED' }, select: { id: true, label: true, texts: { select: { locale: true, body: true } } } })
    const text = found?.texts.find((one) => one.locale === 'en' && one.body) ?? found?.texts.find((one) => one.body)
    if (!found || !text?.body) throw new Error('65-structure: no WORKER_FLOOR notice in force for company A')
    const floor = { id: found.id, version: found.label, locale: text.locale, sha256: sha256(text.body) }

    // --- each customer's office people (the owner gave them; one open row per customer and person: an Owner's own row stays) ---
    for (const pool of POOLS)
      for (const first of pool.people) {
        const partyId = parties[pool.party]
        const userId = users[first]!
        const key = `pool:${pool.party}:${first}`
        const open = await client.partyOfficePerson.findFirst({ where: { partyId, userId, endedAt: null }, select: ID })
        if (open && open.id !== ctx.key(key)) continue
        await ctx.put(client, 'PartyOfficePerson', key, (id) =>
          client.partyOfficePerson.create({ data: { id, companyId: ctx.companyA, partyId, userId, createdAt: given, updatedAt: given, createdById: olivia }, select: ID }),
        )
      }

    // --- the records: an Employee each (Dina, Dev, Sara on their pack login); the floor's also a Worker and the notice first ---
    const employee = (person: Record_, userId: string | null) =>
      ctx.put(client, 'Employee', `employee:${person.first}`, (id) =>
        client.employee.create({
          data: {
            id, companyId: ctx.companyA, siteId: ctx.siteA1, employeeCode: `PROTO-A1-${person.first.toUpperCase()}`, firstName: cap(person.first), lastName: person.last, displayName: `${cap(person.first)} ${person.last}`,
            kind: EmployeeKind.EMPLOYEE, locale: 'en', startDate: DAY(person.since), department: person.department, jobRole: person.job, contract: EmployeeContract.FULL_TIME, weeklyMinutes: 2400,
            ...(userId ? { userId } : {}), createdAt: joined, createdById: ownerId,
          },
          select: ID,
        }),
      )
    for (const person of LINKED) await employee(person, users[person.first]!)
    for (const person of STAFF) await employee(person, null)
    for (const person of FLOOR) {
      const record = await employee(person, null)
      const displayName = `${cap(person.first)} ${person.last}`
      const worker = await ctx.put(client, 'Worker', `worker:${person.first}`, (id) =>
        client.worker.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, displayName, locale: 'en', employeeCode: `PROTO-A1-${person.first.toUpperCase()}`, employeeId: record.id, status: WorkerStatus.ACTIVE, createdAt: joined, createdById: ownerId }, select: ID }),
      )
      await ctx.put(client, 'WorkerNoticeAck', `ack:floor:${person.first}:${floor.version}`, (id) =>
        client.workerNoticeAck.create({ data: { id, siteId: ctx.siteA1, workerId: worker.id, noticeId: floor.id, noticeVersion: floor.version, locale: floor.locale, noticeSha256: floor.sha256, channel: NoticeAckChannel.PAPER, serverTime: joined, createdById: ownerId }, select: ID }),
      )
    }
    // --- ROUND 3: each floor person's floor role and made-up PIN (10-people's letSignInOnTheFloor) -----------------------------
    const floorRoles = await floorRoleIds(client, '65-structure')
    for (const person of FLOOR) {
      const signIn = FLOOR_SIGN_IN[person.first]!
      await letSignInOnTheFloor(ctx, client, { first: person.first, role: signIn.role, pin: signIn.pin, roles: floorRoles, at: joined, by: ownerId })
    }

    // --- the units and Team Tariq, parents first; then their people, the leader first (one open team per person) ------------
    for (const unit of UNITS) {
      await ctx.put(client, 'Team', unit.key, (id) =>
        client.team.create({
          data: {
            id, companyId: ctx.companyA, siteId: ctx.siteA1, lineId: null, code: unit.code, name: unit.name, kindWord: unit.kind, about: unit.about, takesOrders: unit.takesOrders,
            parentTeamId: unit.parent ? ctx.key(unit.parent) : null, pictureKind: unit.icon ? TeamPictureKind.ICON : TeamPictureKind.LETTERS, pictureIcon: unit.icon, pictureColour: unit.tone,
            createdAt: joined, createdById: ownerId,
          },
          select: ID,
        }),
      )
      for (const first of [...(unit.lead ? [unit.lead] : []), ...unit.people])
        await ctx.put(client, 'TeamMember', `${unit.key}:member:${first}`, (id) =>
          client.teamMember.create({ data: { id, siteId: ctx.siteA1, teamId: ctx.key(unit.key), employeeId: ctx.key(`employee:${first}`), isLead: first === unit.lead, since: SINCE, until: null, createdAt: joined, createdById: ownerId }, select: ID }),
        )
    }

    // --- 10-people's teams under their floors, with P's pictures (a move on the old state: a second run matches nothing) -------
    for (const move of MOVES)
      await client.team.updateMany({
        where: { id: ctx.key(move.key), parentTeamId: null },
        data: { parentTeamId: ctx.key(move.parent), pictureKind: TeamPictureKind.ICON, pictureIcon: move.icon, pictureColour: move.tone, version: { increment: 1 } },
      })
    await ctx.put(client, 'TeamMember', 'team:lena:member:wes', (id) =>
      client.teamMember.create({ data: { id, siteId: ctx.siteA1, teamId: ctx.key('team:lena'), employeeId: ctx.key('employee:wes'), isLead: false, since: SINCE, until: null, createdAt: joined, createdById: ownerId }, select: ID }),
    )

    // --- S2's "Molded parts" (30-orders structure:PL3, made with no team: P's T3 did not exist yet) → Team Tariq ------------
    const pl3 = must(await client.orderStructure.findUnique({ where: { id: ctx.key('structure:PL3') }, select: ID }), 'structure:PL3 "Molded parts" (30-orders)')
    await client.orderStructure.updateMany({ where: { id: pl3.id, teamIds: { isEmpty: true } }, data: { teamIds: [ctx.key('team:tariq')], version: { increment: 1 } } })
  })
}
