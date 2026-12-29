import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed, type CoreSeed } from '../seed/_core'
import { seed as seedAccounting } from '../seed/accounting'
import { seed as seedAgreedPrices } from '../seed/agreed-prices' // owr-b-1 DB-B
import { seed as seedAlerts } from '../seed/alerts'
import { seed as seedAndon } from '../seed/andon'
import { seed as seedApprovals } from '../seed/approvals'
import { seed as seedAudit } from '../seed/audit'
import { seed as seedAuth } from '../seed/auth'
import { seed as seedBrandProduction } from '../seed/brand-production' // B-PR-15
import { seed as seedBrandBook } from '../seed/brand-book' // owr-b-1 DB-B (D10)
import { seed as seedBank } from '../seed/bank'
import { seed as seedBuyingDepth } from '../seed/buying-depth'
import { seed as seedCalendar } from '../seed/calendar'
import { seed as seedCapa } from '../seed/capa'
import { seed as seedCarriers } from '../seed/carriers'
import { seed as seedChanges } from '../seed/changes'
import { seed as seedCollab } from '../seed/collab'
import { seed as seedCompliance } from '../seed/compliance'
import { seed as seedComplianceRules } from '../seed/compliance-rules'
import { seed as seedCostActuals } from '../seed/cost-actuals'
import { seed as seedCostSheets } from '../seed/cost-sheets'
import { seed as seedCosting } from '../seed/costing'
import { seed as seedCustoms } from '../seed/customs'
import { seed as seedCutting } from '../seed/cutting'
import { seed as seedEmail } from '../seed/email'
import { seed as seedEmailIn } from '../seed/email-in'
import { seed as seedFiles } from '../seed/files'
import { seed as seedFilesDepth } from '../seed/files-depth'
import { seed as seedFloorAuth } from '../seed/floor-auth'
import { seed as seedFloorSync } from '../seed/floor-sync'
import { seed as seedFollowupsQualityMoney } from '../seed/followups-quality-money'
import { seed as seedHealth } from '../seed/health'
import { seed as seedHolds } from '../seed/holds'
import { seed as seedImports } from '../seed/imports'
import { seed as seedInsights } from '../seed/insights'
import { seed as seedInsightsDepth } from '../seed/insights-depth'
import { seed as seedInspectionPlans } from '../seed/inspection-plans'
import { seed as seedInstructions } from '../seed/instructions'
import { seed as seedIntegration } from '../seed/integration'
import { seed as seedInventory } from '../seed/inventory'
import { seed as seedLabour } from '../seed/labour'
import { seed as seedLeather } from '../seed/leather'
import { seed as seedLinks } from '../seed/links'
import { seed as seedLinksDepth } from '../seed/links-depth'
import { seed as seedMoney } from '../seed/money'
import { seed as seedMtmOffice } from '../seed/mtm-office'
import { seed as seedNotifyDepth } from '../seed/notify-depth'
import { seed as seedNumbering } from '../seed/numbering'
import { seed as seedNumberingBlocks } from '../seed/numbering-blocks'
import { seed as seedOps } from '../seed/ops'
import { seed as seedOptions } from '../seed/options'
import { seed as seedOrderApply } from '../seed/order-apply' // B-SA-005
import { seed as seedOutbox } from '../seed/outbox'
import { seed as seedPacking } from '../seed/packing'
import { seed as seedParties } from '../seed/parties'
import { seed as seedPay } from '../seed/pay'
import { seed as seedPlanning } from '../seed/planning'
import { seed as seedPlanningDepth } from '../seed/planning-depth'
import { seed as seedPlant } from '../seed/plant'
import { seed as seedPlantCare } from '../seed/plantcare'
import { seed as seedPortalAuth } from '../seed/portal-auth'
import { seed as seedPortalFollowups } from '../seed/portal-followups'
import { seed as seedPortalFrame } from '../seed/portal-frame'
import { seed as seedPortalSales } from '../seed/portal-sales'
import { seed as seedPortalSupply } from '../seed/portal-supply'
import { seed as seedPpeTexts } from '../seed/ppe-texts'
import { seed as seedSafety } from '../seed/safety'
import { seed as seedPeople } from '../seed/people'
import { seed as seedPricing } from '../seed/pricing'
import { seed as seedPrint } from '../seed/print'
import { seed as seedPrivacy } from '../seed/privacy'
import { seed as seedPrivacyOps } from '../seed/privacy-ops'
import { seed as seedProduct } from '../seed/product'
import { seed as seedProduction } from '../seed/production'
import { seed as seedProjects } from '../seed/projects' // B-TH-065
import { seed as seedQuality } from '../seed/quality'
import { seed as seedQualityLab } from '../seed/quality-lab'
import { seed as seedReturns } from '../seed/returns'
import { seed as seedReasons } from '../seed/reasons'
import { seed as seedRecall } from '../seed/recall'
import { seed as seedReceivables } from '../seed/receivables'
import { seed as seedRoles } from '../seed/roles'
import { seed as seedSales } from '../seed/sales'
import { seed as seedSalesIntake } from '../seed/sales-intake'
import { seed as seedSalesPricing } from '../seed/sales-pricing'
import { seed as seedSalesOrdersDepth } from '../seed/sales-orders-depth'
import { seed as seedSamples } from '../seed/samples'
import { seed as seedSchedule } from '../seed/schedule'
import { seed as seedSearch } from '../seed/search'
import { seed as seedSecurity } from '../seed/security'
import { seed as seedService } from '../seed/service'
import { seed as seedShipping } from '../seed/shipping'
import { seed as seedSizesDepth } from '../seed/sizes-depth'
import { seed as seedSkills } from '../seed/skills'
import { seed as seedSourcing } from '../seed/sourcing'
import { seed as seedStylesDepth } from '../seed/styles-depth'
import { seed as seedSubcontract } from '../seed/subcontract'
import { seed as seedSubcontractReceipts } from '../seed/subcontract-receipts'
import { seed as seedSubstances } from '../seed/substances'
import { seed as seedSuppliersDepth } from '../seed/suppliers-depth'
import { seed as seedSupply } from '../seed/supply'
import { seed as seedTax } from '../seed/tax'
import { seed as seedTechfiles } from '../seed/techfiles'
import { seed as seedThreads } from '../seed/threads'
import { seed as seedThreadReads } from '../seed/thread-reads' // B-TH-023
import { seed as seedThreadsLater } from '../seed/threads-later' // B-TH-090
import { seed as seedTime } from '../seed/time'
import { seed as seedViews } from '../seed/views'
import { seed as seedConfig } from '../seed/w2b6-config'
import { seed as seedWarehouseDepth } from '../seed/warehouse-depth'
import { seed as seedFollowupsPlatformW2b } from '../seed/w2b-followups-platform'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { classifiedModels } from './ownership'
import { PLATFORM_ROLE, POLICY_KEYS, RUNTIME_LOGIN, RUNTIME_ROLES, WALL, type PolicyKeyName, type RuntimeRole } from './roles'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { SECOND_BRAND_TABLES, seedSecondBrand, type SecondBrand } from './testing/second-brand' // B-TH-001
import { seedHeldMail } from './testing/held-mail' // B-TH-038
import { seedCustomerPage } from './testing/customer-page' // B-CP-005
import { seedOrderMoney } from './testing/order-money' // B-OM-019
import { seedReturnsGrid } from './testing/returns-grid' // s4 returns grid
import { seedLineAsks } from './testing/line-asks' // s2-lines-tabs
import { seedOrderFiles } from './testing/order-files' // B-OF-030
import { seedOrderWorkflow } from './testing/order-workflow' // owb-b1
import { seedFloorBaskets } from './testing/floor-baskets' // owb-fl0
import { seedTeamDay } from './testing/team-day' // owb-fl-lm4
import { seedHoldPass } from './testing/hold-pass' // owr-s5-c15 (#2671)
import { seedSalesOrderStepSet } from './testing/sales-order-step-set' // N16 (s3-steps)
import { seedSalesOrderSeen } from './testing/sales-order-seen' // N15 (s3-page)
import { seedOrderStructures } from './testing/order-structures' // owb-ssw
import { seedProductRoutes } from './testing/product-routes' // owb-pd2w
import { seedOwrChatRest } from './testing/owr-chat-rest' // owr-b-1 DB-A
import { seedMeasurementPage } from './testing/measurement-page' // owr-s3-11 (owr-s3-6's table)
import { seedEmployeeDepartments } from './testing/employee-departments' // owr-s3-fin3
import { seedEmployeePastStays } from './testing/employee-past-stays'
import { seedChatFloorBridge } from './testing/chat-floor-bridge' // session 5 (Owner round 2026-12-17) N23/N24
import { seedBasketTrack } from './testing/basket-track' // session 5 (Owner round 2026-12-17) N26
import { seedDesignerShare } from './testing/designer-share' // session 6 (Owner round 2026-12-17) N22
import { seedDesignerContact } from './testing/designer-contact' // a factory designer's contact with a customer
import { seedPackages } from './testing/packages' // packages a customer asks for
import { seedFirstPiece } from './testing/first-piece' // one piece of an order, made before the rest
import { seedWarehouseParts } from './testing/warehouse-parts' // pieces that left our warehouse on their own
import { PHONE_ALARM_FREE, seedPhoneAlarm } from './testing/phone-alarm' // the alarm on a phone that sleeps
import { seedBasketsPressesAnswers, type BasketsPressesAnswersFixture } from './testing/baskets-presses-answers' // a basket in a carton, a money press, a company's part, a portal answer
import { seedChatWaitsOks } from './testing/chat-waits-oks' // messages of a chat that wait, and the OK under a message
import { seedDoorNotes } from './testing/door-notes' // notes written at the door
import { loadOwnership, loadSchema } from './tools'

/**
 * The generated isolation tests (plan A1 §6.7): for EVERY classified table and EVERY runtime role, on a database built
 * from the migrations and seeded twice (tenant A and tenant B, two sites each, one portal party each), through the
 * real login, the audited pool and the scoped client:
 *   - a role with select sees exactly the rows inside its scope (tenant, and site or party where it is scoped by them,
 *     and only the listed values of a column where it has onlyValues), and rows outside it exist, so the wall is really
 *     tested;
 *   - it cannot read a hidden column, and Prisma's default select (every column) fails loudly;
 *   - a role with insert cannot insert a row outside its scope (the control insert inside it works; the copied row
 *     gets a new id, and its unique text and number columns new values);
 *   - a role with update changes no row outside its scope and cannot move a row out of it (the control works);
 *   - a role with delete deletes no row outside its scope;
 *   - every privilege the classification does not grant is refused.
 * The cases come from ownership/*.json and the schema: a new model gets its tests without a new line here.
 */

const classified = classifiedModels(loadSchema(), loadOwnership())
const DENIED = /permission denied/
const RLS = /row-level security/

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let b: CoreSeed
/** Tenant A's portal party: the audit seed writes its partner rows for it, the parties seed its Party row (P1). */
let partyId: string
/** B-TH-001: a second brand of tenant A with partner rows of its own (testing/second-brand.ts). */
let second: SecondBrand
/** Tenant A's rows of the four tables of testing/baskets-presses-answers.ts. */
let carton: BasketsPressesAnswersFixture

/** Tenant A's scope for each role; the floor device sits on A's first site. */
function scopeOf(role: RuntimeRole): FactoryScope {
  const base = { tenantId: a.tenantId, actorId: a.actorId }
  if (role === 'factory_runtime') return { audience: 'office', ...base }
  if (role === 'factory_floor_runtime') return { audience: 'floor', ...base, siteId: a.sites[0]!.id }
  if (role === 'factory_partner_runtime') return { audience: 'partner', ...base, partyId }
  return { audience: 'platform' }
}
const keyValue = (key: PolicyKeyName): string => ({ tenant: a.tenantId, site: a.sites[0]!.id, party: partyId })[key]

const as = <T>(role: RuntimeRole, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scopeOf(role), work)
const query = (role: RuntimeRole, sql: string, ...values: unknown[]) => as(role, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...values))
const execute = (role: RuntimeRole, sql: string, ...values: unknown[]) => as(role, (client) => client.$executeRawUnsafe(sql, ...values))
const admin = async (sql: string, values: unknown[] = []) => (await db.admin.query(sql, values)).rows as Record<string, unknown>[]
/**
 * Removes a row the test inserted. Append-only tables refuse DELETE for every login (their triggers), so the cleanup
 * runs with triggers off for its own transaction (session_replication_role, superuser only: the test admin).
 */
async function removeRow(table: string, pk: string, id: unknown): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(`DELETE FROM ${table} WHERE ${pk} = $1::uuid`, [id])
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}
/**
 * Tables whose own guard speaks before the wall does (a BEFORE trigger that refuses the row, or any second change of it, in words of its own):
 * the generated cases first see that the guard refuses, then, with the table's own triggers off for that one statement, that the wall ALONE
 * refuses it too (`on the wall`). The wall stays proven; nothing is left out.
 */
