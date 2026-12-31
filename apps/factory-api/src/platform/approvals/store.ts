import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { APPROVALS_DECIDE, APPROVALS_VIEW } from '@nexus/factory-domain/approvals/permissions'
import { mayBeAlone } from '@nexus/factory-domain/approvals/alone'
import { askersOf, isOwnRequest, type ApprovalField } from '@nexus/factory-domain/approvals/rules'
import { GRAINS, grainPermission, isGrain, type Grain } from '@nexus/factory-domain/auth/grains/grains'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { ForbiddenError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { can, holds, scopeWhere, type Actor, type Permission, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { heldRoles, liveAssignment } from '../auth/roles/access'
import { kindOf, registeredKinds } from './kinds'
import { workOrderWhere } from '../../modules/production/work-orders/scope' // B-PR-10

/**
 * The approval engine's reads (B-W2b-282): who sees which request, who may decide it, the names the screens show. A request
 * is seen by the person who asked (or wrote) it, by its approver (the person named, or the holders of the role named over
 * its company and site), and by whoever may see its subject (its kind's view permission over its company and site); always
 * behind approvals.view. It is decided only by its approver who also holds approvals.decide there, and never by whoever
 * asked or wrote it, nor the office account of the floor worker who asked (Owner answer Q3 = A, the Owner included).
 */

export type Reader = FactoryClient | CommandTx

export const TASK_SCOPE: ScopeColumns = { company: 'companyId', site: { field: 'siteId', nullable: true } }
export const RULE_SCOPE: ScopeColumns = { company: { field: 'companyId', nullable: true } }

export function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** A live office role assignment of a person, as the approver rule reads it. */
export interface HeldApproverRole {
  readonly roleId: string
  readonly allCompanies: boolean
  readonly companyIds: readonly string[]
  readonly siteIds: readonly string[]
}

export async function approverRolesOf(db: Reader, userId: string, now: Date): Promise<HeldApproverRole[]> {
  return (await heldRoles(db, userId, now)).map((held) => ({ roleId: held.roleId, allCompanies: held.scope.allCompanies, companyIds: held.scope.companyIds, siteIds: held.scope.siteIds }))
}

/** Whether a held role reaches a request's company and site. */
export const roleReaches = (held: HeldApproverRole, place: { readonly companyId: string; readonly siteId: string | null }): boolean =>
  (held.allCompanies || held.companyIds.includes(place.companyId)) && (held.siteIds.length === 0 || place.siteId === null || held.siteIds.includes(place.siteId))

function roleClauses(roles: readonly HeldApproverRole[]): Prisma.ApprovalTaskWhereInput[] {
  return roles.map((held) => ({
    AND: [
      { approverRoleId: held.roleId },
      held.allCompanies ? {} : { companyId: { in: [...held.companyIds] } },
      held.siteIds.length === 0 ? {} : { OR: [{ siteId: null }, { siteId: { in: [...held.siteIds] } }] },
    ],
  }))
}

/** The requests addressed to the person: by name, or to a role they hold over the request's company and site. */
export function addressedTo(userId: string, roles: readonly HeldApproverRole[]): Prisma.ApprovalTaskWhereInput {
  return { OR: [{ approverUserId: userId }, ...roleClauses(roles)] }
}

/** The requests the person asked or wrote. */
export const askedBy = (userId: string): Prisma.ApprovalTaskWhereInput => ({ OR: [{ requestedById: userId }, { createdById: userId }] })

/** Every request the reader may see (approvals.view held; the route checked it). */
export function visibleTasks(actor: Actor, userId: string, roles: readonly HeldApproverRole[]): Prisma.ApprovalTaskWhereInput {
  if (!holds(actor, APPROVALS_VIEW)) return { id: { in: [] } }
  const kinds = registeredKinds().filter((kind) => holds(actor, kind.view))
  return {
    AND: [
      scopeWhere(actor, APPROVALS_VIEW, TASK_SCOPE) as Prisma.ApprovalTaskWhereInput,
      { OR: [askedBy(userId), addressedTo(userId, roles), ...kinds.map((kind) => ({ AND: [{ kind: kind.kind }, scopeWhere(actor, kind.view, TASK_SCOPE) as Prisma.ApprovalTaskWhereInput] }))] },
    ],
  }
}

// ── B-PR-10 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * B-PR-10 (the brand wall; Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand"): a
 * request's subject may be a customer's — a sales order is its customer's, an ask-to-buy for a work order is that work order's
 * customer's. A person limited to some customers sees requests on the subjects of its customers only (a supplier's subject
 * names no customer and stays); the production unit is not filtered (`{}`).
 */
export async function customerWall(db: Reader, actor: Actor): Promise<Prisma.ApprovalTaskWhereInput> {
  const subjects = await customerSubjects(db, actor)
  if (!subjects) return {}
  const { reached, hidden } = subjects
  const wall: Prisma.ApprovalTaskWhereInput = { OR: [{ recordType: { notIn: Object.keys(reached) } }, ...Object.entries(reached).map(([recordType, recordIds]) => ({ recordType, recordId: { in: recordIds } }))] }
  const named = Object.entries(hidden).filter(([, recordIds]) => recordIds.length > 0)
  return named.length === 0 ? wall : { AND: [wall, { NOT: { OR: named.map(([recordType, recordIds]) => ({ recordType, recordId: { in: recordIds } })) } }] }
}

/** The same wall for ONE subject: its approval history opens to whom the inbox would show a request on it (./history/registry.ts). */
export async function reachesSubject(db: Reader, actor: Actor, recordType: string, recordId: string): Promise<boolean> {
  const subjects = await customerSubjects(db, actor, recordId)
  if (!subjects) return true
  const own = Object.hasOwn(subjects.reached, recordType) ? subjects.reached[recordType]! : null
  return own ? own.includes(recordId) : !(subjects.hidden[recordType] ?? []).includes(recordId)
}

/** The subjects that name a customer: `reached`, all this person may see of a type; `hidden`, those of a type they may not. null: every customer. `only`: that one record. */
async function customerSubjects(db: Reader, actor: Actor, only?: string): Promise<{ readonly reached: Readonly<Record<string, string[]>>; readonly hidden: Readonly<Record<string, string[]>> } | null> {
  const work = workOrderWhere(actor, APPROVALS_VIEW)
  if (Object.keys(work).length === 0) return null
  const one = only === undefined ? {} : { id: only }
  const ofParty = { company: 'companyId', party: 'partyId' } as const
  const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id)
  // The subjects that are a customer's, of the customers the person reaches (one query each; a person limited to some customers
  // reaches few): a sales order, a quote's version, a credit check and a return line are their customer's, a private-label style
  // its brand's, an ask-to-buy and a substitute their work order's customer's (an ask-to-buy of no work order: no customer).
  const reached: Record<string, string[]> = {
    SalesOrder: ids(await db.salesOrder.findMany({ where: { AND: [one, scopeWhere(actor, APPROVALS_VIEW, ofParty) as Prisma.SalesOrderWhereInput] }, select: { id: true } })),
    QuoteVersion: ids(await db.quoteVersion.findMany({ where: { AND: [one, scopeWhere(actor, APPROVALS_VIEW, { party: 'partyId' }) as Prisma.QuoteVersionWhereInput] }, select: { id: true } })),
    CreditCheck: ids(await db.creditCheck.findMany({ where: { AND: [one, scopeWhere(actor, APPROVALS_VIEW, { party: 'partyId' }) as Prisma.CreditCheckWhereInput] }, select: { id: true } })),
    Style: ids(await db.style.findMany({ where: { AND: [one, scopeWhere(actor, APPROVALS_VIEW, { party: { field: 'brandPartyId', nullable: true } }) as Prisma.StyleWhereInput] }, select: { id: true } })),
    PurchaseRequest: ids(await db.purchaseRequest.findMany({ where: { ...one, OR: [{ workOrderId: null }, { workOrder: { is: work } }] }, select: { id: true } })),
    // A return's line is its customer's; a substitute its work order's customer's.
    ReturnLine: ids(await db.returnLine.findMany({ where: { AND: [one, scopeWhere(actor, APPROVALS_VIEW, { party: 'partyId' }) as Prisma.ReturnLineWhereInput] }, select: { id: true } })),
    MaterialSubstitution: ids(await db.materialSubstitution.findMany({ where: { ...one, workOrder: { is: work } }, select: { id: true } })),
    // B-PR-38: a decision for a customer (BRAND_OVERRIDE) is about that customer's own approval request.
    ApprovalRequest: ids(await db.approvalRequest.findMany({ where: { AND: [one, scopeWhere(actor, APPROVALS_VIEW, ofParty) as Prisma.ApprovalRequestWhereInput] }, select: { id: true } })),
  }
  // ── fix-pr-3 ──
  // A customer may also be a supplier (a brand that supplies its own branded parts: the seeds' PO2 to P1). A request on what we
  // buy from it, on what it delivered, or on its bank details names that customer (the row's label and summary carry its name),
  // and a cost sheet names its style's brand: such requests are hidden from a person who does not reach that customer. A
  // plain supplier's stay, as above; the brand-wall sweep (B-PR-10) found GET /approvals/tasks naming A's legal name and PO.
  const reachedParties = scopeWhere(actor, APPROVALS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput
  if (Object.keys(reachedParties).length === 0) return { reached, hidden: {} } // every customer (a grant limited by company or site only)
  const others = ids(await db.party.findMany({ where: { AND: [{ roles: { hasSome: ['CUSTOMER', 'BRAND'] } }, { NOT: reachedParties }] }, select: { id: true } }))
  if (others.length === 0) return { reached, hidden: {} }
  const hidden: Record<string, string[]> = {
    StockAdjustment: await adjustmentsOf(db, others, only),
    PurchaseOrder: ids(await db.purchaseOrder.findMany({ where: { ...one, partyId: { in: others } }, select: { id: true } })),
    GoodsReceiptLine: ids(await db.goodsReceiptLine.findMany({ where: { ...one, receipt: { is: { supplierId: { in: others } } } }, select: { id: true } })),
    SupplierBankAccount: ids(await db.supplierBankAccount.findMany({ where: { ...one, partyId: { in: others } }, select: { id: true } })),
    CostSheet: ids(await db.costSheet.findMany({ where: { ...one, style: { is: { brandPartyId: { in: others } } } }, select: { id: true } })),
  }
  return { reached, hidden }
  // ── end fix-pr-3 ──
}

/** The adjustments of stock that is one of these customers': the finished goods of its own style, a lot it gave. By the request's own item; `only`: a posted one too, by its move. */
async function adjustmentsOf(db: Reader, parties: readonly string[], only: string | undefined): Promise<string[]> {
  const one = only ?? null
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH asked AS (
      SELECT t."tenantId", t."recordId" AS id, c->'to'->>'itemId' AS item, c->'to'->>'lotId' AS lot
        FROM "ApprovalTask" t CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t."preview"->'changes') = 'array' THEN t."preview"->'changes' ELSE '[]'::jsonb END) c
       WHERE t."recordType" = 'StockAdjustment' AND c->>'field' = 'adjustment' AND (${one}::uuid IS NULL OR t."recordId" = ${one}::uuid)
      UNION ALL
      SELECT m."tenantId", m."id", m."itemId"::text, m."lotId"::text FROM "StockMove" m WHERE m."id" = ${one}::uuid)
    SELECT DISTINCT a.id::text AS id
      FROM asked a
      LEFT JOIN "Item" i ON i."tenantId" = a."tenantId" AND i."id"::text = a.item
      LEFT JOIN "Variant" v ON v."tenantId" = i."tenantId" AND v."id" = i."variantId"
      LEFT JOIN "Colourway" w ON w."tenantId" = v."tenantId" AND w."id" = v."colourwayId"
      LEFT JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
      LEFT JOIN "Lot" l ON l."tenantId" = a."tenantId" AND l."id"::text = a.lot
     WHERE s."brandPartyId" = ANY(${[...parties]}::uuid[]) OR l."ownerPartyId" = ANY(${[...parties]}::uuid[])`
  return rows.map((row) => row.id)
}
// ── end B-PR-10 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The requests that wait for the reader's yes: pending, addressed to them, not their own, and theirs to decide there. */
export function waitingFor(actor: Actor, userId: string, roles: readonly HeldApproverRole[]): Prisma.ApprovalTaskWhereInput {
  if (!holds(actor, APPROVALS_DECIDE)) return { id: { in: [] } }
  return {
    AND: [
      { status: 'PENDING' },
      addressedTo(userId, roles),
      { NOT: askedBy(userId) },
      scopeWhere(actor, APPROVALS_DECIDE, TASK_SCOPE) as Prisma.ApprovalTaskWhereInput,
    ],
  }
}

export const TASK_COLUMNS = {
  id: true,
  kind: true,
  recordType: true,
  recordId: true,
  companyId: true,
  siteId: true,
  ruleIds: true,
  summary: true,
  preview: true,
  fingerprint: true,
  requestedById: true,
  requestedByWorkerId: true,
  requestedAt: true,
  approverRoleId: true,
  approverUserId: true,
  signatureMeaning: true,
  requireStepUp: true,
  dueAt: true,
  status: true,
  decidedAt: true,
  decidedById: true,
  decidedAlone: true,
  comment: true,
  rejectReasonCode: true,
  rejectReason: true,
  stepUpAt: true,
  withdrawnAt: true,
  withdrawnById: true,
  staleAt: true,
  version: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.ApprovalTaskSelect
export type TaskRow = Prisma.ApprovalTaskGetPayload<{ select: typeof TASK_COLUMNS }>

/** The office account of the floor worker who asked, if any. */
export async function workerUserOf(db: Reader, task: Pick<TaskRow, 'requestedByWorkerId'>): Promise<string | null> {
  if (!task.requestedByWorkerId) return null
  return (await db.worker.findUnique({ where: { id: task.requestedByWorkerId }, select: { userId: true } }))?.userId ?? null
}

/** The people a request names as having asked it (who never decide it). */
export async function askersOfTask(db: Reader, task: Pick<TaskRow, 'requestedById' | 'createdById' | 'requestedByWorkerId'>): Promise<string[]> {
  return askersOf(task, await workerUserOf(db, task))
}

/** Whether the reader is the request's approver: the person named, or a holder of the role named over its place. */
export const isApprover = (task: Pick<TaskRow, 'approverUserId' | 'approverRoleId' | 'companyId' | 'siteId'>, userId: string, roles: readonly HeldApproverRole[]): boolean =>
  task.approverUserId !== null ? task.approverUserId === userId : roles.some((held) => held.roleId === task.approverRoleId && roleReaches(held, task))

export type DecideCheck = { readonly allowed: true; /** It is their own ask, and nobody else in the company could say the yes (./alone.ts). */ readonly alone?: true } | { readonly allowed: false; readonly code: 'NOT_PENDING' | 'OWN_REQUEST' | 'NOT_APPROVER' }

const NOWHERE: ReadonlyMap<string, number> = new Map()
/** Whether the reader may decide the request now (the database holds the same rule for every login). */
export function decideCheck(
  context: OfficeContext,
  task: Pick<TaskRow, 'status' | 'approverUserId' | 'approverRoleId' | 'companyId' | 'siteId'> & Partial<Pick<TaskRow, 'kind'>>,
  askers: readonly string[],
  roles: readonly HeldApproverRole[],
  /** The companies in which this person may say yes to their own ask, each with the list of doors it said yes to. */
  aloneIn: ReadonlyMap<string, number> = NOWHERE,
): DecideCheck {
  if (task.status !== 'PENDING') return { allowed: false, code: 'NOT_PENDING' }
  const own = isOwnRequest(askers, context.actorId)
  if (own && !(task.kind !== undefined && mayBeAlone(task.kind, aloneIn.get(task.companyId) ?? 0))) return { allowed: false, code: 'OWN_REQUEST' }
  // Alone, their request waits for nobody, whatever role it names: no other person of the company could say the yes.
  const addressed = isApprover(task, context.actorId, roles) || (own && task.approverUserId === null)
  if (!addressed || !can(actorOf(context), APPROVALS_DECIDE, { companyId: task.companyId, siteId: task.siteId })) return { allowed: false, code: 'NOT_APPROVER' }
  return own ? { allowed: true, alone: true } : { allowed: true }
}

/**
 * What a request is about, for the wall between customers: its record; its customer, while the record is not made yet; null: no record at all
 * (a rule by itself). Who is kept to other customers is not one of the people who may say yes: they could not open it.
 */
export type RequestAbout = { readonly recordType: string; readonly recordId: string } | { readonly partyId: string } | null

const reachesAbout = async (db: Reader, actor: Actor, companyId: string | null, about: RequestAbout): Promise<boolean> =>
  about === null || ('partyId' in about ? can(actor, APPROVALS_VIEW, { companyId, partyId: about.partyId }) : await reachesSubject(db, actor, about.recordType, about.recordId))

/** Whether a person (their live office roles, two-factor taken as proved) holds the permission over a place, and reaches what it is about. */
export async function personMay(db: Reader, tenantId: string, userId: string, permission: Permission, place: { readonly companyId: string | null; readonly siteId?: string | null }, now: Date, about: RequestAbout): Promise<boolean> {
  const actor: Actor = { audience: 'office', tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(db, userId, now), true) }
  if (!(await reachesAbout(db, actor, place.companyId, about))) return false
  if (place.companyId === null) return actor.grants.some((grant) => grant.companies === 'all' && grant.permissions.includes(permission))
  return can(actor, permission, { companyId: place.companyId, siteId: place.siteId ?? null })
}

const MAX_DECIDERS = 50

/**
 * Who may decide a request (design "Why is this mine?": "who else can decide"; the held Approve's "Lucia or Marco can
 * approve it"): the person named, or the active office holders of the role named whose assignment reaches the place, who
 * hold approvals.decide there and reach the customer it is about (`about`), never one who asked it. At most 50, by name.
 */
export async function decidersOf(
  db: Reader,
  tenantId: string,
  approver: { readonly approverRoleId: string | null; readonly approverUserId: string | null },
  place: { readonly companyId: string; readonly siteId: string | null },
  askers: readonly string[],
  now: Date,
  about: RequestAbout,
): Promise<Array<{ id: string; name: string }>> {
  let candidates: string[]
  if (approver.approverUserId) candidates = [approver.approverUserId]
  else if (approver.approverRoleId) {
    const rows = await db.roleAssignment.findMany({
      where: { roleId: approver.approverRoleId, ...liveAssignment(now), role: { audience: 'OFFICE' }, user: { status: 'ACTIVE', audience: 'OFFICE' } },
      orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { userId: true, allCompanies: true, companyIds: true, siteIds: true },
    })
    candidates = [...new Set(rows.filter((row) => roleReaches({ roleId: approver.approverRoleId!, ...row }, place)).map((row) => row.userId))]
  } else candidates = []
  const people: string[] = []
  for (const userId of candidates.filter((id) => !askers.includes(id))) {
    if (people.length >= MAX_DECIDERS) break
    if (await personMay(db, tenantId, userId, APPROVALS_DECIDE, place, now, about)) people.push(userId)
  }
  const users = people.length ? await db.user.findMany({ where: { id: { in: people }, status: 'ACTIVE' }, select: { id: true, displayName: true } }) : []
  return users.map((user) => ({ id: user.id, name: user.displayName })).sort((a, b) => a.name.localeCompare(b.name, 'it') || (a.id < b.id ? -1 : 1))
}

/** Display names of office users by id. */
export async function peopleNames(db: Reader, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => typeof id === 'string'))]
  if (wanted.length === 0) return new Map()
  return new Map((await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
}

export async function roleNames(db: Reader, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => typeof id === 'string'))]
  if (wanted.length === 0) return new Map()
  return new Map((await db.role.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })).map((role) => [role.id, role.name]))
}

/** The grains the reader holds. */
export const grainsOf = (actor: Actor): ReadonlySet<Grain> => new Set(GRAINS.filter((grain) => holds(actor, grainPermission(grain))))

/** A money fact's grain the reader lacks (its value, and a rule's threshold on it, stay hidden). */
export const heldGrain = (grain: unknown, grains: ReadonlySet<Grain>): boolean => isGrain(grain) && !grains.has(grain)

/** The facts of a kind whose values the reader may not see. */
export function hiddenFieldsOf(fields: readonly ApprovalField[], grains: ReadonlySet<Grain>): Set<string> {
  return new Set(fields.filter((field) => heldGrain(field.grain, grains)).map((field) => field.id))
}

/** A kind's fields, or none for a kind nobody registered. */
export const fieldsOfKind = (kind: string): readonly ApprovalField[] => kindOf(kind)?.fields ?? []
