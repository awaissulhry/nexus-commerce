import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ArchiveRateBody, CostingSettingsView, CreateRateBody, LabourRateView, ListRatesQuery, SaveSettingsBody, SettingsListView, SettingsQuery, UpdateRateBody } from '@nexus/factory-domain/costing/contracts'
import { pickOverhead, pickRate } from '@nexus/factory-domain/costing/inputs'
import { COSTING_RATES_MANAGE, COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import { labourRateMachine, overheadProblems, rateProblems } from '@nexus/factory-domain/costing/rates'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { WORK_CENTRE_KINDS } from '@nexus/factory-domain/product/routing/operations'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { contextOf, mayWrite } from '../product/materials/store'
import { companyOrTenant, dayOf, ownOverheadRows, RATE_COLUMNS, rateOf, SETTINGS_COLUMNS, type RateRow, type SettingsRow } from './inputs'
import { dayToSay, groupToday, ownDay } from '../../core/today'

/**
 * The labour rates and the costing settings (B-W1-16; features FIN-004, FIN-005; the Cost tab's "Costing parameters"):
 * the cost of one standard minute per kind of work centre, tenant-wide or per company, from a day; and the overhead
 * percentage. Reads need costing.view (figures only with the cost grain: the grain filter drops them); writes need
 * costing.rates.manage over the row's company (a tenant-wide row: a grant over every company), and a rate's figure the
 * cost grain to send it (the grain filter refuses the body otherwise). Every write goes through command() with its
 * audit row (the cost marked with its grain) and its event. A rate is corrected or archived, never deleted; a new
 * figure from a later day is a new rate.
 */

const prefixed = (issues: readonly Issue[]): Issue[] => issues.map((issue) => ({ ...issue, path: `body/${issue.path}` }))
const invalid = (issues: readonly Issue[], what = 'labour rate'): ValidationError => new ValidationError(`The ${what} is not valid.`, issues, 'Così non si può salvare: controlla i campi segnati.')
const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'
const RATE_SCOPE = { company: { field: 'companyId', nullable: true } } as const
const text = (value: { toString(): string }): string => decimalText(value.toString())
/** The caller's tenant (every route here is the office's; the manifest refuses the others). */
const tenantOf = (context: RequestContext): string => {
  if (!('tenantId' in context)) throw new ForbiddenError()
  return context.tenantId
}
const dateOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`)

function assertMayManage(context: RequestContext, companyId: string | null, permission: Permission = COSTING_RATES_MANAGE): void {
  if (!mayWrite(actorOf(context), permission, companyId)) {
    throw new ForbiddenError(companyId === null ? 'A tenant-wide rate or setting is changed only by a role over every company.' : undefined, companyId === null ? 'Una tariffa o un’impostazione di tutte le società la cambia solo chi ha un ruolo su tutte.' : undefined)
  }
}

/** A company the caller may see (costing.view), or 404. */
async function assertCompany(caller: CommandCaller, companyId: string): Promise<void> {
  const context = contextOf(caller)
  const row = isUuid(companyId) ? await caller.withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { id: true } })) : null
  if (!row || !can(actorOf(context), COSTING_VIEW, { companyId })) throw new NotFoundError('Company not found.')
}

// ---- rate views ---------------------------------------------------------------------------------------------------------

/** A rate as answered; `inForce` against the other rates of its kind for its company (and the tenant-wide ones). */
function rateView(row: RateRow, peers: readonly RateRow[], on: string): LabourRateView {
  // owb-pd2 2.5: a department's rate is in force for its department's steps; a kind's rate for the others.
  const inForce = pickRate(peers.map(rateOf), row.workCentreKind, row.companyId, on, row.departmentId)?.id === row.id
  return {
    id: row.id,
    companyId: row.companyId,
    workCentreKind: row.workCentreKind,
    costPerMinute: asMoney('cost', text(row.costPerMinute)),
    currency: row.currency,
    // owr-b-82 (money wall): the planned efficiency divides the cost per minute — cost information, dropped without the cost grain.
    plannedEfficiencyPct: asMoney('cost', text(row.plannedEfficiencyPct)),
    validFrom: dayOf(row.validFrom),
    note: row.note,
    status: row.status,
    inForce,
    departmentId: row.departmentId, // owb-pd2 2.5
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
  }
}

/** A rate as answered (inForce for today, or the day given), read in the caller's client or command. */
export async function rateViewIn(client: FactoryClient | CommandTx, rateId: string, on: string): Promise<LabourRateView> {
  const row = await client.labourRate.findUniqueOrThrow({ where: { id: rateId }, select: RATE_COLUMNS })
  const peers = await client.labourRate.findMany({ where: { AND: [companyOrTenant(row.companyId), { workCentreKind: row.workCentreKind }] }, select: RATE_COLUMNS })
  return rateView(row, peers, on)
}

const kindOrder = (kind: RateRow['workCentreKind']): number => WORK_CENTRE_KINDS.indexOf(kind)

/** The rates: a company's own and the tenant-wide ones, or every one the caller sees; by kind, tenant-wide first, newest day first. */
export async function listRates(caller: CommandCaller, query: ListRatesQuery): Promise<{ rates: LabourRateView[] }> {
  const context = contextOf(caller)
  if (query.companyId !== undefined) await assertCompany(caller, query.companyId)
  return caller.withClient(async (client) => {
    const days = await groupToday(client, serverClock.now())
    const onOf = (companyId: string | null): string => dayToSay(days, companyId ?? query.companyId)
    const scope = query.companyId === undefined ? (scopeWhere(actorOf(context), COSTING_VIEW, RATE_SCOPE) as Prisma.LabourRateWhereInput) : companyOrTenant(query.companyId)
    const rows = await client.labourRate.findMany({ where: { AND: [scope, query.kind ? { workCentreKind: query.kind } : {}] }, select: RATE_COLUMNS })
    const shown = rows.filter((row) => query.status === 'ALL' || row.status === query.status)
    shown.sort(
      (a, b) =>
        kindOrder(a.workCentreKind) - kindOrder(b.workCentreKind) ||
        Number(a.companyId !== null) - Number(b.companyId !== null) ||
        (a.companyId ?? '').localeCompare(b.companyId ?? '') ||
        b.validFrom.getTime() - a.validFrom.getTime(),
    )
    return { rates: shown.map((row) => rateView(row, rows.filter((peer) => peer.companyId === null || peer.companyId === row.companyId), onOf(row.companyId))) }
  })
}

async function readRate(caller: CommandCaller, rateId: string): Promise<RateRow> {
  const context = contextOf(caller)
  const row = isUuid(rateId) ? await caller.withClient((client) => client.labourRate.findUnique({ where: { id: rateId }, select: RATE_COLUMNS })) : null
  if (!row || !can(actorOf(context), COSTING_VIEW, { companyId: row.companyId })) throw new NotFoundError('Labour rate not found.')
  return row
}

/** The words of a rate of a kind and day that exists already. */
export const taken = (kind: string, day: string) => new ConflictError(`A ${kind} rate from ${day} exists already for this company (or tenant-wide): correct it, or choose another first day.`, `C’è già una tariffa di questo tipo dal ${day} per questa società (o per tutte): correggi quella, o scegli un altro primo giorno.`)

async function assertDayFree(tx: CommandTx, row: { companyId: string | null; workCentreKind: RateRow['workCentreKind']; validFrom: string; departmentId?: string | null }, except?: string): Promise<void> {
  const clash = await tx.labourRate.findFirst({
    // owb-pd2 2.5: one rate per company (or the whole factory), kind, department (none: the kind's) and day.
    where: { companyId: row.companyId, workCentreKind: row.workCentreKind, departmentId: row.departmentId ?? null, validFrom: dateOf(row.validFrom), ...(except ? { id: { not: except } } : {}) },
    select: { id: true },
  })
  if (clash) throw taken(row.workCentreKind, row.validFrom)
}

/** costing.createRate: a new cost per minute for a kind of work centre, tenant-wide or for a company, from a day. */
export async function createRate(caller: CommandCaller, body: CreateRateBody, idempotencyKey?: string): Promise<LabourRateView> {
  const context = contextOf(caller)
  const companyId = body.companyId ?? null
  assertMayManage(context, companyId)
  if (body.costPerMinute === undefined) throw invalid([{ path: 'body/costPerMinute', ...inWords('Send the cost of one standard minute.', 'Scrivi il costo di un minuto standard.') }])
  const rate = {
    costPerMinute: decimalText(body.costPerMinute),
    currency: body.currency ?? 'EUR',
    plannedEfficiencyPct: body.plannedEfficiencyPct === undefined ? '100' : decimalText(body.plannedEfficiencyPct),
    validFrom: body.validFrom,
  }
  const problems = rateProblems(rate)
  if (problems.length > 0) throw invalid(prefixed(problems))
  const note = body.note ?? null

  const { result } = await command(caller, { name: 'costing.createRate', idempotencyKey, input: body }, async (tools) => {
    const id = await createRateInCommand(tools, { companyId, workCentreKind: body.workCentreKind, ...rate, note, departmentId: body.departmentId ?? null })
    return rateViewIn(tools.tx, id, await ownDay(tools.tx, companyId, tools.now))
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw taken(body.workCentreKind, rate.validFrom)
    throw error
  })
  return result
}

/** A rate to write: its figures checked already (rateProblems). */
export interface NewRate {
  readonly companyId: string | null
  readonly workCentreKind: RateRow['workCentreKind']
  readonly costPerMinute: string
  readonly currency: string
  readonly plannedEfficiencyPct: string
  readonly validFrom: string
  readonly note: string | null
  /** owb-pd2 2.5: the department the rate is for; left out or null: the kind's rate. */
  readonly departmentId?: string | null
}

/**
 * The labour rate written inside a command, with its audit row and labour_rate.created: POST /costing/rates, and the
 * cost-per-minute calculator's apply (B-W2b-419: the calculation's rate in the same command). Refused in words when the
 * company is unknown or a rate of the kind and day exists; the caller maps a racing duplicate (P2002) with `taken`.
 */
export async function createRateInCommand(tools: CommandTools, rate: NewRate): Promise<string> {
  const { tx, now } = tools
  const { companyId, workCentreKind, note, departmentId: department, ...figures } = rate
  const departmentId = department ?? null
  if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw invalid([{ path: 'body/companyId', ...inWords('No such company.', 'Questa società non c’è.') }])
  // owb-pd2 2.5: a department of the rate's kind of work centre, of the rate's company or the whole factory (a tenant-wide rate: a
  // department of the whole factory) — said in words before the database's LabourRate_department_check.
  if (departmentId !== null) {
    const found = await tx.department.findUnique({ where: { id: departmentId }, select: { number: true, companyId: true, workCentreKind: true } })
    if (!found) throw invalid([{ path: 'body/departmentId', ...inWords('No such department.', 'Questo reparto non c’è.') }])
    if (found.workCentreKind !== workCentreKind) throw invalid([{ path: 'body/departmentId', ...inWords(`Department ${found.number} works at ${found.workCentreKind} work centres, not ${workCentreKind}.`, `Il reparto ${found.number} lavora su altri tipi di centro di lavoro: scegline un altro.`) }])
    if (found.companyId !== null && found.companyId !== companyId) throw invalid([{ path: 'body/departmentId', ...inWords(`Department ${found.number} belongs to another company than the rate's.`, `Il reparto ${found.number} è di un’altra società rispetto alla tariffa.`) }])
  }
  await assertDayFree(tx, { companyId, workCentreKind, validFrom: figures.validFrom, departmentId })
  const id = newId()
  await tx.labourRate.create({
    data: { id, companyId, workCentreKind, departmentId, ...figures, validFrom: dateOf(figures.validFrom), note, createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null },
    select: { id: true },
  })
  tools.audit({
    action: 'costing.createRate',
    recordType: 'LabourRate',
    recordId: id,
    companyId,
    after: { companyId, workCentreKind, departmentId, costPerMinute: markMoney('cost', figures.costPerMinute), currency: figures.currency, plannedEfficiencyPct: figures.plannedEfficiencyPct, validFrom: figures.validFrom, note, status: 'ACTIVE' },
  })
  tools.emit({ type: 'labour_rate.created', subject: id, companyId, payload: { rateId: id, workCentreKind, validFrom: figures.validFrom } })
  return id
}

