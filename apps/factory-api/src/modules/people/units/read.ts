import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, can, holds, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { decimalOfMinor, exportCellOf, isMoneyValue, type StoredValue } from '@nexus/factory-domain/fields/values'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PEOPLE_EMPLOYEES_MANAGE, PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_STRUCTURE_MANAGE, PEOPLE_STRUCTURE_VIEW } from '@nexus/factory-domain/people/structure/permissions'
import { personPicture, teamPicture, type Picture } from '@nexus/factory-domain/people/teams/picture'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { fieldsOfModel, fieldsSeen, referenceWords, valuesOfRecords, type FieldRow } from '../../../platform/fields/registry'
import { dayOrNull, may, officeOf, scopeOf, type Placed } from '../employees/access'
import { WORKERS_VIEW } from '../everybody/access'
import { businessDate } from '@nexus/factory-domain/core/time'
import { orderLatesOf } from '../../production/order-teams/late'
import { teamFactsOf } from '../../production/order-teams/read'
import { departmentBarsOf } from '../../production/order-teams/progress'
import { teamFaces } from '../teams/faces'
import { serverClock } from '../../../core/time'
import { nameOf } from '../employees/store'

/**
 * The factory structure's reads (owb-ss5 steps 5.2 + 5.3; the Shape of owb-ss5.md): office only, people.view over each unit's and
 * person's company and site — owb-b7 (R49): or people.structure.view (Sales), the same two reads only (STRUCTURE_READERS).
 *
 *   GET /people/structure          the units the caller's scope reaches (closed ones too, marked), the active people of those
 *                                  companies and sites with their unit today, and whether the caller keeps the structure
 *   GET /people/units/:unitId      one unit's profile: what it does, who stands in, the customers it works for (only the ones the
 *                                  caller may see), its own facts (the custom fields of the Team record this person sees), its
 *                                  open order rows (the customer's CODE, never its name; only orders the caller may see), its
 *                                  people and its version
 *
 * A person's picture is their letters (no photo, pick K). The count of a unit's people is the owner's own view of who is where
 * (the Shape types it as a number); no figure about one person's work is read here.
 */

type Client = FactoryClient | CommandTx

// ── owb-b7 (R49, the Owner's yes of 2026-11-28): the structure is read with people.view OR people.structure.view ──────────────
/** The rights that read the structure and one unit's profile (the manifest says `signed-in`: ./manifest.ts). */
const STRUCTURE_READERS = [PEOPLE_VIEW, PEOPLE_STRUCTURE_VIEW] as const

/** A caller who holds neither right in any grant is refused (403), as the manifest refused before. */
function assertStructureReader(context: OfficeContext): void {
  const actor = actorOf(context)
  if (!STRUCTURE_READERS.some((permission) => holds(actor, permission))) throw new ForbiddenError()
}

/** A list's filter: the rows of the companies and sites EITHER right reaches (each judged with its own grants). */
const structureScope = (context: OfficeContext): WhereClause => anyOf(STRUCTURE_READERS.map((permission) => scopeOf(context, permission)))

/** One unit: read with either right over its company and site, else not found (404). */
function assertSeesUnit(context: OfficeContext, unit: Placed): void {
  if (!STRUCTURE_READERS.some((permission) => may(context, permission, unit))) throw new NotFoundError('Unit not found.')
}
// ── end owb-b7 ──

export const UNIT_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  lineId: true,
  code: true,
  name: true,
  status: true,
  version: true,
  parentTeamId: true,
  kindWord: true,
  takesOrders: true,
  about: true,
  maxBaskets: true,
  takesNewOrders: true,
  standInEmployeeId: true,
  standInUntil: true,
  worksForPartyIds: true,
  mergedIntoId: true,
  pictureKind: true,
  pictureIcon: true,
  pictureColour: true,
} as const satisfies Prisma.TeamSelect
export type UnitRow = Prisma.TeamGetPayload<{ select: typeof UNIT_SELECT }>

