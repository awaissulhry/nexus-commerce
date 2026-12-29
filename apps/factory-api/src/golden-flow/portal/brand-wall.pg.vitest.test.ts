import { issuesInBoth } from '@nexus/factory-domain/core/errors'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { ErrorReport } from '@nexus/factory-domain/observability/report'
import { addDays } from '@nexus/factory-domain/planning/buy'
import { FakePaymentProvider } from '../../adapters/payment-fake/fake'
import { textOf } from '../../adapters/ses/fake'
import { createPaymentsRuntime, usePayments } from '../../modules/payments/online/runtime'
import { portalSendContract } from '../../modules/sales/safety-reports/contract'
import { createErrorTracker, useErrorTracker } from '../../observability/tracker'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { useInbound } from '../../platform/inbound/providers'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { portalFilterSources } from '../../platform/list-filters/portal'
import { freshGuard } from '../../platform/auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, stepUp } from '../../platform/auth/sessions/testing/harness'
import { fakeScanner } from '../../platform/files/scan/fake'
import { useScanner } from '../../platform/files/scan/service'
import type { EventHandler } from '../../platform/outbox/dispatch'
import { standardReasonsForNewTenants } from '../../platform/reasons/standard'
import type { SearchIndexer } from '../../platform/search/indexer'
import { indexNewTenants } from '../../platform/search/indexing'
import { admin, announce, ok, pdf, person, putBytes, QUIET, startWorld, stepped, type Person, type World } from '../testing/world'
import { everyHandler, searchIndexers, settler } from '../daily/testing/day'
import { addressesOf, asBrand, BRAND_ALPHA, BRAND_BETA, findMarkers, mailText, markersOf, setUpBrand, viaBrandLink, type BrandInWorld, type Marker, type Seen } from './testing/two-brands'
// B-CP-080: Brand Alpha's own team and the scan of its draft order.
import { addBrandPerson, BRAND_ALPHA_TEAM, teamMarkers } from './testing/two-brands'

/**
 * B-TH-002 — THE BRAND-WALL HARNESS (threads plan TH-0, §0; Owner rule 2026-11-16: "One brand must not be able to see anything
 * related to any other brand. But we, as the production unit, should be able to see it all. And manage it all as well."): two
 * brands in ONE factory, through the HTTP routes, on the W1 golden world (../testing/world.ts: every base seed, the real app and
 * sign-in, every outside provider FAKE) with the worker's handlers run in-process.
 *
 *   B   the sales office makes seeded customer P1 into Brand Alpha (brand A) and P3 into Brand Beta (brand B): names, contact,
 *       address, portal opened, each brand's admin signed in (./testing/two-brands.ts). Brand Alpha writes in its order's thread,
 *       gets its tech pack on the portal and by mail, sends a reorder request; Brand Beta gets a quote, accepts it by link into
 *       an order, writes in its thread, and the office shares its order with Beta's contact by link (brand B's link session).
 *   B04 (B-CP-080, customer page plan C5–C7) Brand Alpha's draft order: its Designer starts it (a described line, a made-to-measure
 *       line whose riders are in a measurement sheet, a logo) and asks its factory designer once; the office reads it read-only
 *       before Send; its Buyer adds Your price and sends it; the office maps it by the line map (a quote: made to measure comes
 *       first as a quote; the logo carried, the sheet kept on the request); a second draft becomes an order and the customer's
 *       prices land on it by the map (no price key sent).
 *   B05 packages: the office opens them for its customers; Brand Alpha asks for one, to its own customer's address; Brand Beta, whose own
 *       door is open as well, finds nothing of it.
 *   T02 every GET route whose manifest audiences include `partner` or `link` — found BY AUDIENCE in the app's route registry,
 *       never by path prefix, so every later route is in the sweep by itself — called as Brand Beta with Brand Alpha's ids
 *       (partner routes with Beta's portal session, link routes with Beta's link session): each answers "not found" (or another
 *       refusal) or holds nothing of Brand Alpha. A route with a path parameter the sweep has no ids for fails the step: name its
 *       ids below.
 *   T02s every GET of the partner audience called as Brand Alpha with ITS OWN ids: no office series (SO- / RQ- / SH-; the bank text of an own deposit alone names one), and none of
 *       the office-only values planted on one of its orders (the line's floor note, the order's office note, the line's and the
 *       order's cost, the target margin) in any answer; no portal GET fails (a read of a column hidden from the partner role is a 500).
 *   T03 an office person limited to Brand Beta cannot open Brand Alpha's portal preview.
 *   T05 Brand Beta's orders, messages and notices never move Brand Alpha's Home numbers.
 *   T31 Brand Beta never receives a document of Brand Alpha by mail, portal or link.
 *   T33 a safety report's answer holds its number and words only.
 *   T00 the name scan: every answer, mail and link page Brand Beta got (and every one Brand Alpha got, the other way) holds none
 *       of the other brand's names, codes, numbers, file names, addresses or record ids.
 *   Z   no route answered 500 during the flow.
 *
 * The factory itself sees both (the office reads both brands' orders: the control). SQL only reads ids and asserts: no step is
 * made by SQL. The one exception (owr-s2-fx4): T02s plants its office-only values on one order and line by SQL (no route writes a
 * floor note, an office note, costs and a margin on one confirmed order) and puts the rows back as they were after the sweep. Every name, address and figure is made up. Run with `node scripts/factory/golden-flow.mjs portal`.
 */

let w: World
let handlers: readonly EventHandler[]
let indexers: readonly SearchIndexer[]
let settle: () => Promise<string[]>
type Json = Record<string, any>
const P = {} as Record<'owner' | 'admin' | 'sales' | 'manager' | 'inspector', Person>
let alpha: BrandInWorld
let beta: BrandInWorld
/** Every answer a brand's portal person or link got: what the scan reads. */
const seen: Seen[] = []
/** What the API reported as unexpected (a 500) during the flow: none at the end. */
const unexpected: ErrorReport[] = []
const G = {} as Record<string, any>
const id = (key: string) => w.id(key)
const companyA = () => id('company:A')
const today = () => businessDate(new Date())
const P1 = () => id('party:P1')
const P3 = () => id('party:P3')

/** A file of a record through the real routes: announced (shared as asked), its bytes sent, completed. */
async function upload(who: Person, owner: Json, name: string): Promise<string> {
  const body = pdf(name)
  const announced = await ok(who, 'POST', '/files', { companyId: companyA(), kind: 'DOCUMENT', ...owner, ...announce(name, body) }, 201)
  await putBytes(w, announced, body)
  expect((await ok(who, 'POST', `/files/${announced.file.id}/complete`)).file.status).toBe('AVAILABLE')
  return announced.file.id as string
}

/** The token of the newest mail of a template to an address. */
function tokenOf(template: string, to: string): string {
  const mail = w.h.ses.mails.filter((entry) => entry.templateKey === template && entry.to.includes(to)).at(-1)
  if (!mail) throw new Error(`no ${template} mail to ${to} (mails: ${w.h.ses.mails.map((entry) => `${entry.templateKey} to ${entry.to.join(',')}`).join('; ')})`)
  const token = /#token=(\S+)/.exec(textOf(mail.raw))?.[1]
  if (!token) throw new Error(`the ${template} mail to ${to} holds no token`)
  return decodeURIComponent(token)
}

/** Brand Alpha's Home as its admin reads it: the counts by key, the waiting items and the badges. */
async function alphaHome(): Promise<Json> {
  const home = await asBrand(alpha, seen, 'GET', '/portal/home')
  return { counts: Object.fromEntries((home.counts as Json[]).map((count) => [count.key, count.value])), waiting: (home.waiting as Json[]).map((item) => item.id ?? item.key ?? JSON.stringify(item)), badges: home.badges }
}

// ---- T02: the sweep by audience ------------------------------------------------------------------------------------------------

/** A GET of the partner or link audience the sweep does not call, and why (each proven elsewhere). */
const NOT_SWEPT: Readonly<Record<string, string>> = {
  'GET /portal/live': 'a live stream (SSE) that never ends; another party’s live message is dropped: factory-domain portal/notifications/notifications.vitest.test.ts',
}