const RATE_FIELDS = ['costPerMinute', 'currency', 'plannedEfficiencyPct', 'validFrom', 'note'] as const
type RateField = (typeof RATE_FIELDS)[number]

/** costing.updateRate: a correction of an ACTIVE rate (versioned); only the fields sent change. */
export async function updateRate(caller: CommandCaller, rateId: string, body: UpdateRateBody, idempotencyKey?: string): Promise<LabourRateView> {
  const context = contextOf(caller)
  const seen = await readRate(caller, rateId)
  assertMayManage(context, seen.companyId)
  if (seen.status !== 'ACTIVE') throw new InvalidStateError('This rate is archived: add a new rate instead.', 'Questa tariffa è archiviata: aggiungine una nuova.')
  const sent: Partial<Record<RateField, string | null>> = {
    ...(body.costPerMinute === undefined ? {} : { costPerMinute: decimalText(body.costPerMinute) }),
    ...(body.currency === undefined ? {} : { currency: body.currency }),
    ...(body.plannedEfficiencyPct === undefined ? {} : { plannedEfficiencyPct: decimalText(body.plannedEfficiencyPct) }),
    ...(body.validFrom === undefined ? {} : { validFrom: body.validFrom }),
    ...(body.note === undefined ? {} : { note: body.note }),
  }
  const problems = rateProblems(sent as Partial<Record<Exclude<RateField, 'note'>, string>>)
  if (problems.length > 0) throw invalid(prefixed(problems))

  const { result } = await command(
    caller,
    { name: 'costing.updateRate', idempotencyKey, input: { rateId, ...body }, record: { type: 'LabourRate', id: rateId, expectedVersion: body.version } },
    async (tools) => {
      const { tx, now } = tools
      const row = await tx.labourRate.findUniqueOrThrow({ where: { id: rateId }, select: RATE_COLUMNS })
      if (row.status !== 'ACTIVE') throw new InvalidStateError('This rate is archived: add a new rate instead.', 'Questa tariffa è archiviata: aggiungine una nuova.')
      const current: Record<RateField, string | null> = {
        costPerMinute: text(row.costPerMinute),
        currency: row.currency,
        plannedEfficiencyPct: text(row.plannedEfficiencyPct),
        validFrom: dayOf(row.validFrom),
        note: row.note,
      }
      const changed = RATE_FIELDS.filter((field) => field in sent && sent[field] !== current[field])
      const next = { ...current, ...sent }
      if (changed.includes('validFrom')) await assertDayFree(tx, { companyId: row.companyId, workCentreKind: row.workCentreKind, validFrom: next.validFrom!, departmentId: row.departmentId }, rateId)
      if (changed.length > 0) {
        const data: Prisma.LabourRateUncheckedUpdateInput = Object.fromEntries(changed.map((field) => [field, field === 'validFrom' ? dateOf(next.validFrom!) : next[field]]))
        await tx.labourRate.update({ where: { id: rateId }, data: { ...data, updatedAt: now }, select: { id: true } })
      }
      const audited = (values: Record<RateField, string | null>) => Object.fromEntries(changed.map((field) => [field, field === 'costPerMinute' ? markMoney('cost', values[field]) : values[field]]))
      tools.audit({ recordType: 'LabourRate', recordId: rateId, companyId: row.companyId, before: audited(current), after: audited(next) })
      if (changed.length > 0) tools.emit({ type: 'labour_rate.updated', subject: rateId, companyId: row.companyId, payload: { rateId, workCentreKind: row.workCentreKind, fields: [...changed] } })
      return rateViewIn(tx, rateId, await ownDay(tx, row.companyId, now))
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw taken(seen.workCentreKind, body.validFrom ?? dayOf(seen.validFrom))
    throw error
  })
  return result
}