export const readUnit = (client: Client, id: string): Promise<UnitRow | null> => client.team.findUnique({ where: { id }, select: UNIT_SELECT })

/** The unit's row under a row lock (a concurrent change of the same unit waits). */
export async function lockUnit(tx: CommandTx, id: string): Promise<UnitRow> {
  await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${id}::uuid FOR UPDATE`
  const row = await readUnit(tx, id)
  if (!row) throw new NotFoundError('Unit not found.')
  return row
}

/** The structure's own lock (the database's Team_unit_check takes the same one): two changes of the tree wait for each other. */
export async function lockStructure(tx: CommandTx, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.team-units', ${tenantId}::uuid), 0))`
}

export interface PersonView {
  readonly employeeId: string
  readonly name: string
  readonly unitId: string | null
  readonly isLeader: boolean
  readonly role: string | null
  /** What they do on the floor (the names of their floor roles), for who may read the workers there: said where nobody wrote a role of theirs. */
  readonly floorRoles: string[]
  readonly picture: Picture
}

export interface UnitView {
  readonly id: string
  readonly parentId: string | null
  readonly name: string
  readonly kindWord: string | null
  readonly picture: Picture
  readonly leader: { readonly employeeId: string; readonly name: string } | null
  readonly takesOrders: boolean
  readonly closed: boolean
  readonly siteId: string
  readonly people: number
}

/** The current memberships (TeamMember without an end) of these units, with the person's name and role. */
async function membersOf(client: Client, teamIds: readonly string[]) {
  if (teamIds.length === 0) return []
  return client.teamMember.findMany({
    where: { teamId: { in: [...new Set(teamIds)] }, until: null },
    orderBy: [{ isLead: 'desc' }, { employee: { lastName: 'asc' } }, { employee: { firstName: 'asc' } }, { id: 'asc' }],
    select: { teamId: true, employeeId: true, isLead: true, employee: { select: { firstName: true, lastName: true, jobRole: true } } },
  })
}

/** The structure views of many units, with one read of their members. */
export async function unitViews(client: Client, units: readonly UnitRow[]): Promise<UnitView[]> {
  const members = await membersOf(client, units.map((unit) => unit.id))
  return units.map((unit) => {
    const own = members.filter((member) => member.teamId === unit.id)
    const lead = own.find((member) => member.isLead)
    return {
      id: unit.id,
      parentId: unit.parentTeamId,
      name: unit.name,
      kindWord: unit.kindWord,
      picture: teamPicture({ name: unit.name, pictureKind: unit.pictureKind, pictureIcon: unit.pictureIcon, pictureColour: unit.pictureColour }),
      leader: lead ? { employeeId: lead.employeeId, name: nameOf(lead.employee) } : null,
      takesOrders: unit.takesOrders,
      closed: unit.status !== 'ACTIVE',
      siteId: unit.siteId,
      people: own.length,
    }
  })
}

const personOf = (row: { readonly employeeId: string; readonly isLead: boolean; readonly teamId: string | null; readonly employee: { readonly firstName: string; readonly lastName: string; readonly jobRole: string | null } }, floor: ReadonlyMap<string, readonly string[]>): PersonView => {
  const name = nameOf(row.employee)
  return { employeeId: row.employeeId, name, unitId: row.teamId, isLeader: row.isLead, role: row.employee.jobRole, floorRoles: [...(floor.get(row.employeeId) ?? [])], picture: personPicture(name) }
}

/** The floor roles of these people today, by the staff record; of the workers this reader may read. */
async function floorRolesOf(client: Client, context: OfficeContext, employeeIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  if (employeeIds.length === 0 || !holds(actorOf(context), WORKERS_VIEW)) return new Map()
  const workers = await client.worker.findMany({
    where: { employeeId: { in: [...employeeIds] }, status: 'ACTIVE' },
    select: { employeeId: true, companyId: true, siteId: true, roles: { where: { endedAt: null }, select: { role: { select: { name: true } } }, orderBy: { role: { name: 'asc' } } } },
  })
  const names = new Map<string, string[]>()
  for (const worker of workers) {
    if (!worker.employeeId || !can(actorOf(context), WORKERS_VIEW, worker)) continue
    names.set(worker.employeeId, [...new Set([...(names.get(worker.employeeId) ?? []), ...worker.roles.map((row) => row.role.name)])])
  }
  return names
}