/** Brand Alpha's ids for every path parameter of the partner and link GETs (SQL reads only). */
async function alphaIds(): Promise<Record<string, string[]>> {
  const ids = async (sql: string, values: unknown[] = [P1()]) => (await admin<{ id: string }>(w, sql, values)).map((row) => row.id)
  const orders = await ids(`SELECT id::text AS id FROM "SalesOrder" WHERE "partyId" = $1 ORDER BY number`)
  return {
    orderId: orders,
    requestId: [
      ...(await ids(`SELECT id::text AS id FROM "ApprovalRequest" WHERE "partyId" = $1 ORDER BY id LIMIT 4`)),
      ...(await ids(`SELECT id::text AS id FROM "PortalOrderRequest" WHERE "partyId" = $1 ORDER BY id LIMIT 4`)),
      // B-CP-080: Brand Alpha's draft orders of B04 (a quote's, an order's) are swept too.
      ...[G.alphaDraft?.id, G.alphaOrderDraft?.id].filter((entry): entry is string => typeof entry === 'string'),
    ],
    fileId: await ids(
      `SELECT id::text AS id FROM "StoredFile" WHERE "partyId" = $1 OR ("recordType" = 'SalesOrder' AND "recordId" = ANY($2::uuid[])) ORDER BY "partyId" NULLS LAST, id LIMIT 10`,
      [P1(), orders],
    ),
    userId: await ids(`SELECT id::text AS id FROM "User" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    // owr-s2-fx4: GET /portal/chat/people/:personKey (S1's chat profile; a person's key is `u:<user id>`) — Brand Alpha's people.
    personKey: (await ids(`SELECT id::text AS id FROM "User" WHERE "partyId" = $1 ORDER BY id LIMIT 3`)).map((user) => `u:${user}`),
    // owr-s2-fx4: GET /portal/brand-book/customers/:id (S3's brand book, D10: the brand's own customers) — Brand Alpha's (seeded).
    id: await ids(`SELECT id::text AS id FROM "BrandCustomer" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    styleId: await ids(`SELECT id::text AS id FROM "Style" WHERE "brandPartyId" = $1 ORDER BY id LIMIT 3`),
    intentId: await ids(`SELECT id::text AS id FROM "PaymentIntent" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    returnId: await ids(`SELECT id::text AS id FROM "ReturnAuthorisation" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    complaintId: await ids(`SELECT id::text AS id FROM "Complaint" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    repairId: await ids(`SELECT id::text AS id FROM "RepairOrder" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    caseId: [
      ...(await ids(`SELECT id::text AS id FROM "ReturnAuthorisation" WHERE "partyId" = $1 ORDER BY id LIMIT 2`)),
      ...(await ids(`SELECT id::text AS id FROM "Complaint" WHERE "partyId" = $1 ORDER BY id LIMIT 2`)),
    ],
    caseType: ['RETURN', 'COMPLAINT'],
    // Supplier-side records (another party, not a brand): a customer's session is refused them as a kind, with any id.
    purchaseOrderId: await ids(`SELECT id::text AS id FROM "PurchaseOrder" WHERE "partyId" <> $1 ORDER BY id LIMIT 2`, [P3()]),
    shipNoticeId: await ids(`SELECT id::text AS id FROM "ShipNotice" WHERE "partyId" <> $1 ORDER BY id LIMIT 2`, [P3()]),
    subcontractOrderId: await ids(`SELECT id::text AS id FROM "SubcontractOrder" WHERE "partyId" <> $1 ORDER BY id LIMIT 2`, [P3()]),
    // A supplier's claim: every door of it, tried by a supplier, a workshop and customers, is modules/purchasing/claims/wall.pg.
    claimId: await ids(`SELECT id::text AS id FROM "SupplierClaim" WHERE "partyId" <> $1 ORDER BY id LIMIT 2`, [P3()]),
    period: [today().slice(0, 7), today().slice(0, 4)],
    // B-TH-103: Brand Alpha's requests (GET /portal/inquiries/:inquiryId).
    inquiryId: await ids(`SELECT id::text AS id FROM "Inquiry" WHERE "partyId" = $1 ORDER BY id LIMIT 4`),
    // B-TH-069 / B-TH-072: Brand Alpha's projects (GET /portal/projects/:projectId/news; the seed's SEED-PRJ-001 and -003).
    projectId: await ids(`SELECT id::text AS id FROM "Project" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
    // B-PR-19: inspections of Brand Alpha's goods (GET /portal/production/:orderId/quality/report/:inspectionId).
    inspectionId: await ids(`SELECT DISTINCT i.id::text AS id FROM "Inspection" i JOIN "WorkOrderSize" c ON c."workOrderId" = i."workOrderId" WHERE c."partyId" = $1 ORDER BY 1 LIMIT 3`),
    // s4 (review #2): Brand Alpha's return rows (/portal/returns/:returnId/lines/:lineId…: its rows, their amounts and history).
    lineId: await ids(`SELECT l.id::text AS id FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r.id = l."returnId" WHERE r."partyId" = $1 ORDER BY l.id LIMIT 3`),
    // Packages a customer asks for: Brand Alpha's (GET /portal/packages/:packageId; B05 opens the door for both brands and asks for one).
    packageId: await ids(`SELECT id::text AS id FROM "Package" WHERE "partyId" = $1 ORDER BY id LIMIT 3`),
  }
}

/** Where Brand Alpha's package goes (B05): its own customer's name and address and its word to the factory, made up. */
const ALPHA_RECEIVER = { name: 'Alpha Riding Club Madeupton', lines: '9 Made-up Paddock Lane', word: 'Alpha asks: please put the red stickers on the box' } as const
const packageMarkers = (): Marker[] => [
  ...Object.values(ALPHA_RECEIVER).map((text) => ({ label: 'package', text })),
  ...(G.alphaPackage ? [{ label: 'package id', text: G.alphaPackage as string }] : []),
]

/** owr-s2-9c: an office series in an answer (SEED-SO-0001, RQ-0012, SH-0004 …): the portal never reads one. */
const OFFICE_SERIES = /\b(SO|RQ|SH)-\d/

/**
 * owr-s2-fx4 (the owr-s2-fx3 leak: the portal order record sent SalesOrderLine.note, the office's "For the floor — no prices"
 * note): the office-only values T02s plants on one of Brand Alpha's orders and one of its goods lines. Made-up words and figures no
 * seed or step holds. Each value with every form an answer could show it in (stored, rounded to cents, major units, with
 * thousands marks): none may appear in any portal answer.
 */
const OFFICE_ONLY = {
  /** SalesOrderLine.note (@internal; hidden from the partner role since owr-s2-fx4). */
  lineNote: 'Wall check fx4: stitch the left sleeve twice, for the floor only',
  /** SalesOrder.internalNote (@internal). */
  internalNote: 'Wall check fx4: the margin is thin, push the tannery, office only',
  /** SalesOrderLine.unitCost (@grain cost), as stored (numeric 18,6). */
  unitCost: '7319.468213',
  /** SalesOrderLine.costAmount (@grain cost), minor units. */
  lineCost: 73_194_682,
  /** SalesOrder.costAmount (@grain cost), minor units. */
  orderCost: 64_281_937,
  /** SalesOrder.targetMarginPct (@grain margin), as stored (numeric 7,4). */
  targetMarginPct: '61.7319',
} as const

/** What a portal answer must never hold of OFFICE_ONLY: each value in every form it could be shown in. */
const OFFICE_ONLY_FORMS: readonly { readonly what: string; readonly text: string }[] = [
  { what: 'the line’s floor note (SalesOrderLine.note)', text: OFFICE_ONLY.lineNote },
  { what: 'the line’s floor note (SalesOrderLine.note)', text: 'stitch the left sleeve twice' },
  { what: 'the order’s office note (SalesOrder.internalNote)', text: OFFICE_ONLY.internalNote },
  { what: 'the order’s office note (SalesOrder.internalNote)', text: 'push the tannery' },
  ...['7319.468213', '7319.47', '7,319.47', '7.319,47'].map((text) => ({ what: 'the line’s unit cost (SalesOrderLine.unitCost)', text })),
  ...['73194682', '731946.82', '731,946.82', '731.946,82'].map((text) => ({ what: 'the line’s cost (SalesOrderLine.costAmount)', text })),
  ...['64281937', '642819.37', '642,819.37', '642.819,37'].map((text) => ({ what: 'the order’s cost (SalesOrder.costAmount)', text })),
  ...['61.7319', '61.73', '0.617319'].map((text) => ({ what: 'the order’s target margin (SalesOrder.targetMarginPct)', text })),
]

/** One of Brand Alpha's orders whose lines may change (SEED-SO-0001 first) and its first goods line, with what they hold now. */
interface PlantedRow {
  readonly orderId: string
  readonly lineId: string
  readonly internalNote: string | null
  readonly orderCost: number | null
  readonly margin: string | null
  readonly note: string | null
  readonly unitCost: string | null
  readonly lineCost: number | null
}

/** owr-s2-fx4: plants OFFICE_ONLY on one of Brand Alpha's orders and lines (as the admin login); returns the rows as they were. */
async function plantOfficeOnly(): Promise<PlantedRow> {
  const [row] = await admin<PlantedRow>(
    w,
    `SELECT o.id::text AS "orderId", l.id::text AS "lineId", o."internalNote" AS "internalNote", o."costAmount" AS "orderCost",
            o."targetMarginPct"::text AS margin, l.note AS note, l."unitCost"::text AS "unitCost", l."costAmount" AS "lineCost"
       FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."tenantId" = o."tenantId" AND l."orderId" = o.id
      WHERE o."partyId" = $1 AND o.status IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PENDING_APPROVAL') AND l.kind <> 'FEE'
      ORDER BY (o.id = $2::uuid) DESC, o.number, l.seq
      LIMIT 1`,
    [P1(), id('sales:SO1')],
  )
  if (!row) throw new Error('Brand Alpha has no order whose lines may change: T02s would plant nothing and prove nothing')
  await admin(w, `UPDATE "SalesOrderLine" SET note = $2, "unitCost" = $3::numeric, "costAmount" = $4 WHERE id = $1::uuid`, [row.lineId, OFFICE_ONLY.lineNote, OFFICE_ONLY.unitCost, OFFICE_ONLY.lineCost])
  await admin(w, `UPDATE "SalesOrder" SET "internalNote" = $2, "costAmount" = $3, "targetMarginPct" = $4::numeric WHERE id = $1::uuid`, [row.orderId, OFFICE_ONLY.internalNote, OFFICE_ONLY.orderCost, OFFICE_ONLY.targetMarginPct])
  return row
}

/** owr-s2-fx4: puts the planted order and line back as they were. */
async function unplantOfficeOnly(row: PlantedRow): Promise<void> {
  await admin(w, `UPDATE "SalesOrderLine" SET note = $2, "unitCost" = $3::numeric, "costAmount" = $4 WHERE id = $1::uuid`, [row.lineId, row.note, row.unitCost, row.lineCost])
  await admin(w, `UPDATE "SalesOrder" SET "internalNote" = $2, "costAmount" = $3, "targetMarginPct" = $4::numeric WHERE id = $1::uuid`, [row.orderId, row.internalNote, row.orderCost, row.margin])
}

/** owr-s2-9c: Brand Alpha's sent requests' RQ- numbers, from their rows (the portal's answers name none). */
async function alphaRequestNumbers(): Promise<string[]> {
  return (await admin<{ number: string }>(w, `SELECT number FROM "PortalOrderRequest" WHERE "partyId" = $1 AND number IS NOT NULL ORDER BY id LIMIT 2`, [P1()])).map((row) => row.number)
}

/** Brand Alpha's records for `:recordType/:recordId` (each record its thread names, its orders, the party itself). */
async function alphaRecords(orders: readonly string[]): Promise<[string, string][]> {
  const threads = await admin<{ type: string; id: string }>(w, `SELECT "recordType" AS type, "recordId"::text AS id FROM "Thread" WHERE "partyId" = $1 ORDER BY id`, [P1()])
  // B-TH-103: Brand Alpha's requests too (their partner view opens their thread).
  const inquiries = (await admin<{ id: string }>(w, `SELECT id::text AS id FROM "Inquiry" WHERE "partyId" = $1 ORDER BY id LIMIT 4`, [P1()])).map((row) => row.id)
  // B-TH-040: Brand Alpha's catalogue orders too (their partner view opens their thread).
  const catalogueOrders = (await admin<{ id: string }>(w, `SELECT id::text AS id FROM "PortalOrderRequest" WHERE "partyId" = $1 ORDER BY id LIMIT 4`, [P1()])).map((row) => row.id)
  // B-TH-069: Brand Alpha's projects too (their partner view, members only, opens their thread).
  const projects = (await admin<{ id: string }>(w, `SELECT id::text AS id FROM "Project" WHERE "partyId" = $1 ORDER BY id LIMIT 3`, [P1()])).map((row) => row.id)
  const pairs: [string, string][] = [
    ...threads.map((row): [string, string] => [row.type, row.id]),
    ...projects.map((project): [string, string] => ['Project', project]),
    ...orders.map((order): [string, string] => ['SalesOrder', order]),
    ...inquiries.map((inquiry): [string, string] => ['Inquiry', inquiry]),
    ...catalogueOrders.map((request): [string, string] => ['PortalOrderRequest', request]),
    ['Party', P1()],
  ]
  return [...new Map(pairs.map((pair) => [pair.join('/'), pair])).values()]
}

/**
 * Every URL the sweep calls for one route: each path parameter filled with Brand Alpha's ids (`:recordType/:recordId` as
 * pairs, `:caseType/:caseId` each type with each id), lists that read a record or a word by query given Brand Alpha's.
 */
function urlsFor(path: string, ids: Record<string, string[]>, records: readonly [string, string][], words: readonly string[]): string[] {
  // N33: the choices of the portal's filter bars, each list and field the server reads choices for, bare and with Brand Alpha's
  // own orders and products as the picked values (a picked value the reader may not see is never answered).
  if (path === '/portal/list-filters/:list/:field') {
    const PICKED_OF: Readonly<Record<string, string>> = { order: 'orderId', product: 'styleId' }
    const doors = portalFilterSources().flatMap((source) => Object.keys(source.choices).map((field) => [source.spec.list, field] as const))
    if (doors.length === 0) throw new Error(`the portal has no filter choices for ${path}: the sweep would prove nothing`)
    return doors.flatMap(([list, field]) => {
      const url = `/portal/list-filters/${list}/${field}`
      const picked = (ids[PICKED_OF[field] ?? ''] ?? []).slice(0, 10)
      return picked.length > 0 ? [url, `${url}?picked=${picked.join(',')}`] : [url]
    })
  }
  const names = [...path.matchAll(/:(\w+)/g)].map((match) => match[1]!)
  let urls: string[] = [path]
  if (names.includes('recordType')) {
    urls = records.map(([type, recordId]) => path.replace(':recordType', type).replace(':recordId', recordId))
  }
  for (const name of names.filter((entry) => entry !== 'recordType' && entry !== 'recordId')) {
    const values = ids[name]
    if (!values) throw new Error(`the brand-wall sweep has no ids for :${name} (${path}): name Brand Alpha's ids for it in alphaIds()`)
    if (values.length === 0) throw new Error(`Brand Alpha has no record for :${name} (${path}): the sweep would prove nothing`)
    urls = urls.flatMap((url) => values.map((value) => url.replace(`:${name}`, value)))
  }
  // Lists that take the record or the words by query.
  if (path === '/files') return records.map(([type, recordId]) => `/files?recordType=${type}&recordId=${recordId}`)
  if (path === '/portal/search') return words.map((word) => `/portal/search?q=${encodeURIComponent(word)}`)
  // ---- B-PR-46b (fix-pr-4): Approve N's review list takes the picked orders by query: Brand Alpha's (one by one and all at once),
  // never a call without them (400: it would prove nothing).
  if (path === '/portal/production/approvals') {
    const orders = ids.orderId ?? []
    if (orders.length === 0) throw new Error(`Brand Alpha has no order for ${path}: the sweep would prove nothing`)
    return [...orders.map((order) => `${path}?orderIds=${order}`), `${path}?orderIds=${orders.slice(0, 10).join(',')}`]
  }
  // ---- end B-PR-46b
  return urls
}

/**
 * A search answer says back what was asked (`query`, folded, and its `words`): that echo is the reader's own typing, not another
 * brand's data, so the scan reads the answer without it (its groups, results and counts stay).
 */
function withoutEcho(url: string, body: unknown): unknown {
  if (!new URL(url, 'http://wall.example').searchParams.has('q') || !body || typeof body !== 'object' || Array.isArray(body)) return body
  return Object.fromEntries(Object.entries(body as Json).filter(([name]) => !['q', 'query', 'words'].includes(name)))
}

/**
 * The words a customer writes in the bank transfer of a deposit keep the factory's own number, and only they: "Acconto ordine SO-… D12345678", the same
 * as in the mail and on the paper, so that the bank's line finds its deposit. On the two answers that say them, the field `reference` is read without
 * such a text, and only when its number is of this customer's own order or quote (`own`). All the rest of the answer, and of the field, stays.
 */
const BANK_TEXT = /\b(?:Acconto|Deposit) (?:ordine|order|offerta|quotation) (\S+)(?: v\d+)? D\d{8}\b/g
const SAYS_BANK_TEXT = [/^\/portal\/payments\/open-items$/, /^\/portal\/sales-orders\/[0-9a-f-]{36}\/money$/]
function withoutBankText(url: string, body: unknown, own: ReadonlySet<string>): unknown {
  if (!SAYS_BANK_TEXT.some((path) => path.test(new URL(url, 'http://wall.example').pathname))) return body
  const read = (value: unknown, name?: string): unknown =>
    typeof value === 'string'
      ? name === 'reference'
        ? value.replace(BANK_TEXT, (text, number: string) => (own.has(number) ? '' : text))
        : value
      : Array.isArray(value)
        ? value.map((entry) => read(entry))
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, read(entry, key)]))
          : value
  return read(body)
}

beforeAll(async () => {
  useErrorTracker(createErrorTracker({ sink: { kind: 'fake', send: (report) => void unexpected.push(report) }, source: 'api' }))
  w = await startWorld()
  // The portal's codes are refused by the database once past their end in REAL time: the harness clock starts at now.
  w.h.clock.set(new Date())
  freshGuard(w.h)
  usePortalOptions({ answerFloorMs: 0 })
  useScanner(fakeScanner())
  // The FAKE card provider and the inbound ledger on the harness clock (the portal's payment pages read them).
  useInbound({ environment: 'test', secrets: w.h.secrets, clock: w.h.clock })
  usePayments(createPaymentsRuntime({ gateway: w.gateway, environment: 'test', fake: new FakePaymentProvider(w.h.clock) }))
  indexers = await searchIndexers()
  handlers = everyHandler(indexers)
  settle = settler(w, handlers)
  for (const [key, role] of [
    ['owner', 'owner'],
    ['admin', 'admin'],
    ['sales', 'sales'],
    ['manager', 'production_manager'],
    ['inspector', 'quality_inspector'],
  ] as const) {
    P[key] = await person(w, key, role)
  }
}, 1_200_000)

afterAll(async () => {
  usePayments(undefined)
  useInbound(undefined)
  useScanner(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  useErrorTracker(undefined)
  await w?.close()
}, 60_000)

describe('B-TH-002 the brand wall: two brands in one factory, every partner and link GET by audience, the name scan', { timeout: 300_000 }, () => {
  it('B00 the world: the seeds drain; the search index is built', async () => {
    await standardReasonsForNewTenants({ database: w.h.database, log: QUIET })
    await indexNewTenants({ database: w.h.database, indexers, log: QUIET })
    await settle()
  })

  it('B01 the sales office makes P1 into Brand Alpha and P3 into Brand Beta (names, contact, address), opens both portals; each brand’s admin signs in by code', async () => {
    alpha = await setUpBrand(w, P.sales, BRAND_ALPHA, P1(), companyA())
    beta = await setUpBrand(w, P.sales, BRAND_BETA, P3(), companyA())
    expect(await asBrand(alpha, seen, 'GET', '/portal/me')).toMatchObject({ party: { id: P1() } })
    expect(await asBrand(beta, seen, 'GET', '/portal/me')).toMatchObject({ party: { id: P3() } })
    await settle()
  })

  it('B02 Brand Alpha’s day: it writes in SEED-SO-0001’s thread; the office puts its tech pack on the order, shared with Alpha’s portal, and mails it to Alpha’s contact; Alpha sends a reorder request with its own reference', async () => {
    const so1 = id('sales:SO1')
    const so2 = id('production:sales-order:SO-0002')
    await asBrand(alpha, seen, 'POST', `/portal/threads/SalesOrder/${so1}/messages`, { body: BRAND_ALPHA.message }, 201)
    G.alphaFile = await upload(P.owner, { recordType: 'SalesOrder', recordId: so1, visibility: ['OFFICE', 'PARTNER'], partyId: P1() }, BRAND_ALPHA.fileName)
    await ok(P.sales, 'POST', `/threads/SalesOrder/${so1}/emails`, { to: [BRAND_ALPHA.contact.email], subject: 'Your tech pack', body: 'Here is the tech pack of AX-100.', attachments: [G.alphaFile] }, 201)
    let request = (await asBrand(alpha, seen, 'POST', '/portal/order-requests', { source: 'REORDER', customerRef: BRAND_ALPHA.customerRef }, 201)).request
    request = (await asBrand(alpha, seen, 'POST', `/portal/order-requests/${request.id}/reorder`, { version: request.version, orderId: so2 })).request
    G.alphaRequest = (await asBrand(alpha, seen, 'POST', `/portal/order-requests/${request.id}/send`, { version: request.version })).request
    await settle()
    // Brand Alpha's Home after its own day: what brand B's day must not move (T05).
    G.alphaHome = await alphaHome()
  })

  it('B03 Brand Beta’s day: the production manager makes its own private-label jacket; the office drafts it a quote, shares the quote with Beta’s contact by link (brand B’s link session) and asks Beta to approve the artwork; Beta writes on the shared quote', async () => {
    // Brand Beta's own private-label jacket (not a protective garment), its sizes as SKUs, its first revision.
    const { style } = await ok(
      P.manager,
      'POST',
      '/product/styles',
      {
        code: 'BX-200',
        name: 'Brand Beta city mug (made up)',
        productType: 'OTHER',
        season: 'FW27',
        brandPartyId: P3(),
        sizeScaleId: id('product:size-scale:EU-JKT'),
        sizes: ['50', '52'],
        baseSize: '52',
        ppeCategory: 'NOT_PPE',
        colourways: [{ code: 'BLU', name: 'Blu', colourId: id('product:colour:RED') }],
        generateSkus: true,
      },
      201,
    )
    G.betaStyle = style
    await ok(P.manager, 'POST', `/product/styles/${style.id}/revisions`, { changeNote: 'First version of the Brand Beta city jacket' }, 201)
    // A draft quote of Beta's (its own reference); the office keeps it to cost.
    let { quote } = await ok(P.sales, 'POST', '/sales/quotes', { companyId: companyA(), partyId: P3(), customerRef: BRAND_BETA.customerRef, promiseDate: addDays(today(), 60) }, 201)
    // B-CP-011 (the money wall): the line's typed price is the Owner's; Sales may not send it (403).
    const priced = (version: number) => ({ version, styleId: style.id, colourwayId: style.colourways[0].id, sizes: [{ size: '52', quantity: 4 }], unitPrice: '80' })
    await ok(P.sales, 'POST', `/sales/quotes/${quote.id}/lines`, priced(quote.version), 403)
    ;({ quote } = await ok(P.owner, 'POST', `/sales/quotes/${quote.id}/lines`, priced(quote.version), 201))
    G.betaQuote = quote
    // Beta's size chart on its quote, shared with Beta's portal and links; the quote shared with Beta's contact by link (a
    // tenant-wide style is shared on its quote or order).
    G.betaFile = await upload(P.owner, { recordType: 'Quote', recordId: quote.id, visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: P3() }, BRAND_BETA.fileName)
    const shared = await ok(P.owner, 'POST', '/shares', { recordType: 'Quote', recordId: quote.id, email: BRAND_BETA.contact.email, permissions: ['COMMENT'], expiresAt: new Date(Date.now() + 20 * 86_400_000).toISOString(), send: true, language: 'en' }, 201)
    expect(shared.share).toMatchObject({ state: 'LIVE' })
    await settle()
    G.betaLink = tokenOf('shares.invite', BRAND_BETA.contact.email)
    expect(await viaBrandLink(w, beta, G.betaLink, seen, 'GET', '/link/share?language=en')).toMatchObject({ record: { type: 'Quote' } })
    await viaBrandLink(w, beta, G.betaLink, seen, 'POST', '/link/share/messages', { body: BRAND_BETA.message }, 201)
    // B-TH-004 (T24): an invite or a request on Beta's quote to Alpha's contact is refused in words without "Send outside this
    // customer" (the office reads whose the address is); nothing is made, nothing mailed.
    const mailsBefore = w.h.ses.mails.length
    const wrongShare = await ok(P.owner, 'POST', '/shares', { recordType: 'Quote', recordId: quote.id, email: BRAND_ALPHA.contact.email, permissions: ['VIEW'], send: true, language: 'en' }, 409)
    expect(wrongShare.error.issues).toEqual([expect.objectContaining({ path: 'refusal/OTHER_PARTY' }), ...issuesInBoth([{ path: 'body/email', message: `${BRAND_ALPHA.contact.email} belongs to ${BRAND_ALPHA.tradeName}.` }])])
    const wrongAsk = await ok(P.owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'Quote', recordId: quote.id, email: BRAND_ALPHA.contact.email, question: 'Please approve the artwork of BX-200.', fileIds: [G.betaFile], send: true, language: 'en' }, 409)
    expect(wrongAsk.error.issues[0]).toMatchObject({ path: 'refusal/OTHER_PARTY' })
    await settle()
    expect(w.h.ses.mails.slice(mailsBefore).filter((mail) => mail.to.includes(BRAND_ALPHA.contact.email))).toEqual([])
    // The office asks Beta to approve the jacket's artwork on its quote: a task and a notice for Beta's portal.
    await ok(P.owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'Quote', recordId: quote.id, email: BRAND_BETA.contact.email, question: 'Please approve the artwork of BX-200.', fileIds: [G.betaFile], send: true, language: 'en' }, 201)
    await settle()
    // The factory sees both brands (the control: the wall stands between brands, never in front of the office).
    expect(JSON.stringify(await ok(P.sales, 'GET', `/sales/quotes?partyId=${P3()}`))).toContain(BRAND_BETA.customerRef)
    expect(JSON.stringify(await ok(P.sales, 'GET', '/sales/orders'))).toContain('SEED-SO-0001')
  })

  // ---- B-CP-080 (customer page plan C5–C7, D3, D10–D12; review E3; walls W-CP-1, W-CP-5, W-CP-7, M-CP-1, M-CP-2): the draft order --
  it('B04 Brand Alpha’s draft order: its Designer starts it (a described line, a made-to-measure line whose people are in a sheet, a logo) and asks its factory designer once; the office reads it read-only; the Buyer adds Your price and sends it; the office maps it (a quote: made to measure comes first as a quote); a second draft becomes an order and the customer’s prices carry over by the line map', async () => {
    // B-CP-080 (fix wave cp-fx8): this step is Brand Alpha's own day and moves its own Home (its order, its files, its artwork to
    // approve). T05 checks Brand Beta's day (B03) against Alpha's Home on both sides of it: as B02 left it, here before this step.
    await settle()
    G.alphaHomeBeforeDraft = await alphaHome()
    const draftWords = 'Alpha team jackets AX-300 with the yellow piping on the collar'
    // The factory designer of Brand Alpha: an office person who reads and writes Alpha's threads, named on "Who looks after".
    G.factoryDesigner = await person(w, 'gioDesigner', 'sales')
    const slot = (await ok(P.sales, 'GET', `/partners/${P1()}/factory-designer`)).factoryDesigner
    const named = (await ok(P.sales, 'PUT', `/partners/${P1()}/factory-designer`, { designerId: G.factoryDesigner.id, backupId: null, version: slot.version })).factoryDesigner
    expect(named.designer).toMatchObject({ id: G.factoryDesigner.id, state: 'OK' })
    G.factoryDesignerName = named.designer.name
    // Brand Alpha's own team: its Designer (drafts without prices) and its Buyer (sends them), invited and signed in by code.
    const designer = await addBrandPerson(w, P.sales, alpha, BRAND_ALPHA_TEAM.designer, { roleKey: 'customer-designer', capabilities: ['comment', 'upload'] }, companyA())
    const buyer = await addBrandPerson(w, P.sales, alpha, BRAND_ALPHA_TEAM.buyer, { roleKey: 'customer-buyer', capabilities: ['comment', 'upload'] }, companyA())
    // W-CP-5: the one name each brand may ask — Alpha's designer for Alpha, none for Beta (never Alpha's).
    expect(await asBrand(designer, seen, 'GET', '/portal/factory-designer')).toEqual({ name: G.factoryDesignerName })
    expect(await asBrand(beta, seen, 'GET', '/portal/factory-designer')).toEqual({ name: null })

    // The Designer starts the draft: a described line, a made-to-measure line, the riders' measurement sheet on it, a logo.
    let draft = (await asBrand(designer, seen, 'POST', '/portal/order-requests', { customerRef: 'ALPHA-PO-0043' }, 201)).request
    const url = `/portal/order-requests/${draft.id}`
    draft = (await asBrand(designer, seen, 'POST', `${url}/custom-lines`, { version: draft.version, line: { kind: 'DESCRIBED', description: draftWords, quantity: 4 } })).request
    draft = (await asBrand(designer, seen, 'POST', `${url}/custom-lines`, { version: draft.version, line: { kind: 'MADE_TO_MEASURE', garmentType: 'JACKET', description: 'Alpha race suits AX-310' } })).request
    const [described, tailored] = draft.customLines as Json[]
    const draftFile = async (who: BrandInWorld, part: 'LOGO' | 'SHEET', name: string, lineId?: string): Promise<string> => {
      const body = pdf(name)
      const announced = await asBrand(who, seen, 'POST', `${url}/files`, { part, ...announce(name, body), ...(lineId ? { lineId } : {}) }, 201)
      await putBytes(w, announced, body)
      expect((await asBrand(who, seen, 'POST', `${url}/files/${announced.file.id}/complete`)).file.status).toBe('AVAILABLE')
      return announced.file.id as string
    }
    G.alphaSheet = await draftFile(designer, 'SHEET', 'Brand Alpha rider measures AX-310.pdf', tailored!.id)
    G.alphaLogo = await draftFile(designer, 'LOGO', 'Brand Alpha logo AX-300.pdf')
    draft = (await asBrand(designer, seen, 'GET', url)).request
    expect(draft.customLines.find((line: Json) => line.id === tailored!.id)).toMatchObject({ people: [], peopleInSheet: true, problems: [] })
    expect(draft.files).toMatchObject({ logos: [expect.objectContaining({ id: G.alphaLogo })], sheets: [expect.objectContaining({ id: G.alphaSheet, lineId: tailored!.id })] })
    // M-CP-2: the Designer reads no price and sends none; it never sends the draft (its Buyer does).
    expect(JSON.stringify(draft)).not.toMatch(/"(brandUnitPrice|unitPriceShown|priceNow|amount|net)":/)
    await asBrand(designer, seen, 'PUT', `${url}/custom-lines/${described!.id}`, { version: draft.version, brandUnitPrice: '95' }, 403)
    await asBrand(designer, seen, 'POST', `${url}/send`, { version: draft.version }, 403)
    // The Designer asks its factory designer once, in the draft's own thread (an office-only note that mentions the designer).
    const asked = await asBrand(designer, seen, 'POST', `/portal/threads/PortalOrderRequest/${draft.id}/messages`, { body: 'Can our factory designer check the yellow piping of AX-300?', askFactoryDesigner: true }, 201)
    expect(asked.designerAsk).toMatchObject({ asked: true, name: G.factoryDesignerName })
    expect((await admin<{ n: number }>(w, `SELECT count(*)::int AS n FROM "MessageMention" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND "userId" = $2`, [draft.id, G.factoryDesigner.id]))[0]!.n).toBe(1)
    await settle()

    // D10: the office reads the draft read-only before Send (Sales holds no price: no value, part 6 not counted); it decides nothing.
    const drafts = (await ok(P.sales, 'GET', `/sales/order-requests?status=DRAFT&partyId=${P1()}`)).requests as Json[]
    const row = drafts.find((entry) => entry.id === draft.id)!
    expect(row.draft).toMatchObject({ startedBy: BRAND_ALPHA_TEAM.designer.name, title: draftWords, openCount: expect.any(Number), files: { logos: [expect.objectContaining({ id: G.alphaLogo })] } }) // od-fx3: no checklist
    expect(row.draft).not.toHaveProperty('readiness')
    expect(row.draft).not.toHaveProperty('draftValueAmount')
    const record = await ok(P.sales, 'GET', `/sales/order-requests/${draft.id}`)
    expect(record.request).toMatchObject({ status: 'DRAFT', acceptMap: { lineIds: [described!.id, tailored!.id] } })
    expect((await ok(P.sales, 'POST', `/sales/order-requests/${draft.id}/accept`, { version: record.request.version, as: 'QUOTE' }, 409)).error.message).toBe("This is still the customer's draft: it is decided once they send it.")
    // W-CP-1: Brand Beta finds none of it.
    await asBrand(beta, seen, 'GET', url, undefined, 404)

    // The Buyer adds Your price to the described line and sends the draft (the sheet stands for the riders: "People: in the attached sheet").
    draft = (await asBrand(buyer, seen, 'PUT', `${url}/custom-lines/${described!.id}`, { version: draft.version, brandUnitPrice: '95' })).request
    expect(draft.customLines.find((line: Json) => line.id === described!.id).brandUnitPrice).toBe('95.00')
    const sent = (await asBrand(buyer, seen, 'POST', `${url}/send`, { version: draft.version })).request
    // owr-s2-9c (the portal series wall; pin moved from `number` ^RQ-\d{4}$): the portal reads no office series; the row holds it.
    expect(sent).toMatchObject({ status: 'SENT', number: null })
    expect((await admin<{ number: string }>(w, `SELECT number FROM "PortalOrderRequest" WHERE id = $1`, [sent.id]))[0]!.number).toMatch(/^RQ-\d{4}$/)
    G.alphaDraft = sent
    await settle()

    // The office maps it: a made-to-measure line is a quote first (no order while made-to-measure has not started).
    const style = (await admin<{ id: string }>(w, `SELECT id::text AS id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [w.tenant.id]))[0]!.id
    const colour = async (code: string) => (await admin<{ id: string }>(w, `SELECT id::text AS id FROM "Colourway" WHERE "styleId" = $1 AND code = $2`, [style, code]))[0]!.id
    const [black, red] = [await colour('BLK'), await colour('RED')]
    const office = await ok(P.sales, 'GET', `/sales/order-requests/${sent.id}`)
    expect(office.request.acceptMap.orderHeld).toMatch(/made to measure: accept the request as a quote/)
    const map = [
      { lineId: described!.id, into: [{ styleId: style, colourwayId: black, sizes: [{ size: '50', quantity: 2 }] }, { styleId: style, colourwayId: red, sizes: [{ size: '52', quantity: 2 }] }] },
      { lineId: tailored!.id, into: [{ styleId: style, colourwayId: black, sizes: [{ size: '52', quantity: 1 }] }] },
    ]
    await ok(P.sales, 'POST', `/sales/order-requests/${sent.id}/accept`, { version: office.request.version, as: 'ORDER', map }, 409)
    const quoted = await ok(P.sales, 'POST', `/sales/order-requests/${sent.id}/accept`, { version: office.request.version, as: 'QUOTE', map })
    expect(quoted.made).toMatchObject({ as: 'QUOTE', salesOrderId: null })
    expect(quoted.made.lines.map((entry: Json) => [entry.requestLineId, entry.into.length])).toEqual([[described!.id, 2], [tailored!.id, 1]])
    // The logo is carried onto the quote (shared with Alpha only); the riders' sheet stays on the request (body data).
    const copies = await admin<{ recordType: string; recordId: string; partyId: string | null; sourceFileId: string }>(w, `SELECT "recordType", "recordId"::text AS "recordId", "partyId"::text AS "partyId", "sourceFileId"::text AS "sourceFileId" FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[])`, [[G.alphaLogo, G.alphaSheet]])
    expect(copies).toEqual([{ recordType: 'Quote', recordId: quoted.made.quoteId, partyId: P1(), sourceFileId: G.alphaLogo }])
    G.alphaQuote = quoted.made.quoteId
    await settle()

    // A second draft of the Buyer's (a catalogue line and a described one, both with Your price) becomes an ORDER by the map; the
    // customer's prices land on the order in the same command — a Sales worker without prices accepts it, no price key sent.
    let second = (await asBrand(buyer, seen, 'POST', '/portal/order-requests', { customerRef: 'ALPHA-PO-0044' }, 201)).request
    const secondUrl = `/portal/order-requests/${second.id}`
    second = (await asBrand(buyer, seen, 'POST', `${secondUrl}/lines`, { version: second.version, lines: [{ styleId: style, colourwayId: black, sizes: [{ size: '50', quantity: 2 }], brandUnitPrice: '400' }] })).request
    second = (await asBrand(buyer, seen, 'POST', `${secondUrl}/custom-lines`, { version: second.version, line: { kind: 'DESCRIBED', description: 'Alpha rain covers AX-320 in black and red', quantity: 3, brandUnitPrice: '390' } })).request
    const rainCovers = second.customLines[0].id as string
    second = (await asBrand(buyer, seen, 'POST', `${secondUrl}/send`, { version: second.version })).request
    const secondOffice = await ok(P.sales, 'GET', `/sales/order-requests/${second.id}`)
    const ordered = await ok(P.sales, 'POST', `/sales/order-requests/${second.id}/accept`, {
      version: secondOffice.request.version,
      as: 'ORDER',
      map: [{ lineId: rainCovers, into: [{ styleId: style, colourwayId: black, sizes: [{ size: '54', quantity: 1 }] }, { styleId: style, colourwayId: red, sizes: [{ size: '50', quantity: 2 }] }] }],
    })
    expect(ordered.made).toMatchObject({ as: 'ORDER', quoteId: null })
    expect(ordered.made).not.toHaveProperty('brandPrices')
    const orderId = ordered.made.salesOrderId as string
    // By the map, never by place: the catalogue line's unit price; every line priced, so one total for the whole order
    // (400.00 × 2 + 390.00 × 3); PORTAL, nobody of ours typed them.
    const rows = await admin<{ line: string | null; unitPrice: string | null; netAmount: number | null; source: string; enteredById: string | null }>(
      w,
      `SELECT "salesOrderLineId"::text AS line, "unitPrice"::text AS "unitPrice", "netAmount", source::text AS source, "enteredById"::text AS "enteredById" FROM "OrderBrandPrice" WHERE "salesOrderId" = $1 ORDER BY "netAmount" NULLS FIRST`,
      [orderId],
    )
    expect(rows).toEqual([
      { line: ordered.made.lines[0].into[0].lineId, unitPrice: '400.000000', netAmount: null, source: 'PORTAL', enteredById: null },
      { line: null, unitPrice: null, netAmount: 197_000, source: 'PORTAL', enteredById: null },
    ])
    // The Owner (prices) reads the check on the order: the customer's total beside ours.
    const check = await ok(P.owner, 'GET', `/sales/orders/${orderId}/price-check`)
    expect(check.total).toMatchObject({ brandPrice: 197_000 })
    G.alphaOrderDraft = second
    G.alphaDraftWords = [draftWords, 'Alpha race suits AX-310', 'Alpha rain covers AX-320 in black and red', 'Brand Alpha rider measures AX-310.pdf', 'Brand Alpha logo AX-300.pdf', 'ALPHA-PO-0043', 'ALPHA-PO-0044']
    // W-CP-7: Alpha's own new reads, scanned for Beta at T00 — its drafts and files, its team, a project's people to add, its designer.
    await asBrand(buyer, seen, 'GET', `/portal/order-requests/${G.alphaDraft.id}`)
    await asBrand(alpha, seen, 'GET', '/portal/order-requests')
    await asBrand(alpha, seen, 'GET', '/portal/colleagues')
    const [project] = await admin<{ id: string }>(w, `SELECT id::text AS id FROM "Project" WHERE "partyId" = $1 ORDER BY id LIMIT 1`, [P1()])
    if (project) await asBrand(alpha, seen, 'GET', `/portal/projects/${project.id}/people/choices`, undefined, null)
    await asBrand(alpha, seen, 'GET', '/portal/factory-designer')
    await settle()
    // B-CP-080 (fix wave cp-fx8): Alpha's Home after its own draft order — what Brand Beta's reads that follow (T02, T03) must not move (T05).
    G.alphaHomeAfterDraft = await alphaHome()
  })
  // ---- end B-CP-080

  // ---- packages (a customer asks for "these pieces, to this address, with this courier"): closed until the company opens them. Opened here
  // for BOTH brands, so what Brand Beta hears in T02 is the wall ("not found"), never only a closed door.
  it('B05 packages: the office opens them; Brand Alpha asks for one with pieces of its own order, to an address of its own customer; Brand Beta’s door is open too and it finds nothing of it', async () => {
    await stepped(w, P.owner)
    await ok(P.owner, 'PUT', '/shipping/package-rules', { companyId: companyA(), portalOn: true, couriers: ['Made-up Express'] })
    const free = ((await asBrand(alpha, seen, 'GET', '/portal/packages/pieces')).rows as Json[]).find((row) => row.state === 'READY' || row.state === 'SOON')
    expect(free, 'Brand Alpha has a piece it may ask for').toBeDefined()
    const asked = await asBrand(
      alpha,
      seen,
      'POST',
      '/portal/packages',
      {
        lines: [{ salesOrderLineId: free!.salesOrderLineId, size: free!.sizeKey, quantity: 1 }],
        boxes: [],
        to: { from: 'TYPED', name: ALPHA_RECEIVER.name, lines: ALPHA_RECEIVER.lines, postcode: '00100', city: 'Madeupton', country: 'IT', phone: null },
        courier: { kind: 'FACTORY_PICKS', name: null },
        whenNotReady: 'ASK',
        wantedOn: null,
        word: ALPHA_RECEIVER.word,
      },
      201,
    )
    G.alphaPackage = asked.package.id
    await settle()
    // The control: Alpha reads its own package with the address in it.
    expect(JSON.stringify(await asBrand(alpha, seen, 'GET', `/portal/packages/${G.alphaPackage}`))).toContain(ALPHA_RECEIVER.name)
    // Beta's own door is open (its list answers, with nothing in it); Alpha's package is "not found" to it, as an id nobody has.
    for (const tab of ['mine', 'arrived']) expect(findMarkers(await asBrand(beta, seen, 'GET', `/portal/packages?tab=${tab}`), packageMarkers()), tab).toEqual([])
    const walled = await asBrand(beta, seen, 'GET', `/portal/packages/${G.alphaPackage}`, undefined, 404)
    const unknown = await asBrand(beta, seen, 'GET', `/portal/packages/${P3()}`, undefined, 404)
    expect(walled.error.message).toBe(unknown.error.message)
    // Alpha's Home after its own package: what Brand Beta's reads that follow (T02, T03) must not move (T05).
    G.alphaHomeAfterDraft = await alphaHome()
  })
  // ---- end packages

  it('T02 every GET of the partner or link audience, found by audience in the route registry, called as Brand Beta with Brand Alpha’s ids: refused or empty of Brand Alpha', async () => {
    const ids = await alphaIds()
    const records = await alphaRecords(ids.orderId!)
    const markers = [...(await markersOf(w, BRAND_ALPHA, P1())), ...packageMarkers()]
    // owr-s2-9c: Alpha's request number from its row (the portal's answer names none now), so Beta still types it into the search.
    const words = [BRAND_ALPHA.tradeName, BRAND_ALPHA.code, BRAND_ALPHA.customerRef, 'SEED-SO-0001', ...(await alphaRequestNumbers())]
    const routes = w.h.app.factoryRouteManifest
      .routes()
      .filter(([key, entry]) => key.startsWith('GET ') && entry.audiences !== 'public' && (entry.audiences.includes('partner') || entry.audiences.includes('link')))
    // Not vacuous: the registry holds the portal, link, file, thread and field routes the plan names.
    const keys = routes.map(([key]) => key)
    // pp-s: + the order's requests and their rules (the customer's order page reads them; their partner answers name no series).
    expect(keys).toEqual(expect.arrayContaining(['GET /portal/sales-orders/:orderId/change-requests', 'GET /portal/sales-orders/:orderId/change-requests/rules']))
    expect(keys).toEqual(expect.arrayContaining(['GET /portal/sales-orders/:orderId', 'GET /files/:fileId', 'GET /files/:fileId/download', 'GET /threads/:recordType/:recordId', 'GET /fields/portal/:recordType/:recordId', 'GET /link/share', 'GET /payments/link/pay']))
    const problems: string[] = []
    const called = new Set<string>()
    const statuses: Record<string, number> = {}
    const judge = (key: string, who: string, url: string, status: number, body: unknown) => {
      statuses[status] = (statuses[status] ?? 0) + 1
      if (status >= 500) problems.push(`${who} ${url}: ${status} ${JSON.stringify(body).slice(0, 300)}`)
      const found = findMarkers(withoutEcho(url, body), markers)
      if (found.length > 0) problems.push(`${who} ${url} (${status}) holds Brand Alpha’s ${found.join(', ')}`)
      called.add(key)
    }
    for (const [key, entry] of routes) {
      if (NOT_SWEPT[key]) continue
      const audiences = entry.audiences as readonly string[]
      for (const url of urlsFor(key.slice(4), ids, records, words)) {
        if (audiences.includes('partner')) {
          const body = await asBrand(beta, seen, 'GET', url, undefined, null)
          judge(key, 'beta portal', url, seen.at(-1)!.status, body)
        }
        if (audiences.includes('link')) {
          const body = await viaBrandLink(w, beta, G.betaLink, seen, 'GET', url, undefined, null)
          judge(key, 'beta link', url, seen.at(-1)!.status, body)
        }
      }
    }
    expect(problems).toEqual([])
    expect(keys.filter((key) => !called.has(key) && !NOT_SWEPT[key])).toEqual([])
    // ---- pg-s2 S2.2 (GAP-3): a read-POST is no GET, so the sweep above never calls it; it is named here, as T08 and T37 name POST
    // /threads/unread, and has its own two-brand test (modules/sales/portal-orders/portal-pictures.pg). The pictures of Brand Alpha's
    // orders asked as Brand Beta: none (absent, no error); Brand Alpha's own read answers only its own orders (the control).
    const alphaOrders = ids.orderId!.slice(0, 200)
    const asBeta = await asBrand(beta, seen, 'POST', '/portal/sales-orders/pictures', { orderIds: alphaOrders })
    expect(asBeta.pictures).toEqual([])
    expect(findMarkers(withoutEcho('/portal/sales-orders/pictures', asBeta), markers)).toEqual([])
    const asAlpha = await asBrand(alpha, seen, 'POST', '/portal/sales-orders/pictures', { orderIds: alphaOrders })
    expect((asAlpha.pictures as Json[]).every((row) => alphaOrders.includes(row.id) && row.fileId === null)).toBe(true)
    // ---- end pg-s2 S2.2
    // Brand Alpha's own record answers its own portal (the control: the sweep's ids are real). pp-s s.1: by its id and its own
    // number — the office's series is in no customer's order.
    const alphaOrder = await asBrand(alpha, seen, 'GET', `/portal/sales-orders/${id('sales:SO1')}`)
    expect(alphaOrder).toMatchObject({ order: { id: id('sales:SO1') } })
    expect(alphaOrder.order).not.toHaveProperty('number')
    G.statuses = statuses
  })

  // ---- owr-s2-9c (the portal series wall; owr-s2-9b finding: the portal received the request's own RQ- number): every GET of the
  // partner audience — found BY AUDIENCE in the route registry, so every later portal route is in the sweep by itself — called as Brand
  // ALPHA with ITS OWN ids (and its own words in the search): no answer holds an office series SO- / RQ- / SH- (the customer reads its
  // own numbers only: "Your order 12", "#12"; a draft and a sent order no number, D7). The search's echo of what was typed is left out.
  // ---- owr-s2-fx4 (the owr-s2-fx3 leak: the portal order record sent the line's floor note): widened to EVERY office-only value. Known
  // made-up words and figures are planted on one of Brand Alpha's orders and lines first — the line's floor note (SalesOrderLine.note),
  // the order's office note (SalesOrder.internalNote), the line's unit cost and cost, the order's cost and its target margin — and no
  // answer may hold any of them in any form; the search is asked for the planted words too. A portal GET that fails (500) is a problem
  // as well: a read that still selects a column hidden from the partner role fails at run time. The rows are put back after the sweep.
  it('T02s every GET of the partner audience, called as Brand Alpha with its own ids: no office series SO- / RQ- / SH-, no office note, floor note, cost or margin in any answer', async () => {
    const ids = await alphaIds()
    const records = await alphaRecords(ids.orderId!)
    const words = [BRAND_ALPHA.customerRef, 'SEED-SO-0001', ...(await alphaRequestNumbers()), 'stitch the left sleeve twice', 'push the tannery']
    const routes = w.h.app.factoryRouteManifest.routes().filter(([key, entry]) => key.startsWith('GET ') && entry.audiences !== 'public' && entry.audiences.includes('partner'))
    // Not vacuous: the S2 portal reads are in the sweep, the order record and its lines among them.
    expect(routes.map(([key]) => key)).toEqual(expect.arrayContaining(['GET /portal/order-requests', 'GET /portal/order-requests/:requestId', 'GET /portal/order-requests/:requestId/log', 'GET /portal/sales-orders/:orderId', 'GET /portal/sales-orders/:orderId/log', 'GET /portal/search', 'GET /portal/catalogue/:styleId/sheet.pdf']))
    const planted = await plantOfficeOnly()
    const own = new Set((await admin<{ number: string }>(w, `SELECT number FROM "SalesOrder" WHERE "partyId" = $1::uuid UNION SELECT number FROM "Quote" WHERE "partyId" = $1::uuid`, [P1()])).map((row) => row.number))
    const problems: string[] = []
    try {
      // Not vacuous: the planted order is one the sweep calls, and its record answers Brand Alpha with the planted line in it.
      expect(ids.orderId).toContain(planted.orderId)
      const record = await asBrand(alpha, seen, 'GET', `/portal/sales-orders/${planted.orderId}`)
      expect(JSON.stringify(record)).toContain(planted.lineId)
      for (const [key] of routes) {
        if (NOT_SWEPT[key]) continue
        for (const url of urlsFor(key.slice(4), ids, records, words)) {
          const body = await asBrand(alpha, seen, 'GET', url, undefined, null)
          const status = seen.at(-1)!.status
          if (status >= 500) problems.push(`${url} (${status}): ${JSON.stringify(body).slice(0, 300)}`)
          const text = JSON.stringify(withoutBankText(url, withoutEcho(url, body), own)) ?? ''
          const found = OFFICE_SERIES.exec(text)
          if (found) problems.push(`${url} (${status}): …${text.slice(Math.max(0, found.index - 80), found.index + 40)}…`)
          for (const form of OFFICE_ONLY_FORMS) {
            const at = text.indexOf(form.text)
            if (at >= 0) problems.push(`${url} (${status}) holds ${form.what} "${form.text}": …${text.slice(Math.max(0, at - 80), at + form.text.length + 40)}…`)
          }
        }
      }
    } finally {
      await unplantOfficeOnly(planted)
    }
    expect(problems).toEqual([])
  })
  // ---- end owr-s2-9c, owr-s2-fx4

  it('T03 an office person limited to Brand Beta cannot open Brand Alpha’s portal preview (not found); Brand Beta’s opens', async () => {
    const email = 'limited.beta@golden.example.com'
    const user = await addUser(w.h, w.tenant, { email })
    const roles = (await ok(P.admin, 'GET', '/auth/roles')).roles as Json[]
    const sales = roles.find((role) => role.key === 'sales')!
    await stepped(w, P.admin)
    await ok(P.admin, 'POST', `/auth/users/${user.id}/roles`, { roleId: sales.id, allCompanies: true, partyIds: [P3()] })
    const browser = new Browser(w.h.app)
    const signedIn = await browser.signIn(w.tenant.slug, user.email, user.password)
    expect(signedIn.body?.status, JSON.stringify(signedIn.body)).toBe('signed_in')
    const secret = await enrolTotp(w.h, browser)
    await stepUp(w.h, browser, secret)
    const refused = await browser.send('POST', `/partners/${P1()}/preview`, { companyId: companyA() }, { headers: { 'idempotency-key': `bw-preview-a-${Date.now()}` } })
    expect(refused.status, JSON.stringify(refused.body)).toBe(404)
    expect(findMarkers(refused.body, await markersOf(w, BRAND_ALPHA, P1()))).toEqual([])
    const own = await browser.send('POST', `/partners/${P3()}/preview`, { companyId: companyA() }, { headers: { 'idempotency-key': `bw-preview-b-${Date.now()}` } })
    expect(own.status, JSON.stringify(own.body)).toBe(200)
  })

  it('T05 Brand Beta’s jacket, quote, message, task and notices never moved Brand Alpha’s Home numbers', async () => {
    await settle()
    // B-CP-080 (fix wave cp-fx8): B04, Brand Alpha's own draft order, runs between B02's reading and this step and moves Alpha's own
    // numbers. So both sides of every Brand Beta step: Beta's day (B03) left Alpha's Home as B02 did (read again before B04), and
    // nothing since Alpha's own B04 (Beta's sweep T02, the office person limited to Beta T03) moved it.
    expect(G.alphaHomeBeforeDraft).toEqual(G.alphaHome)
    expect(await alphaHome()).toEqual(G.alphaHomeAfterDraft)
    // Not vacuous: Brand Beta's own Home counts what waits for it (the artwork to approve).
    const home = await asBrand(beta, seen, 'GET', '/portal/home')
    expect((home.counts as Json[]).some((count) => typeof count.value === 'number' && count.value > 0)).toBe(true)
  })

  // ---- B-PR-08a (production plan PW-05, §2 "work order, hold and NCR threads stay internal"): a work order's thread is never shared.
  it('PW-05 (B-PR-08a) a work order of Brand Alpha’s order: the production manager writes a note on it; Brand Alpha’s own portal, and Brand Beta’s, read its thread empty; the office’s mail from it is refused in words (409 refusal/NOT_SHAREABLE), nothing is mailed', async () => {
    const [workOrder] = await admin<{ id: string }>(w, `SELECT DISTINCT "workOrderId"::text AS id FROM "WorkOrderSize" WHERE "partyId" = $1 ORDER BY 1 LIMIT 1`, [P1()])
    expect(workOrder, 'the seeds hold a work order of P1’s order').toBeDefined()
    const url = `/threads/WorkOrder/${workOrder!.id}`
    const words = 'Made-up floor note: check the collar piping of AX-100 before sewing.'
    await ok(P.manager, 'POST', `${url}/notes`, { body: words }, 201)
    for (const brand of [alpha, beta]) expect(await asBrand(brand, seen, 'GET', url), brand.fixture.key).toEqual({ thread: null, messages: [], nextCursor: null })
    const mailsBefore = w.h.ses.mails.length
    const refused = await ok(P.owner, 'POST', `${url}/emails`, { to: [BRAND_ALPHA.contact.email], subject: 'Your work order', body: 'Made-up words about the work order.' }, 409)
    expect(refused.error.issues).toEqual([expect.objectContaining({ path: 'refusal/NOT_SHAREABLE' })])
    await settle()
    expect(w.h.ses.mails.length).toBe(mailsBefore)
    // The control: the office reads the note (the wall stands in front of the brands, never in front of the factory).
    expect(JSON.stringify(await ok(P.manager, 'GET', url))).toContain(words)
  })
  // ---- end B-PR-08a

  it('T31 Brand Beta never receives a document of Brand Alpha: not in its documents, not by mail, not by link; Alpha’s own reaches Alpha', async () => {
    const alphaMarkers = await markersOf(w, BRAND_ALPHA, P1())
    for (const url of ['/portal/customer-documents', '/portal/customer-documents/conformity', '/portal/threads', '/portal/tasks', `/files?recordType=Quote&recordId=${G.betaQuote.id}`]) {
      expect(findMarkers(await asBrand(beta, seen, 'GET', url), alphaMarkers), url).toEqual([])
    }
    for (const url of ['/link/share', '/link/share/messages', `/threads/Quote/${G.betaQuote.id}`]) {
      expect(findMarkers(await viaBrandLink(w, beta, G.betaLink, seen, 'GET', url, undefined, null), alphaMarkers), url).toEqual([])
    }
    const betaAddresses = new Set(await addressesOf(w, beta))
    const toBeta = w.h.ses.mails.filter((mail) => [...mail.to, ...mail.cc, ...mail.bcc].some((address) => betaAddresses.has(address.toLowerCase())))
    expect(toBeta.length).toBeGreaterThan(0)
    expect(toBeta.flatMap((mail) => findMarkers(mailText(mail.raw), alphaMarkers).map((found) => `${mail.templateKey} to ${mail.to.join(',')}: ${found}`))).toEqual([])
    // The control: Alpha's mail carried its tech pack (known by what it holds: it leaves by a neutral name), and Alpha's portal lists the file
    // on its order.
    const toAlpha = w.h.ses.mails.filter((mail) => mail.to.includes(BRAND_ALPHA.contact.email))
    expect(toAlpha.some((mail) => mailText(mail.raw).includes(BRAND_ALPHA.fileName))).toBe(true)
    expect(toAlpha.filter((mail) => mail.raw.includes(BRAND_ALPHA.fileName))).toEqual([])
    const onOrder = await asBrand(alpha, seen, 'GET', `/files?recordType=SalesOrder&recordId=${id('sales:SO1')}`)
    expect((onOrder.files as Json[]).map((file) => file.originalName)).toContainEqual(expect.stringMatching(/^Document \d+ of your order \d+\.pdf$/))
    expect(JSON.stringify(onOrder)).not.toContain(BRAND_ALPHA.fileName)
  })

  it('T33 the safety reports: Brand Beta’s door answers words only; once the company takes reports (its notice published, the switch on), a report of Brand Alpha’s is never met by Brand Beta, and a portal report answers its own number and words only', async () => {
    const alphaMarkers = await markersOf(w, BRAND_ALPHA, P1())
    expect(findMarkers(await asBrand(beta, seen, 'GET', '/portal/safety-reports/status'), alphaMarkers)).toEqual([])
    // The office opens the door as Admin › Privacy does: the safety-report notice published, then the company's switch.
    let notice = (await ok(P.admin, 'POST', '/privacy/notices', { companyId: companyA(), kind: 'SAFETY_REPORT', label: '2026-11', copyTexts: false }, 201)).notice
    for (const [locale, body] of Object.entries({ it: 'Informativa (inventata) sulle segnalazioni di sicurezza.', en: 'Made-up notice about safety reports.' })) {
      notice = (await ok(P.admin, 'PUT', `/privacy/notices/${notice.id}/texts/${locale}`, { body, version: notice.version })).notice
    }
    await stepped(w, P.admin)
    await ok(P.admin, 'POST', `/privacy/notices/${notice.id}/publish`, { version: notice.version })
    // The switch is kept on the company's own sales settings: saved as they stand (Sales › Settings).
    const rules = (await ok(P.owner, 'GET', `/sales/settings?companyId=${companyA()}`)).settings
    if (rules.company === null) {
      const { marginFloorPct, discountLimitPct, defaultValidityDays, defaultDepositPct } = rules.inForce
      await stepped(w, P.owner)
      await ok(P.owner, 'PUT', '/sales/settings', { companyId: companyA(), marginFloorPct, discountLimitPct, defaultValidityDays, ...(defaultDepositPct === null ? {} : { defaultDepositPct }) })
    }
    await stepped(w, P.admin)
    await ok(P.admin, 'PUT', '/privacy/safety-report-form', { companyId: companyA(), on: true })
    const status = await asBrand(beta, seen, 'GET', '/portal/safety-reports/status')
    expect(status).toMatchObject({ open: true })
    expect(findMarkers(status, alphaMarkers)).toEqual([])
    const publicStatus = await w.h.app.inject({ method: 'GET', url: '/public/safety-reports/status', remoteAddress: '198.51.100.9' })
    expect(findMarkers(publicStatus.body, alphaMarkers)).toEqual([])
    // A report the office files for Brand Alpha (from a mail, its garment's serial): the factory sees it; Brand Beta's portal
    // never meets its number — not in a search, a notice, a task or its returns.
    const report = (await ok(P.inspector, 'POST', '/sales/safety-reports', { companyId: companyA(), source: 'MAIL', partyId: P1(), serial: 'SEED-SN-0002', whatHappened: 'Made-up: the collar zip of AX-100 came loose.', wornAsIntended: true, injured: false, reporter: { name: 'Made-up Rider', email: 'rider.wall@example.com' } }, 201)).report
    expect(JSON.stringify(await ok(P.inspector, 'GET', '/sales/safety-reports'))).toContain(report.number)
    const number: Marker[] = [{ label: 'safety report', text: report.number }, { label: 'safety report', text: report.id }]
    for (const url of [`/portal/search?q=${encodeURIComponent(report.number)}`, '/portal/notifications', '/portal/tasks', '/portal/returns/grid?tab=ALL', '/portal/complaints', '/portal/safety-reports/status']) {
      const body = await asBrand(beta, seen, 'GET', url, undefined, null)
      expect(findMarkers(withoutEcho(url, body), number), url).toEqual([])
    }
    // What a portal report answers (the contract): its own number and words, the photo window — never another record.
    const answer = portalSendContract.response[201].shape
    expect(Object.keys(answer).sort()).toEqual(['photos', 'report', 'sent'])
    expect(Object.keys(answer.report.shape).sort()).toEqual(['id', 'number'])
    expect(Object.keys(answer.sent.shape).sort()).toEqual(['number', 'words'])
    expect(Object.keys(answer.photos.shape).sort()).toEqual(['max', 'mayUpload', 'until'])
  })

  it('T00 the name scan: no answer, mail or link page Brand Beta got holds a name, code, number, file name, address or id of Brand Alpha — nor the other way round', async () => {
    const alphaMarkers: Marker[] = await markersOf(w, BRAND_ALPHA, P1())
    // ---- B-CP-080 (W-CP-7): + Brand Alpha's team, its draft orders' words, files and references, and its factory designer's name
    // (Brand Beta has none named: never Alpha's).
    alphaMarkers.push(...teamMarkers(BRAND_ALPHA_TEAM), ...((G.alphaDraftWords ?? []) as string[]).map((text) => ({ label: 'draft order', text })))
    if (G.factoryDesignerName) alphaMarkers.push({ label: 'factory designer name', text: G.factoryDesignerName as string })
    // ---- end B-CP-080
    alphaMarkers.push(...packageMarkers())
    const betaMarkers: Marker[] = await markersOf(w, BRAND_BETA, P3())
    expect(alphaMarkers.length).toBeGreaterThan(20)
    expect(betaMarkers.length).toBeGreaterThan(10)
    const leaks = (who: string, markers: readonly Marker[]) =>
      seen.filter((entry) => entry.who.startsWith(who)).flatMap((entry) => findMarkers(withoutEcho(entry.url, entry.body), markers).map((found) => `${entry.who} ${entry.method} ${entry.url} (${entry.status}): ${found}`))
    expect(leaks('beta', alphaMarkers)).toEqual([])
    expect(leaks('alpha', betaMarkers)).toEqual([])
    const mailsTo = async (brand: BrandInWorld) => {
      const addresses = new Set(await addressesOf(w, brand))
      return w.h.ses.mails.filter((mail) => [...mail.to, ...mail.cc, ...mail.bcc].some((address) => addresses.has(address.toLowerCase())))
    }
    expect((await mailsTo(beta)).flatMap((mail) => findMarkers(mailText(mail.raw), alphaMarkers).map((found) => `${mail.templateKey}: ${found}`))).toEqual([])
    expect((await mailsTo(alpha)).flatMap((mail) => findMarkers(mailText(mail.raw), betaMarkers).map((found) => `${mail.templateKey}: ${found}`))).toEqual([])
    // What the scan read, to prove it read them all: both brands' portal answers, Beta's link pages, and both brands' mails.
    expect(new Set(seen.map((entry) => entry.who))).toEqual(new Set(['alpha portal', 'beta portal', 'beta link']))
    expect(seen.filter((entry) => entry.who.startsWith('beta')).length).toBeGreaterThan(100)
  })

  it('Z1 no route answered 500 during the flow', async () => {
    await settle()
    expect(unexpected.map((report) => `${report.context.method} ${report.context.route}: ${report.name}: ${report.message} ${report.stack.slice(0, 3).join(' | ')}`)).toEqual([])
  })
})
