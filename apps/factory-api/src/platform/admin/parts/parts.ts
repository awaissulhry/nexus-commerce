import { COMPANIES_MANAGE, COMPANIES_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { isPartOn, PARTS, type Part } from '@nexus/factory-domain/org/parts'
import type { FactoryClient } from '@nexus/factory-db'
import { command, StaleVersionError, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../setup/read'
import type { ChoosePartBody, PartView } from './contract'

/**
 * The parts of the app a company uses (factory-domain org/parts).
 *
 *   partsOn(db, companyId)                        THE read for everybody who asks "does this company use …?": the parts that are on. It
 *                                                 says what is SHOWN, never what somebody may do. The session answers it as `partsOn`.
 *   GET /org/companies/:id/parts                  every part with why it is on or off, and who chose it (companies.view)
 *   PUT /org/companies/:id/parts/:part            one choice, or a choice taken back (companies.manage), at the version read
 *
 * While nobody chose, a part is on exactly when the company has a record of it: a company that works already loses nothing, a new one
 * starts with none. Nothing is deleted by a choice, and no right changes.
 */

type Db = FactoryClient | CommandTx

/**
 * Which parts the company has records of: ONE question to the database. Only what a person makes for that part itself counts, never a row
 * another page writes by the way (a promise typed on an order, a worker given a step from the order's window), so an order does not switch
 * a part on. It is asked on every page, also in a company that uses none of it beside one with years of it: a table kept by the site is asked
 * site by site (each has an index by site; the three that grow every day are asked in the order of that index, or the database reads them
 * all), the others by the company.
 */
async function inUseOf(db: Db, companyId: string): Promise<ReadonlySet<Part>> {
  const [row] = await db.$queryRaw<Record<Part, boolean>[]>`
    WITH asked AS (SELECT ${companyId}::uuid AS company), places AS (SELECT "tenantId", "id" FROM "Site" WHERE "companyId" = ${companyId}::uuid)
    SELECT
      EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "Line" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" LIMIT 1) one) AS "chains",
      EXISTS (SELECT 1 FROM "CutOrder" r WHERE r."companyId" = a.company) AS "cuttingRoom",
      EXISTS (SELECT 1 FROM "SubcontractOrder" r WHERE r."companyId" = a.company) AS "outsideWork",
      EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "PieceRateTable" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" LIMIT 1) one) AS "piecePay",
      (EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "ClockEvent" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" ORDER BY r."occurredAt" LIMIT 1) one)
        OR EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "RosterEntry" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" ORDER BY r."date" LIMIT 1) one)
        OR EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "EmployeeSkill" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" LIMIT 1) one)) AS "clock",
      (EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "RiskAssessment" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" LIMIT 1) one)
        OR EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "PpeIssue" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" ORDER BY r."issuedAt" LIMIT 1) one)
        OR EXISTS (SELECT 1 FROM "HealthPlan" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "HealthVisit" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "Chemical" r WHERE r."tenantId" = p."tenantId" AND r."siteId" = p."id" LIMIT 1) one)
        OR EXISTS (SELECT 1 FROM "PayrollExport" r WHERE r."companyId" = a.company)) AS "workPapers",
      EXISTS (SELECT 1 FROM "AccountingExport" r WHERE r."companyId" = a.company) AS "bookkeeper",
      (EXISTS (SELECT 1 FROM "Capa" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "InspectionPlan" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "WorkInstruction" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "ChangeRequest" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "ChangeOrder" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "TechnicalFile" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "SustainabilityClaim" r WHERE r."companyId" = a.company)) AS "fullQuality",
      EXISTS (SELECT 1 FROM places p CROSS JOIN LATERAL (SELECT 1 FROM "PlanVersion" v JOIN "PromiseRecord" r ON r."tenantId" = v."tenantId" AND r."planVersionId" = v."id" WHERE v."tenantId" = p."tenantId" AND v."siteId" = p."id" LIMIT 1) one) AS "planAhead",
      EXISTS (SELECT 1 FROM "MeasurementProfile" m JOIN "SalesOrderLine" r ON r."tenantId" = m."tenantId" AND r."measurementProfileId" = m."id" WHERE r."companyId" = a.company) AS "riders",
      (EXISTS (SELECT 1 FROM "WorkOrderKit" r JOIN "WorkOrder" w ON w."tenantId" = r."tenantId" AND w."id" = r."workOrderId" WHERE w."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "TransferOrder" r WHERE r."companyId" = a.company)) AS "giveOut",
      (EXISTS (SELECT 1 FROM "SampleRound" r WHERE r."companyId" = a.company)
        OR EXISTS (SELECT 1 FROM "Project" r WHERE r."companyId" = a.company)) AS "samples"
    FROM asked a`
  return new Set(PARTS.filter((part) => row?.[part] === true))
}

const CHOICE = { part: true, chosen: true, version: true, updatedAt: true, updatedById: true } as const
const choicesOf = (db: Db, companyId: string) => db.companyPart.findMany({ where: { companyId }, select: CHOICE })

/** The parts that are on for a company. */
export async function partsOn(db: Db, companyId: string): Promise<readonly Part[]> {
  const chosen = new Map((await choicesOf(db, companyId)).map((row) => [row.part, row.chosen]))
  // Every part chosen: the records are not asked.
  const inUse = PARTS.every((part) => (chosen.get(part) ?? null) !== null) ? new Set<Part>() : await inUseOf(db, companyId)
  return PARTS.filter((part) => isPartOn(chosen.get(part), inUse.has(part)))
}

/**
 * How much work of a part is not finished yet: jobs at another workshop, cut orders, sample rounds and projects, corrective actions, goods on
 * the way to another site. Whoever switches the part off reads it, so no work goes out of sight unsaid.
 */
async function openOf(db: Db, companyId: string, part: Part): Promise<number> {
  const own = { companyId }
  if (part === 'outsideWork') return db.subcontractOrder.count({ where: { ...own, status: { notIn: ['CLOSED', 'CANCELLED'] } } })
  if (part === 'cuttingRoom') return db.cutOrder.count({ where: { ...own, status: { notIn: ['RECONCILED', 'CANCELLED'] } } })
  if (part === 'samples') return (await db.sampleRound.count({ where: { ...own, stage: { notIn: ['DECIDED', 'CANCELLED'] } } })) + (await db.project.count({ where: { ...own, status: { not: 'CLOSED' } } }))
  if (part === 'fullQuality') return db.capa.count({ where: { ...own, status: { notIn: ['CLOSED', 'CANCELLED'] } } })
  if (part === 'giveOut') return db.transferOrder.count({ where: { ...own, status: { notIn: ['RECEIVED', 'CANCELLED'] } } })
  return 0
}

async function viewOf(db: Db, companyId: string, only?: Part): Promise<PartView[]> {
  const rows = new Map((await choicesOf(db, companyId)).map((row) => [row.part, row]))
  const people = [...new Set([...rows.values()].flatMap((row) => (row.updatedById ? [row.updatedById] : [])))]
  const names = new Map(people.length === 0 ? [] : (await db.user.findMany({ where: { id: { in: people } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const inUse = await inUseOf(db, companyId)
  const views: PartView[] = []
  for (const part of only ? [only] : PARTS) {
    const row = rows.get(part)
    const name = row?.updatedById ? names.get(row.updatedById) : undefined
    views.push({
      part,
      on: isPartOn(row?.chosen, inUse.has(part)),
      inUse: inUse.has(part),
      open: row?.chosen === false && inUse.has(part) ? await openOf(db, companyId, part) : 0,
      chosen: row?.chosen ?? null,
      version: row?.version ?? 0,
      changedAt: row ? toUtcIso(row.updatedAt) : null,
      changedBy: row?.updatedById && name ? { id: row.updatedById, name } : null,
    })
  }
  return views
}

/** The company, when the caller may see it (else 404), and whether they may change it. */
async function companyFor(caller: CommandCaller, companyId: string): Promise<boolean> {
  const actor = actorOf(officeContextOf(caller))
  const row = isUuid(companyId) && can(actor, COMPANIES_VIEW, { companyId }) ? await caller.withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { id: true } })) : null
  if (!row) throw new NotFoundError('Company not found.')
  return can(actor, COMPANIES_MANAGE, { companyId })
}

export async function partsOf(caller: CommandCaller, companyId: string): Promise<{ parts: PartView[]; mayChange: boolean }> {
  const mayChange = await companyFor(caller, companyId)
  return { parts: await caller.withClient((client) => viewOf(client, companyId)), mayChange }
}

/** One choice. The same again changes nothing (its trail says so). The answer says what was chosen before: sent back, it is the Undo. */
export async function choosePart(caller: CommandCaller, companyId: string, part: Part, body: ChoosePartBody, idempotencyKey?: string): Promise<{ part: PartView; before: boolean | null }> {
  if (!(await companyFor(caller, companyId))) throw new ForbiddenError()
  const context = officeContextOf(caller)
  const by = 'actorId' in context ? context.actorId : null
  const { result } = await command(caller, { name: 'org.choosePart', idempotencyKey, input: { companyId, part, ...body } }, async (tools) => {
    const { tx, now } = tools
    // Two people at the same part take turns; the second one's version is old.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.company-part', ${companyId}::uuid, ${part}::text), 0))`
    const row = await tx.companyPart.findFirst({ where: { companyId, part }, select: { id: true, chosen: true, version: true } })
    if ((row?.version ?? 0) !== body.version) throw new StaleVersionError('CompanyPart', row?.id ?? companyId, row?.version ?? 0, body.version)
    const before = row?.chosen ?? null
    if (before !== body.on) {
      const id = row?.id ?? newId()
      if (row) await tx.companyPart.update({ where: { id }, data: { chosen: body.on, version: { increment: 1 }, updatedAt: now, updatedById: by }, select: { id: true } })
      else await tx.companyPart.create({ data: { id, companyId, part, chosen: body.on, createdAt: now, updatedAt: now, createdById: by, updatedById: by }, select: { id: true } })
      tools.audit({ recordType: 'CompanyPart', recordId: id, companyId, before: { part, chosen: before }, after: { part, chosen: body.on } })
    } else tools.audit({ action: 'org.choosePart.unchanged', recordType: 'CompanyPart', recordId: row?.id ?? companyId, companyId, after: { part, chosen: before, unchanged: true } })
    return { part: (await viewOf(tx, companyId, part))[0]!, before }
  })
  return result
}