const GUARD_FIRST: ReadonlySet<string> = new Set(['ParcelBasket', 'MoneyPress', 'ApprovalAnswerHold', 'DoorNote'])
async function onTheWall<T>(table: string, work: () => Promise<T>): Promise<T> {
  await db.admin.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`)
  try {
    return await work()
  } finally {
    await db.admin.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`)
  }
}
// ---- owr-s5-c15 (#2671, …_production_floor_overrides_guards): a HoldPass is given only in an act that declared its kind's override
// code with a reason (factory_hold_pass_check asks factory_override_allows). So its generated insert declares it as the API's kit
// does (platform/overrides passChecks): factory_override_allow in the INSERT's own transaction — the same as(role, …) call, never at
// session or file level. Every other model's insert is the plain one. The insert outside the scope declares it too and is still
// refused by row-level security (the guard returns at once outside the scope: an override never opens a wall).
const HOLD_PASS_CODE: Record<string, string> = { QUALITY_HOLD: 'QUALITY_HOLD', PRODUCTION_HOLD: 'WORK_ORDER_ON_HOLD', FIRST_PIECE: 'FIRST_PIECE_PENDING' }
const OVERRIDE_NEEDED = /production: hold pass \S+ is given only in an act that passes [A-Z_]+ with a reason \(the override kit\)/
const overrideCodeOf = (model: string, copy: Record<string, unknown>): string | null => (model === 'HoldPass' ? (HOLD_PASS_CODE[String(copy.kind)] ?? null) : null)
const insertOverridden = (role: RuntimeRole, code: string, sql: string, row: string) =>
  as(role, (client) =>
    client.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT "factory_override_allow"(ARRAY[$1]::text[], $2) AS ok`, code, 'The basket goes on while quality looks (made-up).')
      return tx.$executeRawUnsafe(sql, row)
    }),
  )
// ---- end owr-s5-c15
// ---- B-CP-005 (customer page plan, schema wave "customer page 1/1"): a copy of a row whose unique key is made of ids only.
// A line holds one customer's price (OrderBrandPrice's unique line key), so the generated copy of the first row names another
// line of the same order that has none (testing/customer-page.ts leaves SEED-SO-0001's second line free); every other copy
// is taken as it is.
async function adjustCopy(model: string, copy: Record<string, unknown>): Promise<Record<string, unknown>> {
  // A coming back starts not taken back (the seeded one was): the copy is one that stands.
  if (model === 'EmployeePastStay') return { ...copy, takenBackAt: null, takenBackById: null }
  // A bank line put away: the same (one stands per line, and it starts standing).
  if (model === 'BankLineAside') return { ...copy, backAt: null, backById: null }
  // An arrival is taken back once: the copy takes back another one that still stands and that no line names.
  if (model === 'ReturnReceiptBack') {
    const [standing] = await admin(
      `SELECT r.id::text AS id, r."returnId"::text AS rma FROM "ReturnReceipt" r
        WHERE r."tenantId" = $1::uuid AND r."siteId" = $2::uuid
          AND NOT EXISTS (SELECT 1 FROM "ReturnReceiptBack" b WHERE b."receiptId" = r.id) AND NOT EXISTS (SELECT 1 FROM "ReturnLine" l WHERE l."receiptId" = r.id)
        ORDER BY r.id LIMIT 1`,
      [copy.tenantId, copy.siteId],
    )
    expect(standing, 'an arrival of the site that stands and that no line names (made in beforeAll)').toBeDefined()
    return { ...copy, returnId: standing!.rma, receiptId: standing!.id }
  }
  // ---- owr-b-1 DB-B (lane owr-, BASE schema wave 1, …_owr_book_prices_guards; seed/brand-book.ts, seed/agreed-prices.ts): what a
  // unique key or a guard keeps once moves in the copy (its text recordType is suffixed, its year moved a million years).
  // An order belongs to ONE customer of its brand (BrandCustomerOrder's unique key): the copy links another order request of the
  // same customer that no customer has yet.
  if (model === 'BrandCustomerOrder') {
    const [free] = await admin(
      `SELECT r.id::text AS id FROM "PortalOrderRequest" r
        WHERE r."tenantId" = $1::uuid AND r."partyId" = $2::uuid
          AND NOT EXISTS (SELECT 1 FROM "BrandCustomerOrder" o WHERE o."tenantId" = r."tenantId" AND o."recordType" = 'PortalOrderRequest' AND o."recordId" = r.id)
        ORDER BY r.id LIMIT 1`,
      [copy.tenantId, copy.partyId],
    )
    expect(free, 'an order request of the customer that no brand customer has (seed/portal-sales.ts)').toBeDefined()
    return { ...copy, recordType: 'PortalOrderRequest', recordId: free!.id }
  }
  // ONE open "Deliver directly" per order (OrderDeliverTo_one_open), on an order still before shipping: the copy goes to a DRAFT
  // or SENT order request of the same customer with no open row.
  if (model === 'OrderDeliverTo') {
    const [free] = await admin(
      `SELECT r.id::text AS id FROM "PortalOrderRequest" r
        WHERE r."tenantId" = $1::uuid AND r."partyId" = $2::uuid AND r.status::text IN ('DRAFT', 'SENT')
          AND NOT EXISTS (SELECT 1 FROM "OrderDeliverTo" d WHERE d."tenantId" = r."tenantId" AND d."recordType" = 'PortalOrderRequest' AND d."recordId" = r.id AND d."endedAt" IS NULL)
        ORDER BY r.id LIMIT 1`,
      [copy.tenantId, copy.partyId],
    )
    expect(free, 'a draft or sent order request of the customer with no open delivery (seed/portal-sales.ts)').toBeDefined()
    return { ...copy, recordType: 'PortalOrderRequest', recordId: free!.id, endedAt: null }
  }
  // ONE open first piece per order (FirstPiece_one_open), and its work order makes that one piece: the copy takes the place of the piece that
  // was taken back (testing/first-piece.ts).
  if (model === 'FirstPiece') {
    const [free] = await admin(`SELECT "companyId"::text AS "companyId", "partyId"::text AS "partyId", "salesOrderId"::text AS "salesOrderId", "salesOrderLineId"::text AS "salesOrderLineId", size, "siteId"::text AS "siteId", "workOrderId"::text AS "workOrderId" FROM "FirstPiece" WHERE "tenantId" = $1::uuid AND state = 'TAKEN_BACK' LIMIT 1`, [copy.tenantId])
    expect(free, 'a first piece that was taken back').toBeDefined()
    return { ...copy, ...free, state: 'MAKING', version: 1, note: null, answeredAt: null, answeredById: null }
  }
  // A person comes to a call once (HelpCallComer_one_for_each): the copy is another person.
  if (model === 'HelpCallComer') return { ...copy, personId: randomUUID() }
  // One alarm for each phone and for each call, one ring for each phone of an alarm: the copy goes to a free one (testing/phone-alarm.ts).
  if (model === 'PhoneAlarm' || model === 'CallAlarm' || model === 'CallRing') {
    const [free] = await admin(PHONE_ALARM_FREE[model].sql, [copy.siteId])
    expect(free, `a free ${PHONE_ALARM_FREE[model].column} of the site (testing/phone-alarm.ts)`).toBeDefined()
    return { ...copy, [PHONE_ALARM_FREE[model].column]: free!.id }
  }
  // A step's year is 2000 to 2999 (AgreedPriceStep_range_check): the copy keeps its year (its quantity, moved a million, is new).
  if (model === 'AgreedPriceStep') return { ...copy, year: Number(copy.year) - 1_000_000 }
  // One price per customer, year, product, leather and step: the copy keeps its year and goes to the grid's free cell of the same
  // customer, year and leather (seed/agreed-prices.ts leaves SEED-JKT-02's 101+ cell without a price).
  if (model === 'AgreedPrice') {
    const year = Number(copy.year) - 1_000_000
    const [free] = await admin(
      `SELECT s.id::text AS step, p."styleId"::text AS style FROM "AgreedPriceStep" s
         JOIN "AgreedPrice" p ON p."tenantId" = s."tenantId" AND p."partyId" = s."partyId" AND p.year = s.year AND p."materialValueId" = $4::uuid
        WHERE s."tenantId" = $1::uuid AND s."partyId" = $2::uuid AND s.year = $3
          AND NOT EXISTS (SELECT 1 FROM "AgreedPrice" x WHERE x."tenantId" = s."tenantId" AND x."partyId" = s."partyId" AND x.year = s.year
                            AND x."styleId" = p."styleId" AND x."materialValueId" = p."materialValueId" AND x."stepId" = s.id)
        ORDER BY s.id, p."styleId" LIMIT 1`,
      [copy.tenantId, copy.partyId, year, copy.materialValueId],
    )
    expect(free, 'a free cell of the customer\'s agreed prices in the same leather (seed/agreed-prices.ts)').toBeDefined()
    return { ...copy, year, stepId: free!.step, styleId: free!.style }
  }
  // ---- end owr-b-1 DB-B
  // B-OO-016 (order overview lane, Owner D9): the first change request is P1's OPEN change on SEED-SO-0002, which the portal
  // sales seed then moves to PARTLY_SHIPPED (its facts). A partly shipped order is asked no change any more, only a cancel (of
  // what has not left), a rush, a pause or a resume (the change-request trigger): so the copy asks the cancel, with a reason code.
  if (model === 'OrderChangeRequest' && copy.kind === 'CHANGE') return { ...copy, kind: 'CANCEL', reasonCode: 'LEAD_TIME' }
  // B-OM-019: an order holds ONE accepted price difference in force (the guards' partial unique index): the copy of the first row
  // (in force, on SEED-SO-0001) goes to another open order of the same company and customer with none in force.
  if (model === 'OrderPriceAcceptance') {
    const [open] = await admin(
      `SELECT o.id::text AS id FROM "SalesOrder" o
        WHERE o."tenantId" = $1::uuid AND o."companyId" = $2::uuid AND o."partyId" = $3::uuid AND o.status::text NOT IN ('CLOSED', 'CANCELLED')
          AND NOT EXISTS (SELECT 1 FROM "OrderPriceAcceptance" a WHERE a."tenantId" = o."tenantId" AND a."salesOrderId" = o.id AND a."withdrawnAt" IS NULL)
        ORDER BY o.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId],
    )
    expect(open, 'another open order of the customer with no accepted difference in force (testing/order-money.ts)').toBeDefined()
    return { ...copy, salesOrderId: open!.id, withdrawnAt: null, withdrawnById: null, withdrawReason: null }
  }
  // ---- s4 (session 4, schema wave "returns grid 1/1", …_returns_grid_guards): a return row holds ONE amount in force per side (the
  // partial unique index), and a new amount is on a live, undecided row of an open RMA in the row's currency (the guard). The copy
  // of the first row (P1's BRAND amount in force on SEED-RMA-0001's line) goes to another such row of the same company and
  // customer with no amount of that side in force (testing/returns-grid.ts leaves SEED-RMA-0091's row 20 free), in that row's
  // currency, accepting nothing.
  if (model === 'ReturnPriceProposal') {
    const [free] = await admin(
      `SELECT l.id::text AS line, l."returnId"::text AS rma,
              CASE WHEN l.kind::text = 'SOLD' THEN "factory_return_sold_currency"(l."tenantId", l."invoiceLineId", l."salesOrderLineId")
                   ELSE coalesce((SELECT min("factory_return_sold_currency"(s."tenantId", s."invoiceLineId", s."salesOrderLineId")) FROM "ReturnLine" s
                                   WHERE s."tenantId" = l."tenantId" AND s."returnId" = l."returnId" AND s.kind::text = 'SOLD' AND s."removedAt" IS NULL),
                                 (SELECT p.currency FROM "Party" p WHERE p."tenantId" = l."tenantId" AND p.id = l."partyId")) END AS currency
         FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r."tenantId" = l."tenantId" AND r.id = l."returnId"
        WHERE l."tenantId" = $1::uuid AND r."companyId" = $2::uuid AND l."partyId" = $3::uuid AND r.status::text NOT IN ('CLOSED', 'REJECTED', 'CANCELLED')
          AND l."removedAt" IS NULL AND l.disposition IS NULL
          AND NOT EXISTS (SELECT 1 FROM "ReturnPriceProposal" p WHERE p."tenantId" = l."tenantId" AND p."returnLineId" = l.id AND p.side::text = $4 AND p."withdrawnAt" IS NULL)
        ORDER BY l.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId, copy.side],
    )
    expect(free, 'another undecided row of an open RMA of the customer with no amount of that side in force (testing/returns-grid.ts)').toBeDefined()
    return { ...copy, returnId: free!.rma, returnLineId: free!.line, currency: free!.currency, acceptsId: null, withdrawnAt: null, withdrawnById: null, withdrawReason: null }
  }
  // ---- end s4
  // ---- owb-b1 (order workflow build, …_order_workflow_guards): what a partial unique or a guard keeps once moves in the copy.
  // A customer's open column names are its own once (PartyLineColumn_open_name): the copy takes another name.
  if (model === 'PartyLineColumn') return { ...copy, name: `Copy ${randomUUID().slice(0, 8)}` }
  // A department is born ACTIVE at version 1 (G3), whatever its seeded first row went through since.
  if (model === 'Department') return { ...copy, status: 'ACTIVE', version: 1 }
  // A team once per order among the open rows, one in charge (OrderTeam_team_once, _one_in_charge): the copy goes to another order
  // of the same company and customer with no open row of that team, not in charge, with no basket of its own.
  if (model === 'OrderTeam') {
    const [other] = await admin(
      `SELECT o.id::text AS id FROM "SalesOrder" o
        WHERE o."tenantId" = $1::uuid AND o."companyId" = $2::uuid AND o."partyId" = $3::uuid AND o.id <> $4::uuid
          AND NOT EXISTS (SELECT 1 FROM "OrderTeam" t WHERE t."tenantId" = o."tenantId" AND t."salesOrderId" = o.id AND t."teamId" = $5::uuid AND t."endedAt" IS NULL)
        ORDER BY o.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId, copy.salesOrderId, copy.teamId],
    )
    expect(other, 'another order of the customer with no open row of the team (testing/order-workflow.ts)').toBeDefined()
    return { ...copy, salesOrderId: other!.id, inCharge: false, bundleIds: [] }
  }
  // One leg per shipment (its unique key, made of ids only): the copy goes to another shipment of the same site and customer that
  // has none and is still on its way (G9: not delivered, returned or cancelled).
  if (model === 'ShipmentWarehouseLeg') {
    const [free] = await admin(
      `SELECT s.id::text AS id FROM "Shipment" s
        WHERE s."tenantId" = $1::uuid AND s."siteId" = $2::uuid AND s."partyId" = $3::uuid AND s.status::text NOT IN ('DELIVERED', 'RETURNED', 'CANCELLED')
          AND NOT EXISTS (SELECT 1 FROM "ShipmentWarehouseLeg" l WHERE l."tenantId" = s."tenantId" AND l."shipmentId" = s.id)
        ORDER BY s.id LIMIT 1`,
      [copy.tenantId, copy.siteId, copy.partyId],
    )
    expect(free, 'another shipment of the customer at the site with no warehouse leg (testing/order-workflow.ts)').toBeDefined()
    return { ...copy, shipmentId: free!.id }
  }
  // One open row per customer and person (PartyOfficePerson_one_open): the copy names another active office person.
  if (model === 'PartyOfficePerson') {
    const [person] = await admin(
      `SELECT u.id::text AS id FROM "User" u
        WHERE u."tenantId" = $1::uuid AND u.audience::text = 'OFFICE' AND u.status::text = 'ACTIVE'
          AND NOT EXISTS (SELECT 1 FROM "PartyOfficePerson" p WHERE p."tenantId" = u."tenantId" AND p."partyId" = $2::uuid AND p."userId" = u.id AND p."endedAt" IS NULL)
        ORDER BY u.id LIMIT 1`,
      [copy.tenantId, copy.partyId],
    )
    expect(person, 'another active office person not in the customer\'s pool (testing/order-workflow.ts)').toBeDefined()
    return { ...copy, userId: person!.id }
  }
  // ---- end owb-b1
  // ---- owb-fl0 (schema wave "floor baskets 2", …_production_floor_baskets_2_guards): one open mark per basket and kind
  // (BasketFlag_one_open): the copy of the first (open) mark goes to another basket of the same work order at the site with no
  // open mark of that kind (testing/floor-baskets.ts leaves bundle 2 free).
  if (model === 'BasketFlag') {
    const [free] = await admin(
      `SELECT b.id::text AS id FROM "Bundle" b
        WHERE b."tenantId" = $1::uuid AND b."siteId" = $2::uuid AND b."workOrderId" = $3::uuid
          AND NOT EXISTS (SELECT 1 FROM "BasketFlag" f WHERE f."tenantId" = b."tenantId" AND f."bundleId" = b.id AND f.kind::text = $4 AND f."clearedAt" IS NULL)
        ORDER BY b.id LIMIT 1`,
      [copy.tenantId, copy.siteId, copy.workOrderId, copy.kind],
    )
    expect(free, 'another basket of the work order with no open mark of the kind (testing/floor-baskets.ts)').toBeDefined()
    return { ...copy, bundleId: free!.id }
  }
  // ---- end owb-fl0
  // ---- owr-s5-c15 (#2671, …_production_floor_overrides_guards): a pass is given once per record, kind and basket, under a hold that
  // still stands (factory_hold_pass_check): the copy of the first pass (QUALITY_HOLD) goes to a basket of the same work order and an
  // ACTIVE quality hold of it (or of its work order) with no pass for that basket (testing/hold-pass.ts leaves bundle 2's second hold free).
  if (model === 'HoldPass' && copy.kind === 'QUALITY_HOLD') {
    const [free] = await admin(
      `SELECT h.id::text AS record, b.id::text AS bundle FROM "QualityHold" h
         JOIN "Bundle" b ON b."tenantId" = h."tenantId" AND b."siteId" = $2::uuid AND b."workOrderId" = $3::uuid
        WHERE h."tenantId" = $1::uuid AND h.status::text = 'ACTIVE'
          AND ((h."subjectType" = 'Bundle' AND h."subjectIds" && ARRAY[b.id]) OR (h."subjectType" = 'WorkOrder' AND h."subjectIds" && ARRAY[b."workOrderId"]))
          AND NOT EXISTS (SELECT 1 FROM "HoldPass" p WHERE p."tenantId" = h."tenantId" AND p."recordId" = h.id AND p.kind::text = 'QUALITY_HOLD' AND p."bundleId" = b.id)
        ORDER BY b.id, h.id LIMIT 1`,
      [copy.tenantId, copy.siteId, copy.workOrderId],
    )
    expect(free, 'a standing quality hold of a basket of the work order with no pass for that basket (testing/hold-pass.ts)').toBeDefined()
    return { ...copy, recordId: free!.record, bundleId: free!.bundle }
  }
  // ---- end owr-s5-c15
  // ---- owb-ssw (S3 schema wave "structures + units", …_order_structures_guards): what a partial unique keeps once moves in the copy.
  // Two open rules of a company never fit exactly the same orders (OrderStructureRule_open_same_orders): the copy takes a kind of
  // product no open rule of the company gives that customer.
  if (model === 'OrderStructureRule') {
    const [kind] = await admin(
      `SELECT k::text AS kind FROM unnest(enum_range(NULL::"ProductType")) AS k
        WHERE NOT EXISTS (SELECT 1 FROM "OrderStructureRule" r
                           WHERE r."tenantId" = $1::uuid AND r."companyId" = $2::uuid AND r."partyId" IS NOT DISTINCT FROM $3::uuid AND r.category = k AND r."closedAt" IS NULL)
        ORDER BY k LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId],
    )
    expect(kind, 'a kind of product no open rule of the company gives the customer (testing/order-structures.ts)').toBeDefined()
    return { ...copy, category: kind!.kind }
  }
  // One open structure by hand per order (OrderStructureOverride_one_open): the copy goes to another order of the same company and
  // customer with none open.
  if (model === 'OrderStructureOverride') {
    const [other] = await admin(
      `SELECT o.id::text AS id FROM "SalesOrder" o
        WHERE o."tenantId" = $1::uuid AND o."companyId" = $2::uuid AND o."partyId" = $3::uuid AND o.id <> $4::uuid
          AND NOT EXISTS (SELECT 1 FROM "OrderStructureOverride" v WHERE v."tenantId" = o."tenantId" AND v."salesOrderId" = o.id AND v."endedAt" IS NULL)
        ORDER BY o.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId, copy.salesOrderId],
    )
    expect(other, 'another order of the customer with no open structure by hand (testing/order-structures.ts)').toBeDefined()
    return { ...copy, salesOrderId: other!.id }
  }
  // One kept structure per line (its unique key, made of ids only): the copy goes to another line of an order of the same company
  // and customer that kept none (a line of its own order: OrderLineStructureKept_check).
  if (model === 'OrderLineStructureKept') {
    const [free] = await admin(
      `SELECT l.id::text AS line, o.id::text AS "order" FROM "SalesOrderLine" l
         JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o.id = l."orderId"
        WHERE l."tenantId" = $1::uuid AND o."companyId" = $2::uuid AND o."partyId" = $3::uuid
          AND NOT EXISTS (SELECT 1 FROM "OrderLineStructureKept" k WHERE k."tenantId" = l."tenantId" AND k."salesOrderLineId" = l.id)
        ORDER BY l.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId],
    )
    expect(free, 'a line of the customer that kept no structure (testing/order-structures.ts)').toBeDefined()
    return { ...copy, salesOrderId: free!.order, salesOrderLineId: free!.line }
  }
  // ---- end owb-ssw
  // ---- owb-pd2w (S4 schema wave "routes", …_product_routes_guards): what a partial unique or a unique key of ids keeps once moves.
  // A ready-made route's name is once among the OPEN ones (RouteTemplate_open_name(_factory)): the copy takes another name.
  if (model === 'RouteTemplate') return { ...copy, name: `${String(copy.name)} copy ${randomUUID().slice(0, 8)}` }
  // owb-pd-lm7s: an other cost's name is once per style and company (StyleOtherCost_one_name): the copy takes another name.
  if (model === 'StyleOtherCost') return { ...copy, name: `${String(copy.name)} copy ${randomUUID().slice(0, 8)}` }
  // One route choice per line (its unique key, made of ids only): the copy goes to another line of an order of the same company
  // and customer that has none, on an order not printed yet (a printed order's line routes never change).
  if (model === 'SalesOrderLineRoute') {
    const [free] = await admin(
      `SELECT l.id::text AS line, o.id::text AS "order" FROM "SalesOrderLine" l
         JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o.id = l."orderId"
        WHERE l."tenantId" = $1::uuid AND o."companyId" = $2::uuid AND o."partyId" = $3::uuid
          AND NOT EXISTS (SELECT 1 FROM "SalesOrderLineRoute" r WHERE r."tenantId" = l."tenantId" AND r."salesOrderLineId" = l.id)
          AND NOT EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = o."tenantId" AND p."salesOrderId" = o.id AND p.kind = 'FIRST')
        ORDER BY l.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId],
    )
    expect(free, 'a line of the customer with no route choice, on an order not printed (testing/product-routes.ts)').toBeDefined()
    return { ...copy, salesOrderId: free!.order, salesOrderLineId: free!.line }
  }
  // ---- end owb-pd2w
  // ---- owr-b-1 DB-A (lane owr-, BASE schema wave 1, …_owr_chat_rest_guards): what a unique key of ids or a partial unique keeps
  // once moves in the copy (testing/owr-chat-rest.ts and seed/owr-chat-rest.ts; the first rows the plain ones a copy may repeat).
  // One open row per group and person (ChatGroupMember_one_open): the copy names another person who may be in the group (an office
  // person, or a person of the group's customer; active or invited) and is not in it.
  if (model === 'ChatGroupMember') {
    const [person] = await admin(
      `SELECT u.id::text AS id FROM "User" u
        WHERE u."tenantId" = $1::uuid AND u.status::text IN ('ACTIVE', 'INVITED')
          AND (u.audience::text = 'OFFICE' OR (u.audience::text = 'PARTNER' AND u."partyId" = $2::uuid))
          AND NOT EXISTS (SELECT 1 FROM "ChatGroupMember" m WHERE m."tenantId" = u."tenantId" AND m."groupId" = $3::uuid AND m."userId" = u.id AND m."endedAt" IS NULL)
        ORDER BY u.id LIMIT 1`,
      [copy.tenantId, copy.partyId, copy.groupId],
    )
    expect(person, 'another person who is not in the group (testing/owr-chat-rest.ts)').toBeDefined()
    return { ...copy, userId: person!.id }
  }
  // A person is named once per message (its unique key, of ids only): the copy names another person the message may name (an office
  // person, or a person of the message's customer).
  if (model === 'ChatMention') {
    const [person] = await admin(
      `SELECT u.id::text AS id FROM "User" u
        WHERE u."tenantId" = $1::uuid AND u.status::text IN ('ACTIVE', 'INVITED')
          AND (u.audience::text = 'OFFICE' OR (u.audience::text = 'PARTNER' AND u."partyId" = $2::uuid))
          AND NOT EXISTS (SELECT 1 FROM "ChatMention" c WHERE c."tenantId" = u."tenantId" AND c."messageId" = $3::uuid AND c."userId" = u.id)
        ORDER BY u.id LIMIT 1`,
      [copy.tenantId, copy.partyId, copy.messageId],
    )
    expect(person, 'another person the message does not name yet (seed/owr-chat-rest.ts)').toBeDefined()
    return { ...copy, userId: person!.id }
  }
  // A message is deleted for everyone once (its unique key): the copy goes to another message its customer posted or sent (the
  // portal-frame seed's post), shared with it, not held, not deleted yet.
  if (model === 'MessageErasure') {
    const [message] = await admin(
      `SELECT m.id::text AS id, m."threadId"::text AS thread FROM "Message" m
        WHERE m."tenantId" = $1::uuid AND m."partyId" = $2::uuid AND m.direction::text = 'INBOUND' AND m."authorKind"::text = 'PARTY' AND NOT m.held
          AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."tenantId" = m."tenantId" AND e."messageId" = m.id)
        ORDER BY m.id LIMIT 1`,
      [copy.tenantId, copy.partyId],
    )
    expect(message, 'another message of the customer not deleted yet (seed/portal-frame.ts)').toBeDefined()
    return { ...copy, messageId: message!.id, threadId: message!.thread }
  }
  // A person hides a message once (its unique key): the copy goes to another message shared with the hider's customer (or, for an
  // office person, any message) that the person has not hidden.
  if (model === 'MessageHide') {
    const [message] = await admin(
      `SELECT m.id::text AS id, m."threadId"::text AS thread FROM "Message" m
        WHERE m."tenantId" = $1::uuid AND ($2::uuid IS NULL OR m."partyId" = $2::uuid) AND NOT m.held
          AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."tenantId" = m."tenantId" AND h."messageId" = m.id AND h."userId" = $3::uuid)
        ORDER BY m.id LIMIT 1`,
      [copy.tenantId, copy.partyId ?? null, copy.userId],
    )
    expect(message, 'another message the person has not hidden (testing/owr-chat-rest.ts)').toBeDefined()
    return { ...copy, messageId: message!.id, threadId: message!.thread }
  }
  // One open row per order and person (OrderPortalPerson_one_open): the copy names another person of the order's customer (active
  // or invited: the viewer) who is not on it.
  if (model === 'OrderPortalPerson') {
    const [person] = await admin(
      `SELECT u.id::text AS id FROM "User" u
        WHERE u."tenantId" = $1::uuid AND u.audience::text = 'PARTNER' AND u."partyId" = $2::uuid AND u.status::text IN ('ACTIVE', 'INVITED')
          AND NOT EXISTS (SELECT 1 FROM "OrderPortalPerson" o WHERE o."tenantId" = u."tenantId" AND o."recordType" = $3 AND o."recordId" = $4::uuid AND o."userId" = u.id AND o."endedAt" IS NULL)
        ORDER BY u.id LIMIT 1`,
      [copy.tenantId, copy.partyId, copy.recordType, copy.recordId],
    )
    expect(person, 'another person of the customer not on the order (seed/portal-auth.ts: the viewer)').toBeDefined()
    return { ...copy, userId: person!.id }
  }
  // One room per site (its unique key, of ids only): the copy goes to a site of the same company with no room (testing/
  // order-workflow.ts's warehouse A-WH: the CLI seed makes rooms for the plants only).
  if (model === 'FloorRoom') {
    const [site] = await admin(
      `SELECT s.id::text AS id FROM "Site" s
        WHERE s."tenantId" = $1::uuid AND s."companyId" = $2::uuid
          AND NOT EXISTS (SELECT 1 FROM "FloorRoom" r WHERE r."tenantId" = s."tenantId" AND r."siteId" = s.id)
        ORDER BY s.id LIMIT 1`,
      [copy.tenantId, copy.companyId],
    )
    expect(site, 'a site of the company with no floor room (testing/order-workflow.ts)').toBeDefined()
    return { ...copy, siteId: site!.id }
  }
  // ---- end owr-b-1 DB-A
  // ---- N16 (s3-steps, …_sales_order_step_set_guards): a hand step starts standing and keeps its order's real step of the moment: the
  // copy of the first row (an ended one) loses its end and takes the order's status now (no row stands on it: testing/sales-order-step-set.ts).
  if (model === 'SalesOrderStepSet') {
    const [order] = await admin(`SELECT status::text AS status FROM "SalesOrder" WHERE "tenantId" = $1::uuid AND id = $2::uuid`, [copy.tenantId, copy.orderId])
    expect(order, "the hand step's order (testing/sales-order-step-set.ts)").toBeDefined()
    return { ...copy, factStatusAtSet: order!.status, endedAt: null, endedHow: null, endedById: null }
  }
  // ---- end N16
  // ---- N15 (s3-page, …_sales_order_seen_guards): one mark per person and record: the copy goes to another request of the same customer
  // and company that the same person has not opened yet (seed/portal-sales.ts writes four).
  if (model === 'OrderSeen') {
    const [free] = await admin(
      `SELECT r.id::text AS id FROM "PortalOrderRequest" r
        WHERE r."tenantId" = $1::uuid AND r."companyId" = $2::uuid AND r."partyId" = $3::uuid
          AND NOT EXISTS (SELECT 1 FROM "OrderSeen" s WHERE s."tenantId" = r."tenantId" AND s."personId" = $4::uuid AND s."requestId" = r.id)
        ORDER BY r.id LIMIT 1`,
      [copy.tenantId, copy.companyId, copy.partyId, copy.personId],
    )
    expect(free, 'a request of the customer the person has not opened (seed/portal-sales.ts)').toBeDefined()
    return { ...copy, salesOrderId: null, requestId: free!.id }
  }
  // ---- end N15
  // ---- session 5 (Owner round 2026-12-17, N23/N24; …_chat_floor_bridge_guards; testing/chat-floor-bridge.ts): what a unique key or a
  // partial unique keeps once moves in the copy.
  // One bridge per group (its unique key): the copy goes to another group of the same customer, not deleted, not a bridge yet, of the
  // copy's company or of none (seed/owr-chat-rest.ts's "Logos 2027", made by the owner).
  if (model === 'ChatFloorBridge') {
    const [group] = await admin(
      `SELECT g.id::text AS id FROM "ChatGroup" g
        WHERE g."tenantId" = $1::uuid AND g."partyId" = $2::uuid AND g."deletedAt" IS NULL AND (g."companyId" IS NULL OR g."companyId" = $3::uuid)
          AND NOT EXISTS (SELECT 1 FROM "ChatFloorBridge" b WHERE b."tenantId" = g."tenantId" AND b."groupId" = g.id)
        ORDER BY g.id LIMIT 1`,
      [copy.tenantId, copy.partyId, copy.companyId],
    )
    expect(group, 'another group of the customer that is not a bridge (seed/owr-chat-rest.ts)').toBeDefined()
    return { ...copy, groupId: group!.id }
  }
  // One open row per bridge and worker (ChatFloorMember_one_open): the copy names another active worker of the row's site who is not
  // in the bridge (seed/floor-auth.ts: A1's operator).
  if (model === 'ChatFloorMember') {
    const [worker] = await admin(
      `SELECT w.id::text AS id FROM "Worker" w
        WHERE w."tenantId" = $1::uuid AND w."siteId" = $2::uuid AND w.status::text = 'ACTIVE'
          AND NOT EXISTS (SELECT 1 FROM "ChatFloorMember" m WHERE m."tenantId" = w."tenantId" AND m."groupId" = $3::uuid AND m."workerId" = w.id AND m."endedAt" IS NULL)
        ORDER BY w.id LIMIT 1`,
      [copy.tenantId, copy.siteId, copy.groupId],
    )
    expect(worker, 'another active worker of the site not in the bridge (seed/floor-auth.ts)').toBeDefined()
    return { ...copy, workerId: worker!.id }
  }
  // One room per team (its unique key): the copy goes to a team of the same site with no room (testing/chat-floor-bridge.ts's
  // room-free team).
  if (model === 'TeamRoom') {
    const [team] = await admin(
      `SELECT t.id::text AS id FROM "Team" t
        WHERE t."tenantId" = $1::uuid AND t."siteId" = $2::uuid
          AND NOT EXISTS (SELECT 1 FROM "TeamRoom" r WHERE r."tenantId" = t."tenantId" AND r."teamId" = t.id)
        ORDER BY t.id LIMIT 1`,
      [copy.tenantId, copy.siteId],
    )
    expect(team, 'a team of the site with no room (testing/chat-floor-bridge.ts)').toBeDefined()
    return { ...copy, teamId: team!.id }
  }
  // ---- end session 5
  // ---- N22 (session 6, …_brand_privacy_guards; testing/designer-share.ts): one open share per brand, thing and record (its partial
  // uniques): the copy (open, as the first row) shares a thing the brand has no open share of on the same record (or always).
  if (model === 'DesignerShare') {
    const [free] = await admin(
      `SELECT w::text AS what FROM unnest(enum_range(NULL::"DesignerShareWhat")) w
        WHERE NOT EXISTS (SELECT 1 FROM "DesignerShare" d WHERE d."tenantId" = $1::uuid AND d."partyId" = $2::uuid AND d.what = w AND d."endedAt" IS NULL
          AND d."recordType" IS NOT DISTINCT FROM $3::text AND d."recordId" IS NOT DISTINCT FROM $4::uuid)
        ORDER BY w LIMIT 1`,
      [copy.tenantId, copy.partyId, copy.recordType ?? null, copy.recordId ?? null],
    )
    expect(free, 'a thing the brand does not share yet (testing/designer-share.ts)').toBeDefined()
    return { ...copy, what: free!.what }
  }
  // ---- end N22
  // One open contact per designer and customer (…_designer_contact_guards' partial uniques; testing/designer-contact.ts): the copy, open and
  // for all orders as the first row, is of another office person.
  if (model === 'DesignerContact') {
    const [free] = await admin(
      `SELECT u.id::text AS id FROM "User" u
        WHERE u."tenantId" = $1::uuid AND u.audience = 'OFFICE'
          AND NOT EXISTS (SELECT 1 FROM "DesignerContact" c WHERE c."tenantId" = u."tenantId" AND c."userId" = u.id AND c."endedAt" IS NULL)
        ORDER BY u.id LIMIT 1`,
      [copy.tenantId],
    )
    expect(free, 'an office person with no open contact (seed/auth.ts)').toBeDefined()
    return { ...copy, userId: free!.id }
  }
  // A sending from our warehouse has a line of the shipment once, and its lines add up to its pieces: the copy is the piece of the sending that
  // has none yet, of another line, by its own number where the garment has one.
  if (model === 'ShipmentWarehousePartLine') {
    const [free] = await admin(
      `SELECT l.id::text AS line, p.id::text AS part, coalesce((SELECT array_agg(n.serial) FROM (SELECT g."serial" AS serial FROM "GarmentSerial" g WHERE g."tenantId" = l."tenantId" AND g."shipmentLineId" = l.id ORDER BY g."serial" LIMIT 1) n), '{}') AS serials
         FROM "ShipmentLine" l JOIN "ShipmentWarehousePart" p ON p."tenantId" = l."tenantId" AND p."shipmentId" = l."shipmentId"
        WHERE l."tenantId" = $1::uuid AND l."shipmentId" = $2::uuid
          AND NOT EXISTS (SELECT 1 FROM "ShipmentWarehousePartLine" x WHERE x."tenantId" = p."tenantId" AND (x."partId" = p.id OR x."shipmentLineId" = l.id))
        ORDER BY p.seq, l.id LIMIT 1`,
      [copy.tenantId, copy.shipmentId],
    )
    expect(free, 'a sending without a line, and a line of the shipment that did not leave (testing/warehouse-parts.ts)').toBeDefined()
    return { ...copy, partId: free!.part, shipmentLineId: free!.line, serials: free!.serials }
  }
  // A basket lies once in a carton (its unique key): the copy goes to the shipment's empty carton (testing/baskets-presses-answers.ts).
  if (model === 'ParcelBasket') return { ...copy, parcelId: carton.parcelIds[1] }
  // A person says OK once under a message (its unique key): the copy is another person's.
  if (model === 'MessageOk') return { ...copy, byId: randomUUID() }
  // A press and a portal answer start WAITING, with nothing done: the seeded ones were taken back.
  if (model === 'MoneyPress') return { ...copy, status: 'WAITING', takenBackAt: null, takenBackById: null, version: 1 }
  if (model === 'ApprovalAnswerHold') return { ...copy, state: 'WAITING', endedAt: null, endedById: null, signedAs: 'Seed Portal Buyer', version: 1 }
  // A part's name is one of the app's own (CompanyPart_part_check): the copy is another part.
  if (model === 'CompanyPart') return { ...copy, part: 'riders' }
  // One rule per company and customer (the guards' partial unique index): the copy goes to another customer of the company without one.
  if (model === 'PackageRule') {
    const [free] = await admin(
      `SELECT p.id::text AS id FROM "Party" p
        WHERE p."tenantId" = $1::uuid AND (p."companyId" IS NULL OR p."companyId" = $2::uuid)
          AND NOT EXISTS (SELECT 1 FROM "PackageRule" r WHERE r."tenantId" = p."tenantId" AND r."companyId" = $2::uuid AND r."partyId" = p.id)
        ORDER BY p.id LIMIT 1`,
      [copy.tenantId, copy.companyId],
    )
    expect(free, 'another party of the company without a package rule (testing/packages.ts)').toBeDefined()
    return { ...copy, partyId: free!.id }
  }
  if (model !== 'OrderBrandPrice' || copy.salesOrderLineId === null || copy.salesOrderLineId === undefined) return copy
  const [free] = await admin(
    `SELECT l.id::text AS id FROM "SalesOrderLine" l
      WHERE l."tenantId" = $1::uuid AND l."orderId" = $2::uuid
        AND NOT EXISTS (SELECT 1 FROM "OrderBrandPrice" b WHERE b."tenantId" = l."tenantId" AND b."salesOrderLineId" = l.id)
      ORDER BY l.id LIMIT 1`,
    [copy.tenantId, copy.salesOrderId],
  )
  expect(free, 'a line of the order with no customer price (testing/customer-page.ts)').toBeDefined()
  return { ...copy, salesOrderLineId: free!.id }
}
// ---- end B-CP-005
const q = (name: string): string => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`bad identifier ${name}`)
  return `"${name}"`
}