/** costing.archiveRate: cost sheets no longer use it (final: a new figure is a new rate). */
export async function archiveRate(caller: CommandCaller, rateId: string, body: ArchiveRateBody, idempotencyKey?: string): Promise<LabourRateView> {
  const context = contextOf(caller)
  const seen = await readRate(caller, rateId)
  assertMayManage(context, seen.companyId)
  const { result } = await command(
    caller,
    { name: 'costing.archiveRate', idempotencyKey, input: { rateId, ...body }, record: { type: 'LabourRate', id: rateId, expectedVersion: body.version, transition: { machine: labourRateMachine, to: 'ARCHIVED' } } },
    async (tools) => {
      tools.audit({ recordType: 'LabourRate', recordId: rateId, companyId: seen.companyId, before: { status: tools.record!.from }, after: { status: 'ARCHIVED' }, ...(body.reason ? { reason: body.reason } : {}) })
      tools.emit({ type: 'labour_rate.status_changed', subject: rateId, companyId: seen.companyId, payload: { rateId, workCentreKind: seen.workCentreKind, status: 'ARCHIVED' } })
      return rateViewIn(tools.tx, rateId, await ownDay(tools.tx, seen.companyId, tools.now))
    },
  )
  return result
}

// ---- costing settings ---------------------------------------------------------------------------------------------------