/** GET /people/structure. */
export async function structure(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly includeClosed?: boolean | undefined }) {
  const context = officeOf(caller)
  assertStructureReader(context)
  return caller.withClient(async (client) => {
    const units = await client.team.findMany({
      where: { AND: [structureScope(context) as Prisma.TeamWhereInput, query.siteId ? { siteId: query.siteId } : {}, query.includeClosed === false ? { status: 'ACTIVE' } : {}] },
      orderBy: [{ siteId: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      take: 2000,
      select: UNIT_SELECT,
    })
    const employees = await client.employee.findMany({
      where: { AND: [structureScope(context) as Prisma.EmployeeWhereInput, { status: 'ACTIVE' }, query.siteId ? { siteId: query.siteId } : {}] },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      take: 5000,
      select: { id: true, firstName: true, lastName: true, jobRole: true },
    })
    const memberships = employees.length === 0 ? [] : await client.teamMember.findMany({ where: { employeeId: { in: employees.map((row) => row.id) }, until: null }, select: { employeeId: true, teamId: true, isLead: true } })
    const homeOf = new Map(memberships.map((row) => [row.employeeId, row]))
    const floor = await floorRolesOf(client, context, employees.map((row) => row.id))
    return {
      units: await unitViews(client, units),
      people: employees.map((employee) => {
        const home = homeOf.get(employee.id)
        return personOf({ employeeId: employee.id, isLead: home?.isLead ?? false, teamId: home?.teamId ?? null, employee }, floor)
      }),
      may: { manage: holds(actorOf(context), PEOPLE_STRUCTURE_MANAGE) },
    }
  })
}

/** A custom value as one line of words (the unit's own facts; a money value only reached a person who holds its grain). */
function factText(field: FieldRow, value: StoredValue, words: (id: string) => string | null): string | null {
  if (field.type === 'MONEY') return isMoneyValue(value) ? `${decimalOfMinor(value)} ${value.currency}` : null
  const cell = exportCellOf(field, value, 'en', words)
  if (cell === null) return null
  if (typeof cell === 'string') return cell
  if (typeof cell === 'number') return field.unit ? `${cell} ${field.unit}` : String(cell)
  if ('day' in cell) return cell.day
  if ('decimal' in cell) return cell.decimal
  if ('at' in cell) return cell.at
  return null
}

/**
 * owr-s3-4 (R6 B8; design org.js Facts: "No figure about the work of one person is kept here: no speed, no count, no rank"; Statuto
 * dei Lavoratori art. 4 and 8): a PERSON's own facts never show a figure — a number or an amount field of Employee is left out
 * (a team's facts keep every type).
 */
const FIGURE_TYPES: ReadonlySet<string> = new Set(['NUMBER', 'MONEY'])

/** "Your own facts" of a record of a model (Team, Employee): the custom fields this person sees, with their values, in order. */
export async function ownFactsOf(client: Client, context: OfficeContext, model: 'Team' | 'Employee', record: { readonly id: string; readonly companyId: string }) {
  const actor = actorOf(context)
  const fields = fieldsSeen(actor, await fieldsOfModel(client, model), record.companyId, null).filter((field) => model !== 'Employee' || !FIGURE_TYPES.has(field.type))
  if (fields.length === 0) return []
  const values = (await valuesOfRecords(client, model, [record.id], fields.map((field) => field.id))).get(record.id)
  if (!values || values.size === 0) return []
  const references = await referenceWords(client, actor, fields, values.values())
  return fields.flatMap((field) => {
    const value = values.get(field.id)
    const shown = value ? factText(field, value.value, (id) => references.get(id) ?? null) : null
    return shown === null ? [] : [{ label: field.labelEn, value: shown }]
  })
}

/** One unit's profile (the Shape of GET /people/units/:unitId). */
export async function unitRecordView(client: Client, context: OfficeContext, unit: UnitRow) {
  const actor = actorOf(context)
  const [view] = await unitViews(client, [unit])
  const members = await membersOf(client, [unit.id])
  const floor = await floorRolesOf(client, context, members.map((member) => member.employeeId))
  const standIn = unit.standInEmployeeId ? await client.employee.findUnique({ where: { id: unit.standInEmployeeId }, select: { id: true, firstName: true, lastName: true } }) : null
  const parties = unit.worksForPartyIds.length === 0 ? [] : await client.party.findMany({ where: { id: { in: unit.worksForPartyIds } }, select: { id: true, companyId: true, legalName: true, tradeName: true } })
  const partyOf = new Map(parties.map((party) => [party.id, party]))
  const worksFor = unit.worksForPartyIds.flatMap((partyId) => {
    const party = partyOf.get(partyId)
    if (!party || !can(actor, PARTIES_VIEW, { companyId: party.companyId ?? unit.companyId, partyId })) return []
    return [{ partyId, name: party.tradeName ?? party.legalName }]
  })
  const rows = await client.orderTeam.findMany({ where: { teamId: unit.id, endedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200, select: { salesOrderId: true, companyId: true, partyId: true } })
  const seen = rows.filter((row) => can(actor, ORDERS_VIEW, { companyId: row.companyId, partyId: row.partyId }))
  const orders = new Map(
    (seen.length === 0 ? [] : await client.salesOrder.findMany({ where: { id: { in: seen.map((row) => row.salesOrderId) } }, select: { id: true, number: true, status: true, companyId: true, customerRef: true, promiseDate: true } })).map((order) => [order.id, order]),
  )
  const partyRows = seen.length === 0 ? [] : await client.party.findMany({ where: { id: { in: [...new Set(seen.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } })
  const codes = new Map(partyRows.map((party) => [party.id, party.code]))
  // owr-s3-fin2/fin3 (finish audit row 12; prototype org.js:150): a row of the Work tab — "number · subject", the customer's NAME (this
  // read is office only: the floor has no route; every row passed orders.view above), the order's life with the department it is in
  // now, its teams, and late. The subject: the portal request's, else the customer's reference (as the Teams board reads it).
  const names = new Map(partyRows.map((party) => [party.id, party.tradeName ?? party.legalName]))
  const orderIds = [...orders.keys()]
  const subjects = new Map<string, string>()
  if (orderIds.length > 0)
    for (const request of await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds }, subject: { not: null } }, orderBy: [{ createdAt: 'asc' }], select: { salesOrderId: true, subject: true } }))
      if (request.salesOrderId && request.subject && !subjects.has(request.salesOrderId)) subjects.set(request.salesOrderId, request.subject)
  const now = serverClock.now()
  // "Late" on the clock of the unit's own site, as its load below.
  const today = businessDate(now, (await client.site.findUnique({ where: { id: unit.siteId }, select: { timezone: true } }))?.timezone)
  const bars = await departmentBarsOf(client, [...orders.values()].map((order) => ({ id: order.id, companyId: order.companyId })), now)
  const teamRows = orderIds.length === 0 ? [] : await client.orderTeam.findMany({ where: { salesOrderId: { in: orderIds }, endedAt: null }, orderBy: [{ inCharge: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { salesOrderId: true, teamId: true, inCharge: true, basketShare: true } })
  const teamNames = new Map((teamRows.length === 0 ? [] : await client.team.findMany({ where: { id: { in: [...new Set(teamRows.map((row) => row.teamId))] } }, select: { id: true, name: true } })).map((team) => [team.id, team.name]))
  const lateBy = await orderLatesOf(client, [...orders.values()], today)
  const work = seen.flatMap((row) => {
    const order = orders.get(row.salesOrderId)
    if (!order) return []
    return [
      {
        orderId: order.id,
        number: order.number,
        customerCode: codes.get(row.partyId) ?? '',
        state: order.status as string,
        subject: subjects.get(order.id) ?? order.customerRef?.trim() ?? null,
        customerName: names.get(row.partyId) ?? '',
        late: lateBy(order.id) !== null,
        now: (bars.get(order.id) ?? []).find((step) => step.state === 'NOW')?.name ?? null,
        teams: teamRows.filter((team) => team.salesOrderId === order.id).map((team) => ({ name: teamNames.get(team.teamId) ?? '', inCharge: team.inCharge, share: team.basketShare })),
      },
    ]
  })
  // owr-s3-fin2 (finish audit row 13; prototype org.js:158 "It was merged into X."): a closed unit names the unit it was merged into
  const mergedInto = unit.mergedIntoId ? await client.team.findUnique({ where: { id: unit.mergedIntoId }, select: { id: true, name: true } }) : null
  // owr-s3-fin2 (finish audit row 11; prototype org.js:140, teams.js:51 teamLoad): a team's "Work now" — its baskets in work and its late
  // orders, the Teams board's own figures (null below the company's minimum group: no figure about a small team), for a reader who
  // sees the board (workorders.view over the team's site)
  const load = unit.takesOrders && can(actor, WORKORDERS_VIEW, { companyId: unit.companyId, siteId: unit.siteId }) ? ((await teamFactsOf(client, await teamFaces(client, [unit.id]), serverClock.now())).get(unit.id) ?? null) : null
  return {
    ...view!,
    about: unit.about,
    standIn: standIn ? { employeeId: standIn.id, name: nameOf(standIn), until: dayOrNull(unit.standInUntil) } : null,
    mergedInto: mergedInto ? { id: mergedInto.id, name: mergedInto.name } : null,
    load: load ? { inWork: load.inWork, late: load.late } : null,
    worksFor,
    maxBaskets: unit.maxBaskets,
    takesNewOrders: unit.takesNewOrders,
    ownFacts: await ownFactsOf(client, context, 'Team', unit),
    work,
    members: members.map((member) => personOf(member, floor)),
    version: unit.version,
  }
}

/** GET /people/units/:unitId. */
export async function unitRecord(caller: CommandCaller, unitId: string) {
  const context = officeOf(caller)
  assertStructureReader(context)
  return caller.withClient(async (client) => {
    const unit = isUuid(unitId) ? await readUnit(client, unitId) : null
    if (!unit) throw new NotFoundError('Unit not found.')
    assertSeesUnit(context, unit)
    return unitRecordView(client, context, unit)
  })
}

// ---- owr-s3-4 step 3 (R6 B8): a person's own facts ----------------------------------------------------------------------------

/**
 * GET /people/employees/:employeeId/facts (people.view over the person's company and site): the person profile's Facts rows — the
 * custom fields of Employee this reader sees (Admin › Fields), each as a label and one line of words, in order; never a number or
 * an amount (no figure about one person's work: FIGURE_TYPES). `mayEdit`: the reader keeps the person's record
 * (people.employees.manage) — the values are written through the generic fields write (PUT /fields/values/Employee/:employeeId,
 * platform/fields), the profile's "Edit the profile…".
 */
export async function personFacts(caller: CommandCaller, employeeId: string) {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const employee = isUuid(employeeId) ? await client.employee.findUnique({ where: { id: employeeId }, select: { id: true, companyId: true, siteId: true } }) : null
    if (!employee || !may(context, PEOPLE_VIEW, employee)) throw new NotFoundError('Employee not found.')
    return { facts: await ownFactsOf(client, context, 'Employee', employee), mayEdit: may(context, PEOPLE_EMPLOYEES_MANAGE, employee) }
  })
}