beforeAll(async () => {
  db = await migratedDatabase('isolation')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seed({ db: factory, namespace: 'iso-a' })
  b = await seed({ db: factory, namespace: 'iso-b' })
  partyId = (await seedAudit({ db: factory, namespace: 'iso-a' })).partyId
  await seedAudit({ db: factory, namespace: 'iso-b' })
  await seedAuth({ db: factory, namespace: 'iso-a' })
  await seedAuth({ db: factory, namespace: 'iso-b' })
  await seedNumbering({ db: factory, namespace: 'iso-a' })
  await seedNumbering({ db: factory, namespace: 'iso-b' })
  await seedOutbox({ db: factory, namespace: 'iso-a' })
  await seedOutbox({ db: factory, namespace: 'iso-b' })
  await seedParties({ db: factory, namespace: 'iso-a' })
  await seedParties({ db: factory, namespace: 'iso-b' })
  await seedProduct({ db: factory, namespace: 'iso-a' })
  await seedProduct({ db: factory, namespace: 'iso-b' })
  await seedCompliance({ db: factory, namespace: 'iso-a' })
  await seedCompliance({ db: factory, namespace: 'iso-b' })
  await seedRoles({ db: factory, namespace: 'iso-a' })
  await seedRoles({ db: factory, namespace: 'iso-b' })
  await seedIntegration({ db: factory, namespace: 'iso-a' })
  await seedIntegration({ db: factory, namespace: 'iso-b' })
  await seedFiles({ db: factory, namespace: 'iso-a' })
  await seedFiles({ db: factory, namespace: 'iso-b' })
  await seedLinks({ db: factory, namespace: 'iso-a' })
  await seedLinks({ db: factory, namespace: 'iso-b' })
  await seedFloorAuth({ db: factory, namespace: 'iso-a' })
  await seedFloorAuth({ db: factory, namespace: 'iso-b' })
  await seedNumberingBlocks({ db: factory, namespace: 'iso-a' })
  await seedNumberingBlocks({ db: factory, namespace: 'iso-b' })
  await seedFloorSync({ db: factory, namespace: 'iso-a' })
  await seedFloorSync({ db: factory, namespace: 'iso-b' })
  await seedThreads({ db: factory, namespace: 'iso-a' })
  await seedThreads({ db: factory, namespace: 'iso-b' })
  await seedImports({ db: factory, namespace: 'iso-a' })
  await seedImports({ db: factory, namespace: 'iso-b' })
  await seedPrint({ db: factory, namespace: 'iso-a' })
  await seedPrint({ db: factory, namespace: 'iso-b' })
  await seedEmail({ db: factory, namespace: 'iso-a' })
  await seedEmail({ db: factory, namespace: 'iso-b' })
  await seedEmailIn({ db: factory, namespace: 'iso-a' })
  await seedEmailIn({ db: factory, namespace: 'iso-b' })
  await seedSales({ db: factory, namespace: 'iso-a' })
  await seedSales({ db: factory, namespace: 'iso-b' })
  await seedSupply({ db: factory, namespace: 'iso-a' })
  await seedSupply({ db: factory, namespace: 'iso-b' })
  await seedInventory({ db: factory, namespace: 'iso-a' })
  await seedInventory({ db: factory, namespace: 'iso-b' })
  await seedProduction({ db: factory, namespace: 'iso-a' })
  await seedProduction({ db: factory, namespace: 'iso-b' })
  await seedPrivacy({ db: factory, namespace: 'iso-a' })
  await seedPrivacy({ db: factory, namespace: 'iso-b' })
  await seedQuality({ db: factory, namespace: 'iso-a' })
  await seedQuality({ db: factory, namespace: 'iso-b' })
  await seedShipping({ db: factory, namespace: 'iso-a' })
  await seedShipping({ db: factory, namespace: 'iso-b' })
  await seedMoney({ db: factory, namespace: 'iso-a' })
  await seedMoney({ db: factory, namespace: 'iso-b' })
  await seedCosting({ db: factory, namespace: 'iso-a' })
  await seedCosting({ db: factory, namespace: 'iso-b' })
  await seedQualityLab({ db: factory, namespace: 'iso-a' })
  await seedQualityLab({ db: factory, namespace: 'iso-b' })
  await seedInsights({ db: factory, namespace: 'iso-a' })
  await seedInsights({ db: factory, namespace: 'iso-b' })
  await seedPricing({ db: factory, namespace: 'iso-a' })
  await seedPricing({ db: factory, namespace: 'iso-b' })
  await seedReturns({ db: factory, namespace: 'iso-a' })
  await seedReturns({ db: factory, namespace: 'iso-b' })
  // The platform schema of W2a (wave 1/7).
  for (const seedPlatform of [seedCalendar, seedReasons, seedCollab, seedViews, seedAlerts, seedSearch, seedOps]) {
    await seedPlatform({ db: factory, namespace: 'iso-a' })
    await seedPlatform({ db: factory, namespace: 'iso-b' })
  }
  await seedSourcing({ db: factory, namespace: 'iso-a' })
  await seedSourcing({ db: factory, namespace: 'iso-b' })
  await seedSubcontract({ db: factory, namespace: 'iso-a' })
  await seedSubcontract({ db: factory, namespace: 'iso-b' })
  // W2b schema wave 1/7: goods out to and back from a workshop, a job sheet version.
  await seedSubcontractReceipts({ db: factory, namespace: 'iso-a' })
  await seedSubcontractReceipts({ db: factory, namespace: 'iso-b' })
  // The stock and planning schema of W2a (wave 4/7).
  await seedPlanning({ db: factory, namespace: 'iso-a' })
  await seedPlanning({ db: factory, namespace: 'iso-b' })
  // The production and schedule schema of W2a (wave 5/7).
  await seedSchedule({ db: factory, namespace: 'iso-a' })
  await seedSchedule({ db: factory, namespace: 'iso-b' })
  // The quality, plant and shipping schema of W2a (wave 6/7).
  await seedHolds({ db: factory, namespace: 'iso-a' })
  await seedHolds({ db: factory, namespace: 'iso-b' })
  await seedPlant({ db: factory, namespace: 'iso-a' })
  await seedPlant({ db: factory, namespace: 'iso-b' })
  // The money schema of W2a (wave 7/7).
  for (const seedMoneyW2a of [seedReceivables, seedAccounting]) {
    await seedMoneyW2a({ db: factory, namespace: 'iso-a' })
    await seedMoneyW2a({ db: factory, namespace: 'iso-b' })
  }
  // W2b schema wave 2/7: the follow-ups for quality, planning and money.
  await seedFollowupsQualityMoney({ db: factory, namespace: 'iso-a' })
  await seedFollowupsQualityMoney({ db: factory, namespace: 'iso-b' })
  // The W2a follow-ups for sales, product and platform (W2b schema wave 3/7).
  await seedFollowupsPlatformW2b({ db: factory, namespace: 'iso-a' })
  await seedFollowupsPlatformW2b({ db: factory, namespace: 'iso-b' })
  // The people schema of W2b (wave 4/7).
  for (const seedPeopleW2b of [seedPeople, seedSkills]) {
    await seedPeopleW2b({ db: factory, namespace: 'iso-a' })
    await seedPeopleW2b({ db: factory, namespace: 'iso-b' })
  }
  // The time and attendance schema of W2b (wave 5/7).
  await seedTime({ db: factory, namespace: 'iso-a' })
  await seedTime({ db: factory, namespace: 'iso-b' })
  // The piece pay and payroll export schema of W2b (wave 6/7).
  // B-W2b-30: piece pay ON (the default seed leaves it OFF), so every pay table has a first row to copy.
  await seedPay({ db: factory, namespace: 'iso-a' }, { piecePay: true })
  await seedPay({ db: factory, namespace: 'iso-b' }, { piecePay: true })
  // The floor work schema of W2b (wave 7/7).
  for (const seedFloorWork of [seedAndon, seedLabour]) {
    await seedFloorWork({ db: factory, namespace: 'iso-a' })
    await seedFloorWork({ db: factory, namespace: 'iso-b' })
  }
  // The inspection plans and records schema of W2b (wave 10/16).
  await seedInspectionPlans({ db: factory, namespace: 'iso-a' })
  await seedInspectionPlans({ db: factory, namespace: 'iso-b' })
  // The quality problems schema of W2b (wave 11/16).
  await seedCapa({ db: factory, namespace: 'iso-a' })
  await seedCapa({ db: factory, namespace: 'iso-b' })
  // The leather and roll stock schema of W2b (wave 12/16).
  await seedLeather({ db: factory, namespace: 'iso-a' })
  await seedLeather({ db: factory, namespace: 'iso-b' })
  // The cutting room schema of W2b (wave 13/16).
  await seedCutting({ db: factory, namespace: 'iso-a' })
  await seedCutting({ db: factory, namespace: 'iso-b' })
  // The plant care schema of W2b (wave 14/16).
  await seedPlantCare({ db: factory, namespace: 'iso-a' })
  await seedPlantCare({ db: factory, namespace: 'iso-b' })
  // The safety at work schema of W2b (wave 15/16).
  await seedSafety({ db: factory, namespace: 'iso-a' })
  await seedSafety({ db: factory, namespace: 'iso-b' })
  // The protected safety data schema of W2b (wave 16/16).
  await seedHealth({ db: factory, namespace: 'iso-a' })
  await seedHealth({ db: factory, namespace: 'iso-b' })
  // The portal identity schema of W2b (wave 17/22): partner users, their sessions and codes, portal settings, branding, terms.
  await seedPortalAuth({ db: factory, namespace: 'iso-a' })
  await seedPortalAuth({ db: factory, namespace: 'iso-b' })
  // ---- B-TH-023 (threads schema wave 4/9): the read marks (an office person's and P1's portal buyer's, on the threads seed's
  // threads): the plain ones a copy may repeat (the key takes the copy's suffix).
  await seedThreadReads({ db: factory, namespace: 'iso-a' })
  await seedThreadReads({ db: factory, namespace: 'iso-b' })
  // ---- end B-TH-023
  // Who comes to a person hurt: no seed sends such a call (an open one stands red on every floor page), so each tenant gets one here.
  for (const tenant of [a, b]) {
    const [type, call] = [randomUUID(), randomUUID()]
    await db.admin.query(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind) SELECT $1, "tenantId", "companyId", id, 'SAFETY', 'OTHER' FROM "Site" WHERE id = $2`, [type, tenant.sites[0]!.id])
    await db.admin.query(`INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "lineId", "sentAt") SELECT $1, s."tenantId", s."siteId", $2, s.id, s."lineId", now() FROM "Station" s WHERE s."siteId" = $3 AND s.status = 'ACTIVE' ORDER BY s.code LIMIT 1`, [call, type, tenant.sites[0]!.id])
    await db.admin.query(`INSERT INTO "HelpCallComer" (id, "tenantId", "siteId", "callId", "personId", "comingAt") SELECT $1, "tenantId", "siteId", id, $2, now() FROM "HelpCall" WHERE id = $3`, [randomUUID(), tenant.actorId, call])
  }
  // The alarm of a call for help on the phones: no seed rings one.
  await seedPhoneAlarm({ db: factory, namespace: 'iso-a' })
  await seedPhoneAlarm({ db: factory, namespace: 'iso-b' })
  // The files in depth schema of W2b (wave 18/22).
  await seedFilesDepth({ db: factory, namespace: 'iso-a' })
  await seedFilesDepth({ db: factory, namespace: 'iso-b' })
  // W2b-2 (B-W2b-74): a floor session inserts only an unplanned operation, so the first operation of tenant A's first site is
  // one, on its work order in progress (the seeds leave a work order's operations to their routing, every test reads them).
  await db.admin.query(
    `INSERT INTO "WorkOrderOperation" (id, "tenantId", "siteId", "workOrderId", "styleRevisionId", seq, "operationId", "unplannedReason", code, name, "standardMinutes", "workCentreId")
     SELECT '00000000-0000-7000-8000-000000000074', o."tenantId", o."siteId", o."workOrderId", o."styleRevisionId", 900, r."operationId", 'QUALITY_FIX', l.code, l.name, l."standardMinutes", o."workCentreId"
       FROM "WorkOrderOperation" o
       JOIN "WorkOrder" w ON w."tenantId" = o."tenantId" AND w.id = o."workOrderId"
       JOIN "RoutingOperation" r ON r."tenantId" = o."tenantId" AND r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq"
       JOIN "Operation" l ON l."tenantId" = r."tenantId" AND l.id = r."operationId"
      WHERE o."siteId" = $1 AND w.status = 'IN_PROGRESS' ORDER BY o.seq LIMIT 1`,
    [a.sites[0]!.id],
  )
  // The links in depth schema of W2b (wave 19/22).
  await seedLinksDepth({ db: factory, namespace: 'iso-a' })
  await seedLinksDepth({ db: factory, namespace: 'iso-b' })
  // The portal frame schema of W2b (wave 20/22): partner tasks, notifications and e-mail settings, a portal post.
  await seedPortalFrame({ db: factory, namespace: 'iso-a' })
  await seedPortalFrame({ db: factory, namespace: 'iso-b' })
  // The customer portal schema of W2b (wave 21/22): order requests, change requests, payment intents, measurements by link.
  await seedPortalSales({ db: factory, namespace: 'iso-a' })
  await seedPortalSales({ db: factory, namespace: 'iso-b' })
  // The supplier portal schema of W2b (wave 22/22): P2's ship notices, answers and job; with partnerScope, rows of P1's own
  // (a sent purchase order with a draft ship notice, a job at its workshop, an answer) for the partner scope.
  await seedPortalSupply({ db: factory, namespace: 'iso-a' }, { partnerScope: true })
  await seedPortalSupply({ db: factory, namespace: 'iso-b' }, { partnerScope: true })
  // The portal follow-ups of W2b (schema wave 23): P2's uploads and change requests; with partnerScope, P1's delivery address
  // that waits for the office's check (the first address: a partner session inserts only such a one), upload and request.
  await seedPortalFollowups({ db: factory, namespace: 'iso-a' }, { partnerScope: true })
  await seedPortalFollowups({ db: factory, namespace: 'iso-b' }, { partnerScope: true })
  // W2b-4 routings, standard minutes and work instructions (schema wave 25/33): SMV versions, per-size times, machine
  // settings, work instructions with versions, steps and media, the acknowledgements on A1's tablet.
  await seedInstructions({ db: factory, namespace: 'iso-a' })
  await seedInstructions({ db: factory, namespace: 'iso-b' })
  // The styles and libraries schema of W2b-4 (wave 26/33): texts, pictures, revision files, product types, GTIN ranges, branding
  // sets, product settings; its first picture, revision file, branding set and SKU are the plain ones a copy may repeat.
  await seedStylesDepth({ db: factory, namespace: 'iso-a' })
  await seedStylesDepth({ db: factory, namespace: 'iso-b' })
  // W2b-4 sizes, measurements and made-to-measure rules (schema wave 27/33): a fit scale, points of measure, specs, grade
  // rules, prepacks, protector placement, template rules and limits.
  await seedSizesDepth({ db: factory, namespace: 'iso-a' })
  await seedSizesDepth({ db: factory, namespace: 'iso-b' })
  // The BOM depth and option library schema of W2b-4 (wave 28/33): a sub-assembly, alternates, option groups, values, rules,
  // effects and a style's offers; its first group, value, rule, effect, offer (archived) and alternate are the ones a copy may repeat.
  await seedOptions({ db: factory, namespace: 'iso-a' })
  await seedOptions({ db: factory, namespace: 'iso-b' })
  // The change control, release and samples schema of W2b-4 (wave 29/33): sample rounds with their fit, swatches, shipments and
  // order gates; change requests (one from A1's floor, which a floor session copies), a DRAFT change order with its lines and
  // an undecided approval. Their first rows are the plain ones a copy may repeat.
  for (const seedChangesSamples of [seedSamples, seedChanges]) {
    await seedChangesSamples({ db: factory, namespace: 'iso-a' })
    await seedChangesSamples({ db: factory, namespace: 'iso-b' })
  }
  // The compliance rule library of W2b-4 (wave 30/33): the register and its watch, markets, requirements, gate events at A1
  // and B1, operators, phrases and translations, notified bodies, the certificates naming them; its first entry, market,
  // requirement, refusal (A1), operator, phrase, draft translation, change and (archived) body are the ones a copy may repeat.
  await seedComplianceRules({ db: factory, namespace: 'iso-a' })
  await seedComplianceRules({ db: factory, namespace: 'iso-b' })
  // The materials and restricted substances schema of W2b-4 (wave 31/33): the substance list, its rules, Candidate List
  // versions, test plans, material profiles, and declarations asked of P2 and of P1 (the brand that sends its own lining:
  // the partner reads its request and line). Their first rows are the plain ones a copy may repeat.
  await seedSubstances({ db: factory, namespace: 'iso-a' })
  await seedSubstances({ db: factory, namespace: 'iso-b' })
  // The declarations, technical files and labels of W2b-4 (wave 32/33): documents and their batches, technical files with items,
  // risk assessments, production-control tests, evidence packs, label kinds, artwork and spoiled labels at A1; its first batch
  // record (typed), file (archived), item, assessment (draft) and row, test (due), pack (building), artwork (draft) and spoiled
  // labels are the plain ones a copy may repeat.
  await seedTechfiles({ db: factory, namespace: 'iso-a' })
  await seedTechfiles({ db: factory, namespace: 'iso-b' })
  // The recall, authority and claims schema of W2b-4 (wave 33/33): authority notices, recalls and withdrawals with their
  // progress, distributor notices, authority requests, sustainability claims and their uses; their first rows (DRAFT notices,
  // recall and claim of OPEN entries, an OPEN request, the DRAFT recall's progress without a shipment, a use of an APPROVED
  // claim that never expires) are the plain ones a copy may repeat.
  await seedRecall({ db: factory, namespace: 'iso-a' })
  await seedRecall({ db: factory, namespace: 'iso-b' })
  // The W2b-4 follow-ups of W2b-5 (schema wave 34/44): the PPE text approvals; company B's approval in force is the first row
  // (the one a copy may repeat), company A's two are withdrawn.
  await seedPpeTexts({ db: factory, namespace: 'iso-a' })
  await seedPpeTexts({ db: factory, namespace: 'iso-b' })
  // The approvals schema of W2b-5 (wave 35/44): approval rules (all switched off: Owner answer Q3), requests for a yes in each
  // state and their history; the first rule (off), request (PENDING) and line (its REQUESTED) are the plain ones a copy may repeat.
  await seedApprovals({ db: factory, namespace: 'iso-a' })
  await seedApprovals({ db: factory, namespace: 'iso-b' })
  // The warehouse in depth schema of W2b-5 (wave 36/44): places, defaults, transfers, schedules, a count that freezes moves with
  // its scans, the warehouse rules, the task inbox, substitutes and goods without a PO at A1 (and B1's default); their first
  // rows (an inactive default, a DRAFT transfer and its line, an OPEN task, a WAITING substitute, an ADDED line of a COUNTING
  // count and its COUNT scan) are the plain ones a copy may repeat.
  await seedWarehouseDepth({ db: factory, namespace: 'iso-a' })
  await seedWarehouseDepth({ db: factory, namespace: 'iso-b' })
  // The sales intake and customers schema of W2b-5 (wave 37/44): seasons, inquiries and their lines, customer requirements,
  // holds and terms per company, a rider under a team, the contacts' lawful basis and an erased contact; their first rows (an
  // OPEN season, a NEW office inquiry and its line, a requirement in force, a RELEASED hold, ENDED terms) are the plain ones a
  // copy may repeat.
  await seedSalesIntake({ db: factory, namespace: 'iso-a' })
  await seedSalesIntake({ db: factory, namespace: 'iso-b' })
  // The quotes, pricing and configuration schema of W2b-5 (wave 38/44): templates, delivery schedules and chosen options of a
  // DRAFT quote and a CONFIRMED order for P1 (the partner reads them), breaks and surcharges of a DRAFT price list version,
  // minimums, size curves; their first rows (a delivery bringing at most half of each size, a default option) are the plain
  // ones a copy may repeat.
  await seedSalesPricing({ db: factory, namespace: 'iso-a' })
  await seedSalesPricing({ db: factory, namespace: 'iso-b' })
  // The orders, credit and changes schema of W2b-5 (wave 39/44): freeze rules, credit checks with an override, customers'
  // materials, an order waiting for a yes, a priced amendment, customer-owned stock; the first freeze rule (off), check (a PASS)
  // and material (of the waiting order) are the plain ones a copy may repeat.
  await seedSalesOrdersDepth({ db: factory, namespace: 'iso-a' })
  await seedSalesOrdersDepth({ db: factory, namespace: 'iso-b' })
  // Buying and subcontracting in depth (W2b-5 schema wave 40/44): variants, tolerances, two purchase orders with their delivery
  // schedules (P1's), a re-dated delivery, requests to buy, a workshop's cost; with partnerScope a SENT kit line of P1's job and
  // its material balance. Their first rows (a DRAFT order's delivery, the newest change of its date, an OPEN request, an
  // adjustment that moves 0.1 from used to scrapped, a fee) are the ones a copy may repeat.
  await seedBuyingDepth({ db: factory, namespace: 'iso-a' }, { partnerScope: true })
  await seedBuyingDepth({ db: factory, namespace: 'iso-b' }, { partnerScope: true })
  // The planning depth schema of W2b-5 (wave 41/44): planned work and subcontract orders, action messages, promises, the
  // board's changes and pins, what-ifs, a workshop's capacity; their first rows (a PLANNED order with a protected due date, an
  // OPEN message, a re-promise, a move, a DRAFT what-if, an open capacity) are the plain ones a copy may repeat.
  await seedPlanningDepth({ db: factory, namespace: 'iso-a' })
  await seedPlanningDepth({ db: factory, namespace: 'iso-b' })
  // The suppliers schema of W2b-5 (wave 42/44): P2's kinds, status and origin, its bank accounts (never changed in place), its
  // qualifications and written terms; the first account (PROPOSED in the portal), qualification (PENDING) and agreement (DRAFT)
  // are the plain ones a copy may repeat; with partnerScope, P1's PROPOSED account (the row a partner session inserts).
  await seedSuppliersDepth({ db: factory, namespace: 'iso-a' }, { partnerScope: true })
  await seedSuppliersDepth({ db: factory, namespace: 'iso-b' }, { partnerScope: true })
  // The returns, repairs, service and product safety schema of W2b-5 (wave 43/44): return policies (the first retired: one
  // live per company and channel) and fee rules, SEED-REP-0001's estimates (the first a DRAFT, its zip line the first line),
  // service cases and their links, safety reports, their injuries (keys `injury:<report>`) and the accident log (the first
  // row a second revision with its reason): the plain ones a copy may repeat. P1's repairs and estimates for the partner scope.
  await seedService({ db: factory, namespace: 'iso-a' })
  await seedService({ db: factory, namespace: 'iso-b' })
  // The made-to-measure office schema of W2b-5 (wave 44/44): the factory review of P1's and P4's rider profiles, a new TROUSERS
  // revision, appointments (the first a BOOKED fitting) and fitting results (the first an OK result that opened nothing), the
  // alteration one opened and a worksheet: the plain ones a copy may repeat.
  await seedMtmOffice({ db: factory, namespace: 'iso-a' })
  await seedMtmOffice({ db: factory, namespace: 'iso-b' })
  // The packing and shipments schema of W2b-6 (wave 46/57): packaging types and defaults (the first switched off), SH-0002's
  // carton typed, numbered and marked with its contents (the first row: a DRAFT shipment's), mark templates (the first switched
  // off), SH-0002's holds (both released) and cut-offs per carrier: the plain ones a copy may repeat.
  await seedPacking({ db: factory, namespace: 'iso-a' })
  await seedPacking({ db: factory, namespace: 'iso-b' })
  // The notifications, My work and mail schema of W2b-6 (wave 47/57): preferences, role defaults, push devices, view follows,
  // reminders, team inboxes and capture addresses; their first rows (a turned-off push device without keys, a waiting
  // reminder, a turned-off capture address) are the plain ones a copy may repeat.
  await seedNotifyDepth({ db: factory, namespace: 'iso-a' })
  await seedNotifyDepth({ db: factory, namespace: 'iso-b' })
  // The carriers, labels and dispatch schema of W2b-6 (wave 48/57): carrier contracts (the first switched off without its
  // number), a customer's carrier account, a live site, a parcel's values, pickups (the first one that failed), day sheets (the
  // first an open one), a reprint and a printer that prints straight from the station: the plain ones a copy may repeat.
  await seedCarriers({ db: factory, namespace: 'iso-a' })
  await seedCarriers({ db: factory, namespace: 'iso-b' })
  // The invoicing, tax and currency schema of W2b-6 (wave 49/57): e-invoice settings (one company live), tax codes (the first
  // archived), declarations of intent (the first revoked), stamp duty quarters (the first not paid), self-invoices (the first
  // cancelled), our copy of an SDI send, invoice runs (the first a preview), deposit rules (the first archived), currencies (the
  // first switched off) and exchange rates (the first an ECB rate): the plain ones a copy may repeat.
  await seedTax({ db: factory, namespace: 'iso-a' })
  await seedTax({ db: factory, namespace: 'iso-b' })
  // The bank, receivables, payables and accountant's bridge schema of W2b-6 (wave 50/57): bank accounts (the first switched off),
  // a statement and its lines (the first unplaced), matches (the first a suggestion), a write-off with room left in its payment,
  // a draft Ri.Ba. batch and its item, reminder stops (the first a promise that is over), a customer's figures, a draft payment
  // proposal and its line, account mappings, the bridge settings, documents of a draft export and check runs: the plain ones a
  // copy may repeat.
  await seedBank({ db: factory, namespace: 'iso-a' })
  await seedBank({ db: factory, namespace: 'iso-b' })
  // A bank line put away and taken back again: no seed puts one away (the lines to match stay as they are), so each tenant gets one here.
  for (const tenant of [a, b]) {
    const aside = randomUUID()
    await db.admin.query(
      `INSERT INTO "BankLineAside" (id, "tenantId", "companyId", "bankLineId", kind, "putAwayAt", "putAwayById")
       SELECT $1, l."tenantId", l."companyId", l.id, 'NOT_OURS', now(), $2 FROM "BankLine" l
       WHERE l."tenantId" = $3 AND NOT EXISTS (SELECT 1 FROM "BankMatch" m WHERE m."bankLineId" = l.id AND m."acceptedAt" IS NOT NULL AND m."reversedAt" IS NULL) ORDER BY l.id LIMIT 1`,
      [aside, randomUUID(), tenant.tenantId],
    )
    await db.admin.query('UPDATE "BankLineAside" SET "backAt" = now(), "backById" = $2 WHERE id = $1', [aside, randomUUID()])
  }
  // An arrival that was said by mistake and taken back: no seed makes one (its returns stay as they arrived), so each tenant gets two here, both on a
  // return that has arrived, with no line that names them: the first is taken back, the second stands (adjustCopy takes that one back).
  for (const tenant of [a, b]) {
    for (const back of [true, false]) {
      const arrival = randomUUID()
      await db.admin.query(
        `INSERT INTO "ReturnReceipt" SELECT (jsonb_populate_record(r, jsonb_build_object('id', $1::uuid, 'note', 'Said by mistake (made up).'))).* FROM "ReturnReceipt" r WHERE r."tenantId" = $2 ORDER BY r.id LIMIT 1`,
        [arrival, tenant.tenantId],
      )
      if (back)
        await db.admin.query(
          `INSERT INTO "ReturnReceiptBack" (id, "tenantId", "siteId", "returnId", "receiptId", "requestId")
           SELECT $1, r."tenantId", r."siteId", r."returnId", r.id, 'iso-arrival-back' FROM "ReturnReceipt" r WHERE r.id = $2`,
          [randomUUID(), arrival],
        )
    }
  }
  // The delivery, returns and customs schema of W2b-6 (wave 51/57): tracking problems (the first resolved), return labels (the
  // first offered by link on the waiting RMA) and customs declarations (the first with its pack merely sent): the plain ones a
  // copy may repeat.
  await seedCustoms({ db: factory, namespace: 'iso-a' })
  await seedCustoms({ db: factory, namespace: 'iso-b' })
  // The security and audit schema of W2b-6 (wave 52/57): the security settings, an archived custom role, sessions with their
  // device and place, step-up tries (the first a plain wrong code), security events (the first a failed sign-in of nobody
  // known; the floor's at A1 and B1, P1's portal) and reads of sensitive records: the plain ones a copy may repeat.
  await seedSecurity({ db: factory, namespace: 'iso-a' })
  await seedSecurity({ db: factory, namespace: 'iso-b' })
  // The privacy and integration schema of W2b-6 (wave 53/57): data requests (the first one RECEIVED), the erasure of P3's former
  // contact (the first row: of a request in progress), retention rules (the first one only reports) and REPORT sweeps, the
  // error queue (the first item an OPEN refused call) and job runs (the first a succeeded tick): the plain ones a copy may repeat.
  await seedPrivacyOps({ db: factory, namespace: 'iso-a' })
  await seedPrivacyOps({ db: factory, namespace: 'iso-b' })
  // The actual cost schema of W2b-6 (wave 54/57): company A's settings with its figures for the accountant switched on, a work
  // order closed twice (the first close undone, its entries reversed), its variance split, a purchase price variance, cost of
  // goods sold (one reversed) and landed cost (one reversed, the first a DRAFT with its share): the plain ones a copy may repeat.
  await seedCostActuals({ db: factory, namespace: 'iso-a' })
  await seedCostActuals({ db: factory, namespace: 'iso-b' })
  // The cost sheets schema of W2b-6 (wave 55/57): sheet versions (the first company B's DRAFT, the first line a draft's lining), leather bases,
  // overhead rules (the first open-ended), cost-per-minute calculations (none applied), uplifts and size weights: the plain
  // ones a copy may repeat.
  await seedCostSheets({ db: factory, namespace: 'iso-a' })
  await seedCostSheets({ db: factory, namespace: 'iso-b' })
  // The configuration and templates schema of W2b-6 (wave 56/57): picklists (the first value of an active list), custom fields
  // (the first a plain TEXT field) and their values (the first a text), document and e-mail template versions (the first ones
  // DRAFTs), saved replies and a quote template line's options: the plain ones a copy may repeat.
  await seedConfig({ db: factory, namespace: 'iso-a' })
  await seedConfig({ db: factory, namespace: 'iso-b' })
  // The metric layer schema of W2b-6 (wave 57/57): KPI versions (the first a DRAFT made from nothing) and where they are read,
  // dashboard layouts, the morning e-mail (the first digest off; every company's switch off), alert routes (the first to
  // Quality at plant A1), daily and hourly facts (the first a company's orders in): the plain ones a copy may repeat.
  await seedInsightsDepth({ db: factory, namespace: 'iso-a' })
  await seedInsightsDepth({ db: factory, namespace: 'iso-b' })
  // ---- B-TH-065 (threads schema wave 8/9): projects (an ACTIVE one of P1's with its style link and people, the first rows a
  // copy may repeat; an office-only one on hold; a CLOSED one of P1's) and P1's portal buyer as a member (the partner rows of
  // RecordFollower).
  await seedProjects({ db: factory, namespace: 'iso-a' })
  await seedProjects({ db: factory, namespace: 'iso-b' })
  // ---- end B-TH-065
  // ---- B-TH-090 (threads schema wave 9/9): pins on the quote thread (the message sent to P1: P1's partner rows; the office's
  // note: no party) and drafts (the owner's office note, the first row a copy may repeat; P1's buyer's reply in its account
  // conversation and its New order: the partner rows).
  await seedThreadsLater({ db: factory, namespace: 'iso-a' })
  await seedThreadsLater({ db: factory, namespace: 'iso-b' })
  // ---- end B-TH-090
  // ---- B-TH-001: a second brand in tenant A (WALL-G17): its thread, messages, order, file and notification, so "rows of
  // another party" exist inside the same tenant too and every generated partner case is proven against them by data.
  second = await seedSecondBrand({ db: factory, namespace: 'iso-a' })
  // ---- end B-TH-001
  // ---- B-PR-15 (production plan, schema wave 3/5): P1's orders' production state (two Urgent, one locked by us; its first rows
  // the plain ones a copy may repeat), the second brand's open BRAND issue with its task, and SEED-WO-0001's lifted production
  // hold at A1 (the floor's row).
  await seedBrandProduction({ db: factory, namespace: 'iso-a' })
  await seedBrandProduction({ db: factory, namespace: 'iso-b' })
  // ---- end B-PR-15
  // ---- B-TH-038: a mail taken back in its undo window on P1's quote thread: its message stays held, so the partner role's
  // value filter on Message (held: false) has a row of the other value inside P1's scope to prove itself against.
  await seedHeldMail({ db: factory, namespace: 'iso-a' })
  // ---- end B-TH-038
  // ---- B-SA-005 (sales page plan, schema wave "sales page 1/1"): SEED-WO-0001's PROPOSED work-order change in each tenant (the
  // copy a generated insert makes is PROPOSED too).
  await seedOrderApply({ db: factory, namespace: 'iso-a' })
  await seedOrderApply({ db: factory, namespace: 'iso-b' })
  // ---- end B-SA-005
  // ---- B-CP-005 (customer page plan, schema wave "customer page 1/1"; no CLI seed change): the customer's own prices of
  // SEED-SO-0001 (P1's PORTAL row of its first line, the first row a copy may repeat; the office's total) and the people of a
  // made-to-measure line on P1's DRAFT (the first rider by size), in each tenant (testing/customer-page.ts).
  await seedCustomerPage({ db: factory, namespace: 'iso-a' })
  await seedCustomerPage({ db: factory, namespace: 'iso-b' })
  // ---- end B-CP-005
  // ---- B-OM-019 (order money tab, schema wave "order money 1/1"; no CLI seed change): SEED-SO-0001's price difference accepted
  // by hand (in force: the first row a copy may repeat) and its hand cost lines (a counted commission first, a removed freight
  // estimate), in each tenant (testing/order-money.ts).
  await seedOrderMoney({ db: factory, namespace: 'iso-a' })
  await seedOrderMoney({ db: factory, namespace: 'iso-b' })
  // ---- end B-OM-019
  // ---- s4 (session 4, schema wave "returns grid 1/1"; no CLI seed change): P1's amount in force on SEED-RMA-0001's line (BRAND:
  // the first row a copy may repeat), P1's portal request SEED-RMA-0091 of two FREE rows (a wish REPAIR, a NOTICE_ONLY) and the
  // factory's amount on its row 10 with P1's accept, in each tenant (testing/returns-grid.ts).
  await seedReturnsGrid({ db: factory, namespace: 'iso-a' })
  await seedReturnsGrid({ db: factory, namespace: 'iso-b' })
  // ---- end s4
  // ---- s2-lines-tabs (session 2 PR 3, schema wave "order line ask"; no CLI seed change): one new line P1 asks for after Confirm, in each
  // tenant (testing/line-asks.ts).
  await seedLineAsks({ db: factory, namespace: 'iso-a' })
  await seedLineAsks({ db: factory, namespace: 'iso-b' })
  // ---- end s2-lines-tabs
  // ---- B-OF-030 (order files tab, schema wave "order files 1/1"; no CLI seed change): an OPEN ask on SEED-SO-0002 to the seed's
  // office member (the first row a copy may repeat) and an OPEN floor ask to A1's team L1-A for photos of a step of SEED-WO-0001,
  // in each tenant (testing/order-files.ts).
  await seedOrderFiles({ db: factory, namespace: 'iso-a' })
  await seedOrderFiles({ db: factory, namespace: 'iso-b' })
  // ---- end B-OF-030
  // ---- owb-b1 (order workflow build, schema wave "order workflow 1/1"; Department comes with seed/product.ts): a WAREHOUSE site of
  // company A, P1's own columns with a use and a value on SEED-SO-0002, P1's OPEN "I paid", team L1-A in charge of SEED-SO-0002,
  // its FIRST print, bundle 1's hand move forward and its skipped step, an OPEN late warning at A1, SEED-SH-0002's warehouse leg and
  // the office member in P1's pool, in each tenant (testing/order-workflow.ts; the first rows the plain ones a copy may repeat).
  await seedOrderWorkflow({ db: factory, namespace: 'iso-a' })
  await seedOrderWorkflow({ db: factory, namespace: 'iso-b' })
  // ---- end owb-b1
  // ---- owb-fl0 (schema wave "floor baskets 2"): bundle 1's open "Do this first" mark and an idea told at A1 without a name, in
  // each tenant (testing/floor-baskets.ts; the first rows the plain ones a copy may repeat).
  await seedFloorBaskets({ db: factory, namespace: 'iso-a' })
  await seedFloorBaskets({ db: factory, namespace: 'iso-b' })
  // ---- end owb-fl0
  // ---- owb-fl-lm4 (S5 LM round, …_floor_team_day_guards): team L1-A's "People missing today" of 27 Nov at A1, in each tenant
  // (testing/team-day.ts; the first row the plain one a copy may repeat).
  await seedTeamDay({ db: factory, namespace: 'iso-a' })
  await seedTeamDay({ db: factory, namespace: 'iso-b' })
  // ---- end owb-fl-lm4
  // ---- owr-s5-c15 (#2671, …_production_floor_overrides_guards): two standing quality holds of SEED-WO-0001's bundle 2 at A1 and the
  // team lead's pass of the first, in each tenant (testing/hold-pass.ts; the first row the plain one a copy may repeat).
  await seedHoldPass({ db: factory, namespace: 'iso-a' })
  await seedHoldPass({ db: factory, namespace: 'iso-b' })
  // ---- end owr-s5-c15
  // ---- N16 (s3-steps, …_sales_order_step_set_guards): two ended hand steps of SEED-SO-0001, one shown to P1 and one not, in each
  // tenant (testing/sales-order-step-set.ts).
  await seedSalesOrderStepSet({ db: factory, namespace: 'iso-a' })
  await seedSalesOrderStepSet({ db: factory, namespace: 'iso-b' })
  // ---- end N16
  // ---- N15 (s3-page, …_sales_order_seen_guards): the office member's and P1's buyer's marks on SEED-SO-0001, and the buyer's on a
  // request, in each tenant (testing/sales-order-seen.ts).
  await seedSalesOrderSeen({ db: factory, namespace: 'iso-a' })
  await seedSalesOrderSeen({ db: factory, namespace: 'iso-b' })
  // ---- end N15
  // One piece of an order made before the rest: an open one and one that was taken back, in each tenant (testing/first-piece.ts).
  await seedFirstPiece({ db: factory, namespace: 'iso-a' })
  await seedFirstPiece({ db: factory, namespace: 'iso-b' })
  // ---- owb-ssw (order workflow build, S3 schema wave "structures + units"; no CLI seed change): a design page of SEED-SO-0002,
  // company A's structure "Seed jackets" (team L1-A, the office member), rule 1 (P1, JACKET), SEED-SO-0002's structure by hand,
  // its BLK line's kept structure and the scan code's place on the design page, in each tenant (testing/order-structures.ts; the
  // first rows the plain ones a copy may repeat).
  await seedOrderStructures({ db: factory, namespace: 'iso-a' })
  await seedOrderStructures({ db: factory, namespace: 'iso-b' })
  // ---- end owb-ssw
  // ---- owr-b-1 DB-B (lane owr-, BASE schema wave 1; D10): P1's own customer book (partner only), its art. 28 acceptance and
  // "Deliver directly" (seed/brand-book.ts), and P1's agreed prices of next year with the leather group, steps and an open ask
  // (seed/agreed-prices.ts), in each tenant (the first rows the plain ones a copy may repeat).
  await seedBrandBook({ db: factory, namespace: 'iso-a' })
  await seedBrandBook({ db: factory, namespace: 'iso-b' })
  await seedAgreedPrices({ db: factory, namespace: 'iso-a' })
  await seedAgreedPrices({ db: factory, namespace: 'iso-b' })
  // ---- end owr-b-1 DB-B
  // ---- owb-pd2w (order workflow build, S4 schema wave "routes"; the ready-made routes and the knee slider come with seed/product.ts):
  // SEED-JKT-01's model route "Seed double check" with its four steps, and SEED-SO-0001's line 10 "Only this order", in each
  // tenant (testing/product-routes.ts; the first rows the plain ones a copy may repeat).
  await seedProductRoutes({ db: factory, namespace: 'iso-a' })
  await seedProductRoutes({ db: factory, namespace: 'iso-b' })
  // ---- end owb-pd2w
  // ---- owr-b-1 DB-A (lane owr-, BASE schema wave 1): P1's chat groups, members and a mention, P1's ask for a file on SEED-SO-0001,
  // the plants' floor rooms, two logo rows, the product types' new values (seed/owr-chat-rest.ts), then P1's buyer on SEED-SO-0001,
  // a message deleted for everyone and two hidden, and company A's own-route structure with its two steps, in each tenant
  // (testing/owr-chat-rest.ts; the first rows the plain ones a copy may repeat).
  await seedOwrChatRest({ db: factory, namespace: 'iso-a' })
  await seedOwrChatRest({ db: factory, namespace: 'iso-b' })
  // ---- end owr-b-1 DB-A
  // ---- owr-s3-11 (owr-s3-6's MeasurementPagePlacement, …_owr_s3_measurement_placement_*; no CLI seed change): a measurement sheet
  // on SEED-SO-0002's BLK line and the scan code's place on its page 1, in each tenant (testing/measurement-page.ts; the first row
  // the plain one a copy may repeat).
  await seedMeasurementPage({ db: factory, namespace: 'iso-a' })
  await seedMeasurementPage({ db: factory, namespace: 'iso-b' })
  // ---- end owr-s3-11
  // ---- owr-s3-fin3 (EmployeeDepartment, …_people_employee_department_*; no CLI seed change): E1 can work in Cutting, and was pressed
  // off Stitching, in each tenant (testing/employee-departments.ts; the first row the plain one a copy may repeat).
  await seedEmployeeDepartments({ db: factory, namespace: 'iso-a' })
  await seedEmployeeDepartments({ db: factory, namespace: 'iso-b' })
  // ---- end owr-s3-fin3
  // EmployeePastStay (no CLI seed change): E5, who left on 30 June, came back later and that was taken back, in each tenant
  // (testing/employee-past-stays.ts; the row a plain one a copy may repeat).
  await seedEmployeePastStays({ db: factory, namespace: 'iso-a' })
  await seedEmployeePastStays({ db: factory, namespace: 'iso-b' })
  // ---- session 5 (Owner round 2026-12-17, N23/N24; …_chat_floor_bridge_*; no CLI seed change): P1's floor chat of company A with
  // A1's team lead in it, L1-A's room and a second A1 team with no room, in each tenant (testing/chat-floor-bridge.ts; the first rows
  // the plain ones a copy may repeat).
  await seedChatFloorBridge({ db: factory, namespace: 'iso-a' })
  await seedChatFloorBridge({ db: factory, namespace: 'iso-b' })
  // N26 (…_baskets_track_*; no CLI seed change): A1's team lead gives SEED-WO-0001's bundle 1 to A1's operator on the cutting tablet,
  // in each tenant (testing/basket-track.ts; the first row the plain one a copy may repeat).
  await seedBasketTrack({ db: factory, namespace: 'iso-a' })
  await seedBasketTrack({ db: factory, namespace: 'iso-b' })
  // ---- end session 5
  // ---- N22 (session 6, …_brand_privacy_*; no CLI seed change): P1 shares its prices with the designers, always, by its portal buyer,
  // in each tenant (testing/designer-share.ts; the first row the plain one a copy may repeat).
  await seedDesignerShare({ db: factory, namespace: 'iso-a' })
  await seedDesignerShare({ db: factory, namespace: 'iso-b' })
  // ---- end N22
  // …_designer_contact_* (no CLI seed change): the office member may write to P1, and has words that wait for the office on SEED-SO-0001, in each
  // tenant (testing/designer-contact.ts; the first rows the plain ones a copy may repeat).
  await seedDesignerContact({ db: factory, namespace: 'iso-a' })
  await seedDesignerContact({ db: factory, namespace: 'iso-b' })
  // Packages (…_packages_guards; no CLI seed change): P1's Package 1 on SEED-SO-0002 with its line, a closed offer, its steps and P1's
  // rule, in each tenant (testing/packages.ts; the first rows the plain ones a copy may repeat).
  await seedPackages({ db: factory, namespace: 'iso-a' })
  await seedPackages({ db: factory, namespace: 'iso-b' })
  // Pieces of SEED-SH-0001 that left our warehouse on their own (…_shipping_warehouse_parts_guards; no CLI seed change), in each tenant
  // (testing/warehouse-parts.ts; the first row the plain one a copy may repeat).
  await seedWarehouseParts({ db: factory, namespace: 'iso-a' })
  await seedWarehouseParts({ db: factory, namespace: 'iso-b' })
  // A basket in a carton, a press of the money page, a part of a company and two portal answers (no CLI seed change), in each tenant
  // (testing/baskets-presses-answers.ts).
  carton = await seedBasketsPressesAnswers({ db: factory, namespace: 'iso-a' })
  await seedBasketsPressesAnswers({ db: factory, namespace: 'iso-b' })
  // Messages of a chat that wait, and the OK under a message (no CLI seed change), in each tenant (testing/chat-waits-oks.ts).
  await seedChatWaitsOks({ db: factory, namespace: 'iso-a' })
  await seedChatWaitsOks({ db: factory, namespace: 'iso-b' })
  // Notes written at the door (…_door_notes_guards; no CLI seed change), in each tenant (testing/door-notes.ts).
  await seedDoorNotes({ db: factory, namespace: 'iso-a' })
  await seedDoorNotes({ db: factory, namespace: 'iso-b' })
  // Every seed of both tenants: under a full parallel run this takes more than a minute (B-TH-038: and over two on a machine
  // short of memory, 2026-11-17).
}, 300_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

// The generated cases compare tenants; here the rows on the other side of the wall belong to the SAME factory: a carton of its other site, and
// an answer of its other customer.
describe('the four tables of testing/baskets-presses-answers.ts, inside one factory', () => {
  it("a site's floor neither sees, takes out nor puts in a basket of a carton at another site", async () => {
    const other = { site: a.sites[1]!.id, basket: randomUUID() }
    // A row at the second site: a copy with the keys' checks off (no seed packs there), for the wall reads the row's own site and nothing else.
    const [row] = await admin(`SELECT to_jsonb(t) AS row FROM "ParcelBasket" t WHERE id = $1::uuid`, [carton.ids.basket])
    const put = 'INSERT INTO "ParcelBasket" SELECT * FROM jsonb_populate_record(NULL::"ParcelBasket", $1::jsonb)'
    const there = (id: string) => JSON.stringify({ ...(row!.row as object), id, siteId: other.site, bundleId: randomUUID() })
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query(put, [there(other.basket)])
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
    try {
      const seen = async (role: RuntimeRole) => (await query(role, 'SELECT id::text AS id FROM "ParcelBasket"')).map((each) => each.id)
      expect(await seen('factory_runtime')).toEqual(expect.arrayContaining([carton.ids.basket, other.basket]))
      expect(await seen('factory_floor_runtime')).toEqual([carton.ids.basket])
      expect(await execute('factory_floor_runtime', 'DELETE FROM "ParcelBasket" WHERE id = $1::uuid', other.basket)).toBe(0)
      await expect(onTheWall('"ParcelBasket"', () => execute('factory_floor_runtime', put, there(randomUUID())))).rejects.toThrow(RLS)
    } finally {
      await removeRow('"ParcelBasket"', '"id"', other.basket)
    }
  })

  it("a customer sees its own kept answers only, never another customer's of the same factory", async () => {
    const ids = async (role: RuntimeRole) => (await query(role, 'SELECT id::text AS id FROM "ApprovalAnswerHold" ORDER BY id')).map((each) => each.id)
    expect(await ids('factory_runtime')).toEqual([carton.ids.answer, carton.ids.answerOfP2])
    expect(await ids('factory_partner_runtime')).toEqual([carton.ids.answer])
  })
})

it('covers every classified table and every runtime role', () => {
  expect(classified.map(({ model }) => model.name).sort()).toEqual([
    'AbsenceCode',
    'AbsenceEntry',
    'AccidentLogEntry',
    'AccountMapping',
    'AccountingExport',
    'AccountingExportFile',
    'AccountingSettings',
    'ActualCostSettings',
    'AgreedPrice', // owr-b-1
    'AgreedPriceAsk', // owr-b-1
    'AgreedPriceStep', // owr-b-1
    'Alert',
    'AlertEvent',
    'AlertRoute',
    'AlertRule',
    'Appointment',
    'ApprovalAnswerHold',
    'ApprovalEvent',
    'ApprovalRequest',
    'ApprovalRule',
    'ApprovalTask',
    'AqlProfile',
    'AqlProfileAssignment',
    'AttendanceAnomaly',
    'AttendanceCorrection',
    'AttendanceDay',
    'AttendanceMonthClose',
    'AttentionAction',
    'AttentionActionLog',
    'AuditLog',
    'AuthorityNotice',
    'AuthorityRequest',
    'Badge',
    'BankAccount',
    'BankLine',
    'BankLineAside',
    'BankMatch',
    'BankStatement',
    'BasketFlag', // owb-fl0
    'BasketMove', // owb-b1
    'BasketRouteEdit', // owb-b1
    'BasketTrack', // session 5 N26
    'BomLine',
    'BomLineAlternate',
    'BomLineColour',
    'BomLineSize',
    'BrandBookAgreement', // owr-b-1
    'BrandCustomer', // owr-b-1 (D10)
    'BrandCustomerAddress', // owr-b-1 (D10)
    'BrandCustomerChange', // owr-b-1 (D10)
    'BrandCustomerContact', // owr-b-1 (D10)
    'BrandCustomerLink', // owr-b-1 (D10)
    'BrandCustomerOrder', // owr-b-1 (D10)
    'BrandCustomerPayment', // owr-b-1 (D10)
    'BrandOrderProduction',
    'BrandingSet',
    'Bundle',
    'BundleCoupon',
    'BundleReprint',
    'CalendarDay',
    'CallAlarm',
    'CallRing',
    'Capa',
    'CapaAction',
    'CapaSource',
    'CaptureAddress',
    'CarrierAccount',
    'CarrierCutOff',
    'CauseCode',
    'Certificate',
    'CertificateCoverage',
    'CertificateRenewal',
    'ChangeApproval',
    'ChangeOrder',
    'ChangeOrderItem',
    'ChangeRequest',
    'ChatFloorBridge', // session 5 N23
    'ChatFloorMember', // session 5 N23
    'ChatGroup', // owr-b-1
    'ChatGroupMember', // owr-b-1
    'ChatMention', // owr-b-1
    'ChatWait',
    'Chemical',
    'ClaimUse',
    'ClickingDie',
    'ClockEvent',
    'Colour',
    'Colourway',
    'Company',
    'CompanyBranding',
    'CompanyEInvoiceSettings',
    'CompanyPart',
    'Complaint',
    'ComplianceDocument',
    'ComplianceDocumentBatch',
    'ComplianceRequirement',
    'ComposerDraft',
    'CostOfSalesEntry',
    'CostPerMinuteCalc',
    'CostSheet',
    'CostSheetLine',
    'CostingSettings',
    'CountSchedule',
    'CreditCheck',
    'CrewMember',
    'CrewSession',
    'CronRun',
    'Currency',
    'CustomField',
    'CustomFieldValue',
    'CustomerFileAsk', // owr-b-1
    'CustomerMaterial',
    'CustomerRequirement',
    'CustomerStatementFigures',
    'CustomsDeclaration',
    'CutConsumption',
    'CutIssue',
    'CutIssueLine',
    'CutLog',
    'CutLogPiece',
    'CutOrder',
    'CutOrderLine',
    'CutReconciliation',
    'CutTicket',
    'DashboardLayout',
    'DataRequest',
    'Ddt',
    'DdtCancellation',
    'DeclarationOfIntent',
    'DefaultLocation',
    'DefectCode',
    'DeliveryTolerance',
    'Department', // owb-b1
    'DepositCancellationRule',
    'DepositRequest',
    'DesignerContact', // a factory designer's contact with a customer
    'DesignerPass',
    'DesignerShare', // session 6 N22
    'Device',
    'DeviceEnrolment',
    'DigestSetting',
    'DispatchAssignment',
    'DispatchManifest',
    'DispositionCode',
    'DistributorNotice',
    'DocumentLook', // how a company's papers look (config.json)
    'DocumentTemplate',
    'DoorNote', // goods at the door, in the words of who received them
    'DueTimer',
    'EarningsEntry',
    'EconomicOperatorRole',
    'EmailIdentity',
    'EmailOutbound',
    'EmailTemplate',
    'Employee',
    'EmployeeDepartment', // owr-s3-fin3
    'EmployeePastStay',
    'EmployeeSkill',
    'ErasureRecord',
    'EvidencePack',
    'ExchangeRate',
    'ExportJob',
    'ExportedDocument',
    'FabricRoll',
    'FactDaily',
    'FactHourly',
    'FileAsk', // B-OF-030
    'FileMarkup',
    'FileUploadSession',
    'FirstLoadStep',
    'FirstPiece',
    'FitnessJudgement',
    'FittingResult',
    'FloorLateWarning', // owb-b1
    'FloorRefusedAction',
    'FloorRoom', // owr-b-1
    'FloorScanRefusal',
    'FloorSession',
    'FloorSettings',
    'FloorSuggestion', // owb-fl0
    'FloorSyncEvent',
    'GarmentDowngrade',
    'GarmentLabelPrint',
    'GarmentLabelSpoil',
    'GarmentProtectorLot',
    'GarmentSerial',
    'GateEvent',
    'GeneratedDocument',
    'GoodsReceipt',
    'GoodsReceiptLine',
    'GradeRule',
    'GradeRuleStep',
    'GtinRange',
    'HandoverNote',
    'HealthPlan',
    'HealthVisit',
    'HeldScan',
    'HelpCall',
    'HelpCallComer',
    'HelpCallType',
    'Hide',
    'HideMark',
    'HideMeasure',
    'HoldPass', // owr-s5-c15 (#2671)
    'IdempotencyReceipt',
    'ImportJob',
    'ImportRow',
    'InProcessCheck',
    'InailFiling',
    'InboundEmail',
    'InboundWebhook',
    'IncentiveScheme',
    'Incident',
    'IncidentAction',
    'IncidentPerson',
    'IncomingComponentResult',
    'IncomingHideResult',
    'IncomingInspection',
    'IncomingRollResult',
    'Inquiry',
    'InquiryLine',
    'InsightsSettings',
    'Inspection',
    'InspectionAmendment',
    'InspectionCheckResult',
    'InspectionDefect',
    'InspectionMeasurement',
    'InspectionPlan',
    'InspectionPlanCheck',
    'InspectionPlanVersion',
    'InspectionTrigger',
    'InstructionAcknowledgement',
    'InstructionRecord',
    'IntegrationAccount',
    'IntegrationCall',
    'IntegrationErrorItem',
    'IntegrityCheckRun',
    'InterestReferenceRate',
    'InventorySettings',
    'Invitation',
    'Invoice',
    'InvoiceLine',
    'InvoiceRun',
    'Item',
    'ItemColour',
    'ItemGradeRule',
    'ItemPlanning',
    'ItemVariant',
    'KpiDefinition',
    'KpiUse',
    'LabResult',
    'LabelArtworkVersion',
    'LabelTemplate',
    'LabourDay',
    'LabourDispute',
    'LabourEdit',
    'LabourRate',
    'LandedCostAllocation',
    'LandedCostShare',
    'Lay',
    'LayRoll',
    'LeatherCostBasis',
    'LeatherGrade',
    'LeaverCase',
    'LeaverStep',
    'Line',
    'LineCapacity',
    'LineLoan',
    'LineTarget',
    'LinkDraft',
    'LinkEvidence',
    'LinkFile',
    'Location',
    'Lot',
    'LotDocument',
    'Machine',
    'MachineAuthorisation',
    'MachineCheckPlan',
    'MachineCheckResult',
    'MachineCheckType',
    'MachineClass',
    'MachineStatusEvent',
    'MachineSymptom',
    'MaintenanceJob',
    'MaintenanceRequest',
    'MarketProfile',
    'MaterialComplianceProfile',
    'MaterialCostUplift',
    'MaterialRequirement',
    'MaterialSubstitution',
    'MeasurementPagePlacement', // owr-s3-6 (rows: owr-s3-11)
    'MeasurementPoint',
    'MeasurementProfile',
    'MeasurementRule',
    'MeasurementSpec',
    'MeasurementSpecValue',
    'MeasurementTemplate',
    'Message',
    'MessageErasure', // owr-b-1
    'MessageHide', // owr-b-1
    'MessageMention',
    'MessageOk',
    'MessageTemplate',
    'MoneyPress',
    'MoqRule',
    'MrpActionMessage',
    'NcrConcession',
    'NcrContainmentAction',
    'NcrCostLine',
    'NcrDispositionLine',
    'NcrLink',
    'Nonconformance',
    'Notification',
    'NotificationDelivery',
    'NotificationPreference',
    'NotifiedBody',
    'NumberAllocation',
    'NumberBlock',
    'NumberBlockUse',
    'NumberSeries',
    'OffStandardCode',
    'OffStandardEntry',
    'OneOffLink',
    'Operation',
    'OperationChecklistResult',
    'OperationMachineSetting',
    'OperationScan',
    'OperationScanDefect',
    'OperationScanMember',
    'OperationTimeVersion',
    'OptionEffect',
    'OptionGroup',
    'OptionRule',
    'OptionValue',
    'OrderBrandPrice', // B-CP-005
    'OrderChangeRequest',
    'OrderChangeRequestLine',
    'OrderCostLine', // B-OM-019
    'OrderDeliverTo', // owr-b-1
    'OrderFreezeRule',
    'OrderGate',
    'OrderLineAsk', // s2-lines-tabs
    'OrderLineColumnUse', // owb-b1
    'OrderLineOwnValue', // owb-b1
    'OrderLineStructureKept', // owb-ssw
    'OrderPortalPerson', // owr-b-1
    'OrderPriceAcceptance', // B-OM-019
    'OrderPrint', // owb-b1
    'OrderSeen', // N15 (s3-page)
    'OrderStructure', // owb-ssw
    'OrderStructureOverride', // owb-ssw
    'OrderStructureRule', // owb-ssw
    'OrderStructureStep', // owr-b-1
    'OrderTeam', // owb-b1
    'OrgArea',
    'OutboxEvent',
    'OverheadRule',
    'OvertimeAgreement',
    'OvertimeEntry',
    'OvertimeRequest',
    'Package',
    'PackageLine',
    'PackageLineOffer',
    'PackageRule',
    'PackageStep',
    'PackagingDefault',
    'PackagingType',
    'Parcel',
    'ParcelBasket',
    'ParcelLine',
    'PartnerEmailPreference',
    'PartnerNoticeAck',
    'PartnerTask',
    'Party',
    'PartyAddress',
    'PartyChangeRequest',
    'PartyCompanyTerms',
    'PartyContact',
    'PartyHold',
    'PartyLineColumn', // owb-b1
    'PartyOfficePerson', // owb-b1
    'PartyPriceListAssignment',
    'PartyTaxIdentity',
    'PasswordReset',
    'PatternPiece',
    'PayPeriod',
    'PayablesSettings',
    'Payment',
    'PaymentAllocation',
    'PaymentIntent',
    'PaymentNotice', // owb-b1
    'PaymentProposal',
    'PaymentProposalLine',
    'PaymentReminder',
    'PaymentTerms',
    'PaymentWriteOff',
    'PayrollCodeMapping',
    'PayrollExport',
    'PayrollExportFile',
    'PayrollExportLayout',
    'PeopleLegalGate',
    'PeopleSettings',
    'PeriodLock',
    'PhoneAlarm',
    'Phrase',
    'PhraseTranslation',
    'Picklist',
    'PicklistValue',
    'PickupRequest',
    'PiecePaySwitch',
    'PieceRateEntry',
    'PieceRateTable',
    'PieceRateVersion',
    'PlanVersion',
    'PlannedWorkOrder',
    'PlanningException',
    'PlanningRun',
    'PlanningSettings',
    'PlantSettings',
    'PlyRun',
    'PoDateChange',
    'PointOfMeasure',
    'PortalOrderRequest',
    'PortalOrderRequestLine',
    'PortalOrderRequestPerson', // B-CP-005
    'PortalOrderRequestSize',
    'PortalSettings',
    'PortalSignInCode',
    'PpeIssue',
    'PpeItem',
    'PpeKitLine',
    'PpeRegisterEntry',
    'PpeTextApproval',
    'Prepack',
    'PrepackLine',
    'PriceBreak',
    'PriceList',
    'PriceListEntry',
    'PriceListVersion',
    'PrintJob',
    'Printer',
    'PrivacyDpia',
    'PrivacyNotice',
    'PrivacyNoticeText',
    'ProcessingActivity',
    'ProductRiskAssessment',
    'ProductRiskRow',
    'ProductSafetyInjury',
    'ProductSafetyReport',
    'ProductSettings',
    'ProductTypeProfile',
    'ProductionControlTest',
    'ProductionIssue',
    'ProductionSettings',
    'Project',
    'ProjectLink',
    'PromiseRecord',
    'ProtectedView',
    'ProtectorPlacement',
    'PurchaseOrder',
    'PurchaseOrderLine',
    'PurchaseOrderLineDelivery',
    'PurchaseOrderReminder',
    'PurchaseOrderRevision',
    'PurchasePriceVariance',
    'PurchaseRequest',
    'PurchasingSettings',
    'PushSubscription',
    'QualityAlertRule',
    'QualityHold',
    'QualityHoldGroup',
    'QualityRelease',
    'QualityReleaseReversal',
    'QualitySettings',
    'Quote',
    'QuoteAcceptance',
    'QuoteApproval',
    'QuoteLine',
    'QuoteLineDelivery',
    'QuoteLineOption',
    'QuoteLineSize',
    'QuoteTemplate',
    'QuoteTemplateLine',
    'QuoteTemplateLineOption',
    'QuoteVersion',
    'RateAcknowledgement',
    'RatePublication',
    'ReadLog',
    'ReasonCode',
    'RecallAction',
    'RecallProgress',
    'ReceiptDiscrepancy',
    'ReceivablesSettings',
    'RecordFollower',
    'RecordShare',
    'Refund',
    'RegulationOrStandard',
    'Reminder',
    'ReminderStop',
    'Remnant',
    'RepairEstimate',
    'RepairEstimateLine',
    'RepairOrder',
    'RepairStageEvent',
    'ReplacementRequest',
    'ReportRun',
    'ReportSubscription',
    'RequestRoutingRule',
    'RequiredDocumentRule',
    'RequirementPegging',
    'Reservation',
    'RestoreDrill',
    'RestrictedSubstance',
    'RetentionRule',
    'RetentionSweep',
    'ReturnAuthorisation',
    'ReturnFeeRule',
    'ReturnLabel',
    'ReturnLine',
    'ReturnPolicy',
    'ReturnPriceProposal', // s4
    'ReturnReceipt',
    'ReturnReceiptBack',
    'ReworkOrder',
    'RibaBatch',
    'RibaItem',
    'RiskAssessment',
    'RiskAssessmentSignature',
    'RiskAssessmentVersion',
    'RiskMeasure',
    'RlsNotice',
    'Role',
    'RoleAssignment',
    'RoleNotificationDefault',
    'RoleSheet',
    'RoleSheetItem',
    'RosterEntry',
    'RouteTemplate', // owb-pd2w
    'RouteTemplateStep', // owb-pd2w
    'RoutingOperation',
    'RoutingOperationSizeTime',
    'SafetyAppointment',
    'SafetyCourse',
    'SafetyDataSheet',
    'SafetyDeadline',
    'SalesOrder',
    'SalesOrderAmendment',
    'SalesOrderLine',
    'SalesOrderLineDelivery',
    'SalesOrderLineOption',
    'SalesOrderLineRoute', // owb-pd2w
    'SalesOrderLineSize',
    'SalesOrderMilestone',
    'SalesOrderStepSet', // N16 (s3-steps)
    'SalesSettings',
    'SampleComment',
    'SampleMeasurement',
    'SampleRound',
    'SampleShipment',
    'SampleSwatch',
    'SavedView',
    'ScanCodePlacement', // owb-ssw
    'ScanCorrectionRequest',
    'ScanPatternFinding',
    'ScheduleChange',
    'ScheduleSlot',
    'ScrapApproval',
    'ScrapReason',
    'SdiArchiveCopy',
    'SdiInboxItem',
    'SdiNotification',
    'SdiSubmission',
    'SearchEntry',
    'Season',
    'SecondaryProcess',
    'SecretValue',
    'SecurityEvent',
    'SecuritySettings',
    'SelfInvoice',
    'ServiceCase',
    'ServiceCaseLink',
    'Session',
    'ShadeGroup',
    'ShiftPattern',
    'ShiftSegment',
    'ShipNotice',
    'ShipNoticeHide',
    'ShipNoticeLine',
    'Shipment',
    'ShipmentHold',
    'ShipmentLine',
    'ShipmentWarehouseLeg', // owb-b1
    'ShipmentWarehousePart',
    'ShipmentWarehousePartLine',
    'ShippingMarkTemplate',
    'ShippingSettings',
    'Site',
    'Size',
    'SizeCurve',
    'SizeScale',
    'SizeSurcharge',
    'SizeWeight',
    'Skill',
    'StaffNoticeAck',
    'StampDutyQuarter',
    'StandardChange',
    'StandardCost',
    'Station',
    'StepUpAttempt',
    'StockCount',
    'StockCountLine',
    'StockCountScan',
    'StockMove',
    'StockValuation',
    'StoredFile',
    'Style',
    'StyleArtwork', // owr-b-1
    'StyleCuttingLoss',
    'StyleImage',
    'StyleOptionGroup',
    'StyleOtherCost', // owb-pd-lm7s
    'StyleRevision',
    'StyleRevisionFile',
    'StyleRoute', // owb-pd2w
    'StyleRouteStep', // owb-pd2w
    'StyleText',
    'SubcontractAgreement',
    'SubcontractBundle',
    'SubcontractConsumption',
    'SubcontractCostEntry',
    'SubcontractKitLine',
    'SubcontractOperation',
    'SubcontractOrder',
    'SubcontractProgressReport',
    'SubcontractReceipt',
    'SubcontractReceiptLine',
    'SubcontractReturnNotice',
    'SubcontractorCapacity',
    'SubstanceRule',
    'SupplierBankAccount',
    'SupplierClaim',
    'SupplierClaimLine',
    'SupplierDeclarationLine',
    'SupplierDeclarationRequest',
    'SupplierDocumentUpload',
    'SupplierInvoice',
    'SupplierInvoiceFile',
    'SupplierInvoiceLine',
    'SupplierInvoiceMatch',
    'SupplierItem',
    'SupplierQualification',
    'SupplierQuestionnaire',
    'SupplierQuestionnaireResponse',
    'Suppression',
    'SustainabilityClaim',
    'SvhcListVersion',
    'Task',
    'TaxCode',
    'Team',
    'TeamDayMissing', // owb-fl-lm4
    'TeamInbox',
    'TeamMember',
    'TeamRoom', // session 5 N24
    'TechnicalFile',
    'TechnicalFileItem',
    'Tenant',
    'TestPlanRule',
    'Thread',
    'ThreadPin',
    'ThreadRead',
    'TimesheetApproval',
    'TodayLayout',
    'TrackingEvent',
    'TrackingException',
    'TrainingAttendance',
    'TrainingRecord',
    'TrainingRequirement',
    'TrainingSession',
    'TransferLine',
    'TransferOrder',
    'TypeChangeReview',
    'User',
    'Variant',
    'ViesCheck',
    'ViewFollower',
    'WarehouseTask',
    'WhatIfScenario',
    'WorkCalendar',
    'WorkCentre',
    'WorkCentreCapacity',
    'WorkInstruction',
    'WorkInstructionMedia',
    'WorkInstructionStep',
    'WorkInstructionVersion',
    'WorkOrder',
    'WorkOrderChange', // B-SA-005
    'WorkOrderClose',
    'WorkOrderCostEntry',
    'WorkOrderHold',
    'WorkOrderKit',
    'WorkOrderMaterial',
    'WorkOrderOperation',
    'WorkOrderSize',
    'WorkOrderVariance',
    'Worker',
    'WorkerNoticeAck',
    'WorkerRole',
    'WorkerStatement',
    'WorkingTimeRule',
  ])
  expect(RUNTIME_ROLES).toHaveLength(4)
  expect(a.tenantId).not.toBe(b.tenantId)
})

// ---- B-TH-001 (T01, WALL-G17): brand B of the SAME factory. The generated cases below compare a role's rows with its scope's;
// here, for the five kinds a portal reads most, rows of a second party exist inside tenant A, P1's partner role reads none of
// them (not by id, not by party, not in a count), and the second brand's own partner session reads exactly its own: the wall
// is proven between two brands of one tenant by data, not only by the policy text.
describe('T01 a second brand in the same factory', () => {
  const partner = (party: string, actor: string) => ({ audience: 'partner' as const, tenantId: a.tenantId, actorId: actor, partyId: party })
  const asParty = <T>(party: string, actor: string, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(partner(party, actor), work)
  const idsOf = (table: string): string[] =>
    ({
      Thread: [second.threadId],
      Message: [...second.messageIds],
      SalesOrder: [second.salesOrderId],
      StoredFile: [second.fileId],
      Notification: [second.notificationId],
      ThreadRead: [second.threadReadId],
    })[table]!

  it.each([...SECOND_BRAND_TABLES])('%s: the second brand’s rows sit in tenant A; P1’s portal reads none of them', async (table) => {
    const ids = idsOf(table)
    const [{ n }] = (await admin(`SELECT count(*)::int AS n FROM ${q(table)} WHERE "tenantId" = $1::uuid AND "partyId" = $2::uuid AND id = ANY($3::uuid[])`, [a.tenantId, second.partyId, ids])) as [{ n: number }]
    expect(n).toBe(ids.length)
    // P1's partner session: not by id, not by the party, not in a count of the tenant's rows.
    expect(await query('factory_partner_runtime', `SELECT id FROM ${q(table)} WHERE id = ANY($1::uuid[])`, ids)).toEqual([])
    expect(await query('factory_partner_runtime', `SELECT id FROM ${q(table)} WHERE "partyId" = $1::uuid`, second.partyId)).toEqual([])
    const seen = await query('factory_partner_runtime', `SELECT DISTINCT "partyId"::text AS party FROM ${q(table)}`)
    expect(seen.map((row) => row.party)).toEqual([partyId])
    // Not vacuous: the second brand's own session reads exactly its own rows, and none of P1's.
    const own = await asParty(second.partyId, second.userId, (client) => client.$queryRawUnsafe<{ id: string; party: string }[]>(`SELECT id::text AS id, "partyId"::text AS party FROM ${q(table)}`))
    expect(own.map((row) => row.id).sort()).toEqual([...ids].sort())
    expect(new Set(own.map((row) => row.party))).toEqual(new Set([second.partyId]))
  })

  it('P1’s portal cannot write into the second brand’s thread, nor move its own message there', async () => {
    const message = (thread: string, party: string) =>
      execute(
        'factory_partner_runtime',
        `INSERT INTO "Message" (id, "threadId", "partyId", direction, audience, channel, "authorKind", "authorName", "bodyText", at) VALUES ($1::uuid, $2::uuid, $3::uuid, 'INBOUND', 'PARTNER', 'APP', 'PARTY', 'Not mine', 'Not mine.', now())`,
        randomUUID(),
        thread,
        party,
      )
    await expect(message(second.threadId, second.partyId)).rejects.toThrow(RLS)
    await expect(message(second.threadId, partyId)).rejects.toThrow()
    expect((await admin(`SELECT count(*)::int AS n FROM "Message" WHERE "threadId" = $1::uuid`, [second.threadId]))[0]!.n).toBe(second.messageIds.length)
  })
})
// ---- end B-TH-001

describe.each(classified)('$model.name', ({ model, ownership }) => {
  const table = q(model.table)
  const pk = model.uniques[0]?.[0] as string
  const keyColumns = ownership.keyColumns ?? {}

  describe.each([...RUNTIME_ROLES])('as %s', (role) => {
    const access = ownership.access[role]
    const privileges = new Set(access?.privileges ?? [])
    const hidden = new Set(access?.hiddenColumns ?? [])
    const visible = model.columns.filter((column) => !hidden.has(column))
    // B-W2b-363: a write-only column is written (insert, update) but never read back.
    const writeOnly = new Set(access?.writeOnlyColumns ?? [])
    const readable = visible.filter((column) => !writeOnly.has(column))
    // The platform role has no tenant: its policies see every row.
    const keys: PolicyKeyName[] = role === PLATFORM_ROLE ? [] : [...WALL, ...((access?.scopedBy ?? []) as PolicyKeyName[])]
    // The values exist only once the seed ran, so they are read inside the tests.
    const filter = keys.map((key) => ({ column: keyColumns[key] as string, type: POLICY_KEYS[key].type, value: () => keyValue(key) }))
    const keysInside = filter.map((entry, index) => `${q(entry.column)} = $${index + 1}::${entry.type}`).join(' AND ') || 'true'
    /** The role's value filters (onlyValues): a column and the only values its rows may hold (plain names, checked by db-kit). */
    const only = Object.entries(access?.onlyValues ?? {}).map(([column, list]) => ({ column, sql: `${q(column)}::text IN (${list.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ')})` }))
    const inside = [keysInside, ...only.map((entry) => entry.sql)].join(' AND ')
    const values = () => filter.map((entry) => entry.value())
    /** The first row matching `where`, whose `$n` parameters are the scope's values (or `params`, when given). */
    const rowOf = async (where: string, params: unknown[] = values()): Promise<Record<string, unknown>> => {
      const [row] = await admin(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE ${where} ORDER BY ${q(pk)} LIMIT 1`, params)
      expect(row, `a ${model.name} row ${where}`).toBeDefined()
      return row!.row as Record<string, unknown>
    }
    /**
     * A copy of a row that breaks no unique key: a new id, every unique text column suffixed, and every unique number
     * and date moved out of the seeded range (a NULL stays NULL).
     */
    const copyOf = (row: Record<string, unknown>): Record<string, unknown> => {
      const copy: Record<string, unknown> = { ...row, [pk]: randomUUID() }
      for (const unique of model.uniques) {
        for (const column of unique) {
          const field = model.fields.find((entry) => entry.column === column)
          if (field?.type === 'String' && field.nativeType !== 'Uuid' && row[column] !== null) copy[column] = `${String(row[column])}-copy-${randomUUID().slice(0, 8)}`
          // A number in a unique key (a row number) moves out of the seeded range.
          if (field?.type === 'Int' && row[column] !== null) copy[column] = Number(row[column]) + 1_000_000
          // So does a date or time in one (a validity start): a thousand years later.
          if (field?.type === 'DateTime' && row[column] !== null) {
            const later = new Date(String(row[column]))
            later.setUTCFullYear(later.getUTCFullYear() + 1000)
            copy[column] = field.nativeType === 'Date' ? later.toISOString().slice(0, 10) : later.toISOString()
          }
        }
      }
      return copy
    }
    // Only the columns the role may see: a hidden column has no grant, so its row takes the column's default (B-W2b-79:
    // the floor inserts holds without QualityHold.nextStep).
    const insertColumns = visible.map(q).join(', ')
    const insertSql = `INSERT INTO ${table} (${insertColumns}) SELECT ${insertColumns} FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`
    const insert = (copy: Record<string, unknown>) => {
      const code = overrideCodeOf(model.name, copy) // owr-s5-c15
      if (code === null) return execute(role, insertSql, JSON.stringify(copy))
      return insertOverridden(role, code, insertSql, JSON.stringify(copy))
    }

    if (!access) {
      it('has no privilege at all', async () => {
        await expect(query(role, `SELECT 1 FROM ${table} LIMIT 1`)).rejects.toThrow(DENIED)
        await expect(execute(role, `INSERT INTO ${table} (${q(pk)}) VALUES (NULL)`)).rejects.toThrow(DENIED)
        await expect(execute(role, `UPDATE ${table} SET ${q(pk)} = ${q(pk)} WHERE false`)).rejects.toThrow(DENIED)
        await expect(execute(role, `DELETE FROM ${table} WHERE false`)).rejects.toThrow(DENIED)
      })
      return
    }

    if (privileges.has('select')) {
      it(`reads exactly the rows inside its scope (${keys.join(', ') || 'every row'})`, async () => {
        expect(visible).toContain(pk)
        const seen = await query(role, `SELECT ${q(pk)}::text AS id FROM ${table}`)
        const expected = await admin(`SELECT ${q(pk)}::text AS id FROM ${table} WHERE ${inside}`, values())
        expect(expected.length).toBeGreaterThan(0)
        expect(seen.map((row) => row.id).sort()).toEqual(expected.map((row) => row.id).sort())
        // Not vacuous: for every key of the scope, rows on the other side of it exist and stay hidden.
        for (const entry of filter) {
          const [{ n }] = (await admin(`SELECT count(*)::int AS n FROM ${table} WHERE ${q(entry.column)} <> $1::${entry.type}`, [entry.value()])) as [{ n: number }]
          expect(n, `${model.name} rows outside ${entry.column}`).toBeGreaterThan(0)
        }
        // And for every value filter, rows inside the keys but of another value exist and stay hidden.
        for (const entry of only) {
          const [{ n }] = (await admin(`SELECT count(*)::int AS n FROM ${table} WHERE ${keysInside} AND NOT (${entry.sql})`, values())) as [{ n: number }]
          expect(n, `${model.name} rows of ${entry.column} values outside the role's`).toBeGreaterThan(0)
        }
        if (filter.length === 0 && only.length === 0) expect(new Set(seen.map((row) => row.id)).size).toBe((await admin(`SELECT 1 FROM ${table}`)).length)
      })

      if (hidden.size > 0 || writeOnly.size > 0) {
        it(`cannot read its hidden or write-only columns (${[...hidden, ...writeOnly].join(', ')})`, async () => {
          for (const column of [...hidden, ...writeOnly]) await expect(query(role, `SELECT ${q(column)} FROM ${table} LIMIT 1`)).rejects.toThrow(DENIED)
          const delegate = (client: FactoryClient) =>
            (client as unknown as Record<string, { findMany: (args?: unknown) => Promise<unknown[]> }>)[model.name[0]!.toLowerCase() + model.name.slice(1)]!
          // Prisma's default select names every column, so a forgotten `select` fails loudly.
          await expect(as(role, (client) => delegate(client).findMany())).rejects.toThrow(DENIED)
          const rows = await as(role, (client) => delegate(client).findMany({ select: Object.fromEntries(readable.map((column) => [column, true])) }))
          expect(rows.length).toBeGreaterThan(0)
        })
      }
    } else {
      it('cannot select', async () => {
        await expect(query(role, `SELECT ${q(pk)} FROM ${table} LIMIT 1`)).rejects.toThrow(DENIED)
      })
    }

    if (privileges.has('insert')) {
      it('cannot insert a row outside its scope; the same insert inside it works', async () => {
        if (filter.length > 0) {
          const outside = copyOf(await rowOf(`NOT (${inside})`))
          if (GUARD_FIRST.has(model.name)) {
            await expect(insert(outside)).rejects.toThrow()
            await expect(onTheWall(table, () => insert(outside))).rejects.toThrow(RLS)
          } else await expect(insert(outside)).rejects.toThrow(RLS)
        }
        for (const entry of only) await expect(insert(copyOf(await rowOf(`${keysInside} AND NOT (${entry.sql})`)))).rejects.toThrow(RLS)
        const own = await adjustCopy(model.name, copyOf(await rowOf(inside))) // B-CP-005
        // owr-s5-c15: not vacuous — the same copy inside the scope WITHOUT the declared override is refused in the guard's words.
        if (overrideCodeOf(model.name, own) !== null) await expect(execute(role, insertSql, JSON.stringify(own))).rejects.toThrow(OVERRIDE_NEEDED)
        expect(await insert(own)).toBe(1)
        await removeRow(table, q(pk), own[pk])
      })
    } else {
      it('cannot insert', async () => {
        await expect(execute(role, `INSERT INTO ${table} (${q(pk)}) VALUES (NULL)`)).rejects.toThrow(DENIED)
      })
    }

    if (privileges.has('update')) {
      it('updates no row outside its scope and cannot move a row out of it', async () => {
        const column = q(readable.find((name) => name !== pk && !Object.values(keyColumns).includes(name)) ?? pk)
        const touch = (id: unknown) => execute(role, `UPDATE ${table} SET ${column} = ${column} WHERE ${q(pk)} = $1::uuid`, id)
        const own = await rowOf(inside)
        const guardFirst = GUARD_FIRST.has(model.name)
        const bare = <T>(work: () => Promise<T>): Promise<T> => (guardFirst ? onTheWall(table, work) : work())
        expect(await bare(() => touch(own[pk]))).toBe(1)
        if (filter.length > 0) {
          const other = await rowOf(`NOT (${inside})`)
          expect(await touch(other[pk])).toBe(0)
          expect(await bare(() => touch(other[pk]))).toBe(0)
          for (const entry of filter) {
            const away = await rowOf(`${q(entry.column)} <> $1::${entry.type}`, [entry.value()])
            const move = () => execute(role, `UPDATE ${table} SET ${q(entry.column)} = $1::${entry.type} WHERE ${q(pk)} = $2::uuid`, away[entry.column], own[pk])
            if (guardFirst) await expect(move()).rejects.toThrow()
            await expect(bare(move)).rejects.toThrow(RLS)
          }
        }
        // Nor to a value outside its own: a row of another value it may not see is not touched, and none is made.
        for (const entry of only) {
          const away = await rowOf(`${keysInside} AND NOT (${entry.sql})`)
          expect(await touch(away[pk])).toBe(0)
          // A value filter's column is text or an enum (db-kit compares it as text).
          const type = model.fields.find((field) => field.column === entry.column)?.type
          // N15 (s3-page): or a yes / no (OrderSeen.portal).
          const cast = type === 'String' ? 'text' : type === 'Boolean' ? 'text::boolean' : `text::${q(type ?? 'text')}`
          await expect(execute(role, `UPDATE ${table} SET ${q(entry.column)} = $1::${cast} WHERE ${q(pk)} = $2::uuid`, String(away[entry.column]), own[pk])).rejects.toThrow(RLS)
        }
      })
    } else {
      it('cannot update', async () => {
        await expect(execute(role, `UPDATE ${table} SET ${q(pk)} = ${q(pk)} WHERE false`)).rejects.toThrow(DENIED)
      })
    }

    if (privileges.has('delete')) {
      it('deletes no row outside its scope', async () => {
        if (filter.length === 0) return
        const other = await rowOf(`NOT (${inside})`)
        expect(await execute(role, `DELETE FROM ${table} WHERE ${q(pk)} = $1::uuid`, other[pk])).toBe(0)
      })
    } else {
      it('cannot delete', async () => {
        await expect(execute(role, `DELETE FROM ${table} WHERE false`)).rejects.toThrow(DENIED)
      })
    }
  })
})