// owr-b-81 (money wall): the overhead percent is cost information (money.cost): the serializer drops it for a reader without the cost grain.
const settingsView = (row: SettingsRow): CostingSettingsView => ({ id: row.id, companyId: row.companyId, overheadPct: asMoney('cost', text(row.overheadPct)), overheadFromTenant: row.overheadFromTenant, oneKeeperAllowed: row.oneKeeperAllowed /* owb-pd3 */, version: row.version, updatedAt: toUtcIso(row.updatedAt) })

/** The tenant-wide settings, a company's when asked, and which of them a cost sheet for that company uses. */
export async function getSettings(caller: CommandCaller, query: SettingsQuery): Promise<SettingsListView> {
  const context = contextOf(caller)
  if (query.companyId !== undefined) await assertCompany(caller, query.companyId)
  const companyId = query.companyId ?? null
  return caller.withClient(async (client) => {
    const rows = await client.costingSettings.findMany({ where: companyOrTenant(companyId), select: SETTINGS_COLUMNS })
    // The tenant-wide row is keyed by the tenant's id; the company's by the company's.
    const tenant = rows.find((row) => row.companyId === null && row.id === tenantOf(context)) ?? null
    const company = companyId === null ? null : (rows.find((row) => row.companyId === companyId && row.id === companyId) ?? null)
    // B-W2b-22: a company row that holds only its costing method follows the tenant-wide overhead.
    const inForce = pickOverhead(ownOverheadRows([tenant, company].flatMap((row) => (row ? [row] : []))).map((row) => ({ id: row.id, companyId: row.companyId, overheadPct: text(row.overheadPct), updatedAt: null })), companyId)
    return { tenant: tenant && settingsView(tenant), company: company && settingsView(company), inForce: inForce?.id ?? null }
  })
}

/**
 * costing.saveSettings: a company's overhead (or the tenant-wide one). The row is keyed by the company's id (the
 * tenant's for the tenant-wide row): the first save creates it (no version), later ones send its version. B-W2b-22
 * (Z9:02): the costing method lives apart from the overhead — a company's row made for its method only follows the
 * tenant-wide overhead (overheadFromTenant); saving an overhead for the company makes it the company's own, and
 * `overheadFromTenant: true` (with 0) makes the company follow the tenant-wide overhead again. The method is untouched.
 */
export async function saveSettings(caller: CommandCaller, body: SaveSettingsBody, idempotencyKey?: string): Promise<CostingSettingsView> {
  const context = contextOf(caller)
  const companyId = body.companyId ?? null
  assertMayManage(context, companyId)
  if (companyId !== null) await assertCompany(caller, companyId)
  const problems = overheadProblems(body.overheadPct)
  if (problems.length > 0) throw invalid(prefixed(problems), 'costing setting')
  const overheadPct = decimalText(body.overheadPct)
  const fromTenant = body.overheadFromTenant === true
  if (fromTenant && companyId === null) throw invalid([{ path: 'body/overheadFromTenant', ...inWords('The tenant-wide settings follow no other overhead: only a company follows the tenant-wide one.', 'Le impostazioni di tutte le società non seguono altre spese generali: solo una società segue quelle di tutte.') }], 'costing setting')
  if (fromTenant && overheadPct !== '0') throw invalid([{ path: 'body/overheadPct', ...inWords('A company that follows the tenant-wide overhead keeps none of its own: send 0.', 'Una società che segue le spese generali di tutte non ne ha di sue: scrivi 0.') }], 'costing setting')
  // owb-pd3 (S4 settle 9): "one person may keep a cost" lives on a company's own row only (the database refuses it elsewhere too).
  if (body.oneKeeperAllowed === true && companyId === null) throw invalid([{ path: 'body/oneKeeperAllowed', ...inWords("One person may keep a cost only on a company's own costing settings, not on those of the whole factory.", 'Una persona da sola può tenere un costo solo nelle impostazioni di una società, non in quelle di tutta la fabbrica.') }], 'costing setting')
  const id = companyId ?? tenantOf(context)
  const existing = await caller.withClient((client) => client.costingSettings.findUnique({ where: { id }, select: SETTINGS_COLUMNS }))
  if (existing && body.version === undefined) throw new ConflictError('These costing settings exist: send their version to change them.', 'Queste impostazioni dei costi ci sono già: ricarica la pagina e cambia quelle.')
  if (!existing && body.version !== undefined) throw new ConflictError('These costing settings do not exist yet: save them without a version.', 'Queste impostazioni dei costi non ci sono ancora: ricarica la pagina e salvale.')
  // owb-pd3: a change of the switch says why (kept in the audit).
  const keeper = body.oneKeeperAllowed ?? existing?.oneKeeperAllowed ?? false
  const keeperChanged = keeper !== (existing?.oneKeeperAllowed ?? false)
  if (keeperChanged && !body.reason?.trim()) throw invalid([{ path: 'body/reason', ...inWords('Say why one person may (or may no longer) keep a cost.', 'Scrivi perché una persona da sola può (o non può più) tenere un costo.') }], 'costing setting')

  const { result } = await command(
    caller,
    { name: 'costing.saveSettings', idempotencyKey, input: body, ...(existing ? { record: { type: 'CostingSettings', id, expectedVersion: body.version } } : {}) },
    async (tools) => {
      const { tx, now } = tools
      const row = existing ? await tx.costingSettings.findUniqueOrThrow({ where: { id }, select: SETTINGS_COLUMNS }) : null
      const before = row === null ? null : text(row.overheadPct)
      const fields = [...(before !== overheadPct ? ['overheadPct'] : []), ...(row !== null && row.overheadFromTenant !== fromTenant ? ['overheadFromTenant'] : []), ...(row !== null && row.oneKeeperAllowed !== keeper ? ['oneKeeperAllowed'] : [])]
      if (row === null) {
        await tx.costingSettings.create({ data: { id, companyId, overheadPct, overheadFromTenant: fromTenant, ...(keeper ? { oneKeeperAllowed: true } : {}), createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null }, select: { id: true } })
      } else if (fields.length > 0) {
        await tx.costingSettings.update({ where: { id }, data: { overheadPct, overheadFromTenant: fromTenant, oneKeeperAllowed: keeper, updatedAt: now }, select: { id: true } })
      }
      tools.audit({
        recordType: 'CostingSettings',
        recordId: id,
        companyId,
        ...(row === null ? {} : { before: { overheadPct: before, overheadFromTenant: row.overheadFromTenant, oneKeeperAllowed: row.oneKeeperAllowed } }),
        after: { companyId, overheadPct, overheadFromTenant: fromTenant, oneKeeperAllowed: keeper },
        ...(keeperChanged && body.reason ? { reason: body.reason.trim() } : {}),
      })
      if (row === null || fields.length > 0) tools.emit({ type: 'costing_settings.changed', subject: id, companyId, payload: { settingsId: id, fields: row === null ? ['overheadPct', ...(fromTenant ? ['overheadFromTenant'] : []), ...(keeper ? ['oneKeeperAllowed'] : [])] : fields } })
      return settingsView(await tx.costingSettings.findUniqueOrThrow({ where: { id }, select: SETTINGS_COLUMNS }))
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('These costing settings were just saved by someone else: reload them.', 'Qualcun altro ha appena salvato queste impostazioni dei costi: ricarica la pagina.')
    throw error
  })
  return result
}
