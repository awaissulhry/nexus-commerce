import { expect, test, type Locator, type Page } from '@playwright/test'
import { BRAND_ALPHA, BRAND_BETA } from '../../src/lib/testing/two-brands'
import { expectNothingOf } from './_harness/brand-scan'
import { seen, type Desk, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal, type PortalDesk } from './_harness/two-brands'
import { answerOf, byApi, day, dialog, pickDate, png, press, routerActivity } from './_harness/ui'
import { chooseFromMenu, pdf } from './_harness/ui' // F-OF T.2: a card's ⋯, the made-up files of step 16
import { exactly, startsWith, words } from './_harness/words'
import { changesBar, expectNoMoney, gridCell, linesGrid, sizeRowId, typeInCell } from './_harness/lines-grid'
import { openOrdersLook } from './_harness/portal-sheet'
// F-MS-106 (set the stage by hand): the customer's own stage and count words, and the domain's held words (no catalogue key has them).
import { shownFileName } from '@nexus/factory-domain/files/shown-name'
import { COUNT_TO_FOLLOW_WORDS } from '@nexus/factory-domain/production-brand/portal-read'
import { STAGE_SET_REFUSAL_WORDS } from '@nexus/factory-domain/production-brand/stage-set'
import { READY_UNRELEASED_WORDS } from '@nexus/factory-domain/production-brand/stage-set' // F-SC-W5: Ready to ship by hand, warned
import { STAGE_WORDS } from '@nexus/factory-domain/production-brand/words'
// F-PT T.2 (order PRODUCTION tab): step 12's world, made through the real API (th9-production-world.ts, no stage of its own).
import { askState, productionWorld, WORLD_WORDS } from './th9-production-world'
// F-OC T.2 (order CHANGES tab): the request mail the customer's ask sends (the FAKE mailbox holds it).
import { APPROVAL_MAIL_TEMPLATES } from '@nexus/factory-domain/approvals-out/mail'
// F-OM T.2 (order MONEY tab): step 14's world, made through the real API (th9-money-world.ts, no stage of its own).
import { MONEY_WORDS, moneyWorld, scheduleOf } from './th9-money-world'

/**
 * F-OP-129 — UI golden flow TH-9: THE ORDER PAGE AT THE END (order page plan N1–N6; 10-order-page §2, §5, §7, §8, §13; review R-4,
 * R-6, R-7, R-9, R-11). Runs right after 16-close (stages.ts AFTER_STAGES) or alone on a fresh stack (`--stages th9-order-page`): it
 * makes its own world once — the seeded P1 as Brand Alpha and P3 as Brand Beta with their portal buyers (two-brands.ts), one order for
 * A typed by the Owner while a made-up rule asks Finance's yes of every typed order (set-up, as B-OP-071 O2), and the seeds' orders
 * of P1 (SEED-SO-0002, SEED-SO-0003 with released garments; SEED-SO-W39-01 waiting for a yes, SEED-SO-W39-02 with a change that asks
 * the yes again). Then, through the order page's screens, at 1440 × 900:
 *   1  the yes in place: the order the Owner typed waits — held for her ("another person decides", rule 42), confirmed in place by
 *      Finance with the code; SEED-SO-W39-01's credit yes is Finance's (the Owner reads who decides) and held in its stale words
 *      for Finance with the no as its door (the seeds give every request a made-up fingerprint, op-fx4); SEED-SO-W39-02's change
 *      refused in place with a reason and words (its yes is stale by design: the page says so and offers the no). Lane rule (Sales =
 *      no price): the acts with prices are the Owner's or Finance's; Sales keeps the no-price ones (the quantity change of step 3, D1);
 *   2  make a work order in place (the planner, the Lines tab's More ▾ — owr-buildc-f6: Linked records draw no door on the real page): a
 *      DRAFT of the new order; the production lane releases it (set-up: 10-work-order's flow);
 *   3  Lines changed in place (Sales, F-OL-05): Review and save (owr-s2-42: the design's window — the table Line · what / Before /
 *      After, no money for Sales) — Save changes; the toast says what each work order did (the released one waits for production, the
 *      new pieces follow now as a new DRAFT); the planner decides the waiting change on the order page;
 *   4  tracking typed, corrected and cleared on SEED-SO-0003's shipment (a carrier booked by hand): "No live tracking" (owb-ss-f4: on
 *      the shipment's page › Carrier & tracking, one click from the order's line, as every act of the old row ⋯ — owb-ss-lm1d);
 *   5  a shipment made elsewhere: the dialog on SEED-SO-0002 — its released garments, the paper DDT, no Nexus DDT number; the live
 *      rules said under the fields;
 *   6  a combined shipment of two orders (B-OP-047: N6 on) made in place on SEED-SO-0003 with SEED-SO-0002 added, "Also carries" on
 *      both orders; customer B's orders never offered;
 *   7  the files viewer walk by keys (→ / ←, Esc back to the card);
 *   8  two customers: B's portal answers A's orders with the neutral refusal; A's pages hold nothing of B; the page at rest asks little;
 *   9  F-OO-215 (order overview lane): SEED-SO-0002's Overview, sections 1–6 — the Where card's answer (the order's life, L9), the strips and the moves
 *      row, a line's ⋯, the People rows, Next dates (Decide… when a refused date waits; Requested in its small dialog), Requests &
 *      changes whose number (N14: what waits) is "Changes (N) ›" and the Changes badge, Linked records = the design's rows (owr-buildc-f6: Customer ›,
 *      the Work orders row while the order has one, no Shipments row);
 *  10  F-OO-215: sections 8 and 7 — a custom value saved beside Order facts sends the order's version (B-OO-014) and the page reads the
 *      order again (the office note saved next goes through at the new version); the sheet's edit at the version read before is stale.
 *  11  F-MS-106 (set the stage by hand) — F-SC-W5 (stage control B, the Owner's pick: full control): SEED-SO-W39-02, the Owner's own
 *      case (In production, no work order, no production state yet): the Planner clicks Sewing on the strip — the ONE dialog opens with
 *      Sewing picked — and sets it (System or scanners down, a note): the headline "In production · Sewing", the hand row with who and
 *      why, the History line, the Orders sheet's hand mark (ms-fx1: in Where it is on the customer page's Work tab, as Sales); P1's
 *      buyer reads a plain Sewing (no count is claimed), may still mark it Urgent (nothing cut), never "by hand"; the Planner clicks
 *      Ready to ship — the dialog warns quality has not released every piece — and sets it; Change… opens on Ready as it stands, held
 *      while nothing differs, and another reason alone is taken (the buyer told nothing); Change… down to Cutting says it is told as
 *      a correction — the buyer reads "Cutting · Count to follow"; on the Production tab a step of the stage bar opens the same dialog;
 *      Clear… says what the customer was told (the API's notice) → Preparing again; Sales sees the door held in words and the strip
 *      as its one link, and a Confirmed order shows the door held.
 *  12  F-PT (order PRODUCTION tab, T.2): the tab at the end, on the order of steps 1–3 — its world made by the API (supervisor, a
 *      production hold, Ask for an update as the tab sends it, the supervisor's reply in the thread, the promise moved twice): Sales'
 *      Ask for an update opens the ready ask; the reply answered it (C1) — Production now's "Latest update" quotes it; Dates & plan's
 *      promise history shows the moves and its We promised door opens the ONE promise dialog with its honest hint; the planner lifts
 *      the hold from Problems & holds (the strip's own Lift…, the ONE lift dialog); a Read-only person reads the tab with no act.
 *  13  F-OC (order CHANGES tab, T.2; L5, R1, B-OC-001, B-OC-002): the tab at the end, on the same order — Sales lowers a size on
 *      Lines and saves with the tick on: the customer is asked on the revision (POST /approvals-out, one ask), by e-mail to its orders
 *      contact (the FAKE mailbox holds the request mail and its link) and the notice says so; Waiting on Brand Alpha draws the revised
 *      order asked (never an amount); the brand's buyer, who may approve, confirms the new version in its portal with a typed name;
 *      the row is gone and What changed says "Customer said yes" on that revision; the planner decides the work-order change the
 *      save left waiting from Waiting › Still to do (Decide…, the ONE review window); a Read-only person reads the tab with no act.
 *      Step 9 also follows "Changes (N) ›" to the tab: its Waiting says the same N (ONE list; N14: N is what waits, not a sum).
 *  14  F-OM (order MONEY tab, T.2; L1, L3, B-OM-016, B-OM-017, B-OM-020): the tab at the end, on two orders of Brand Alpha made by the
 *      API (th9-money-world.ts) — Finance accepts the deposit short (bank charges) from its row's ⋯: it counts as paid and the Lines'
 *      More ▾ offers the planner Make work orders; the balance moved by hand says "Set by hand"; the margin shows the commission set by hand
 *      and the target; Accept the difference… from Price check's ⋯ → "Accepted by hand"; Undo this payment… on the other order's
 *      part payment; Sales reads words, never an amount, no money door, no Price check, no Margin; Read-only finds no act. B's buyer
 *      and A's Money: step 8 (?tab=money answers the neutral refusal).
 *  15  F-OS (order SHIPMENTS tab, T.2; plan D3–D6; 18-lead-settles L1, L8): the tab at the end, on the seeds' orders of P1 — on
 *      SEED-SO-0003, step 6's shared draft split into 3 in place (Warehouse's own Split, groups[]), a garment moved from it onto a
 *      new one, one new one merged into the other ("Merged into …"); SEED-SO-0002 taken off it in one go; a draft that travels
 *      without a DDT (a reason, "Set by hand") and its DDT put back; Tracking numbers… per parcel where a parcel may take one; on
 *      SEED-SO-0101's own-van shipment the expected arrival set by hand and Mark delivered… (no reason: our van) — the order follows;
 *      on SEED-SH-0001's carrier labels Mark delivered… with a reason ("Set by hand"); Sales and Read-only read every cell with no
 *      door; A's buyer reads the typed parcel numbers in the portal (B's portal refuses A's orders: step 8). Each part the world
 *      cannot give (no PACKED hand-booked shipment, no parcel without a label) is said in the report.
 *  16  F-OF (order FILES tab, T.2; 18-lead-settles L1–L9): the tab at the end, on SEED-SO-0002 — the Owner adds two files to Line 1 with
 *      Add files…; asks a person for a file (the Factory designer when the stack holds the role, else the Planner; said); as that
 *      person: Upload for this ask; back: "arrived to check" → Ask again… (why) → uploaded again → Accept… with "Share with {customer}"
 *      → A's buyer reads it in the portal's Documents; Rename… a file (a new version) → Versions… → Restore v1; Delete… the wrong file
 *      (why; the whole document); Sales reads the rows with the priced ask counted, never named; Read-only finds no Add, no Ask, and a
 *      card's ⋯ without Rename…. Step 7 (the viewer walk) is unchanged.
 * Not here, said in the report: cut pieces (the floor's flow: the extra-pieces outcome is held by the design case
 * lines-review-outcome, B-OP-071 O1 and the unit tests of F-OP-107), the record of a shipment made elsewhere whose garments are
 * released after the day it left (B-OP-071 O4 records one; owr-b-92: the seeds' releases are past, step 5 proves Record free and
 * leaves it unpressed — its garment is step 6's), and the invoices of a shared shipment that left (B-OP-045).
 */

const OD = words('orders')
const PROD = words('production')
const CF = words('admin-fields') // F-OO-215: the custom fields panel's words
const APPROVALS = words('approvals')
const DEPTH = words('warehouse-shipments-depth')
const POPUPS = words('record-thread-popups')
const PO = words('portal-orders')
const SHIP = words('shipments')
const SPAGE = words('shipment-page')
const SWIN = words('shipment-window') // owr-s3-5: the shipment window's own words (its link to the page)
// F-OS-301 (order SHIPMENTS tab): the tab's own words (Tracking numbers…, the consignment number, Save the numbers).
const OS = words('order-shipments')
// F-MS-106: the portal's production list and the order's History.
const ACTS = words('portal-order-acts')
const CHL = words('change-log') // owr-s2-bgf3: the order log's words (the Changes tab's History)
// F-PT T.2: the lift dialog's and the note dialog's own words.
const PWO = words('production-work-orders')

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A catalogue sentence's words before its first placeholder (the key's raw text). */
const lead = (text: string) => text.split(/\{[a-zA-Z]+\}/)[0]!.trim()
const notHere = (description: string) => test.info().annotations.push({ type: 'not here', description })
/**
 * owr-b-76 → owr-buildc-f6 (row 19; plan-BUILD-C-f5f6 "th9 move"): Make work orders… on the real order page. The Work orders section draws
 * none while the page runs on the flow's reads (owr-ord-fin1), and Linked records draw no door there any more (owr-buildc-f6).
 * owr-s4-f7c-more (END RUN 20; the lead's pick A: no function may be lost): the planner may not change lines, so the Lines tab is the READ
 * table (no line ⋯); its door is the Lines head's "More for the lines" › "Make work orders…" (the same New work order dialog), which the
 * design face keeps for a reader on the read table only (who changes lines has each line's ⋯). The band's ⋯ offers it only in production.
 */
// Session 2 (N2–N10, #3257 / #3269): the Lines tab is THE lines grid; for who plans the work and changes no line, "Make work orders…" is
// the grid bar's own button (its one act there; a writer has it in each row's menu) — the "More for the lines" menu is gone with the old table.
const makeWorkOrdersButton = (page: Page) => linesGrid(page).getByRole('button', { name: OD('bandMenu.makeWorkOrders'), exact: true }).first()

/**
 * N14 (#3260, "one number everywhere"): the order's ONE number (the Overview card's chip = the Changes badge) is what waits for this reader —
 * the "Waiting on us" head's count when above 0, else the "Waiting on <customer>" head's count. "Still to do" and "Also open" are no waits:
 * each head still says its own count ("Also open" none, alsoOpenUncounted), and neither is in the number. A design-face head is its words
 * and its count chip ("WAITING ON US" + "1", owr-s2-27 / -42); the older face says "Waiting on us · 1".
 */
async function waitsNumberOf(scope: Locator): Promise<{ readonly number: number; readonly heads: readonly string[] }> {
  const countIn = (head: string) => Number(/(?:·\s*)?(\d+)\s*$/.exec(head)?.[1] ?? NaN)
  const heads = await scope.locator('.fw-oc-grp-h > h3:not([id$="-also"]), .fw-so-rq-group > h3:not([id$="-also"])').allInnerTexts()
  expect(heads.every((head) => Number.isInteger(countIn(head))), `each group says its count: ${heads.join(' | ')}`).toBe(true)
  await alsoOpenUncounted(scope)
  const countOf = async (group: 'us' | 'customer') => {
    const head = scope.locator(`h3[id$="-${group}"]`)
    return (await head.count()) > 0 ? countIn(await head.first().innerText()) : 0
  }
  const onUs = await countOf('us')
  return { number: onUs > 0 ? onUs : await countOf('customer'), heads }
}

/** N14 (#3260, "one number everywhere"): the "Also open" group, when it is there, says its own words and no number (the count leaves it out). */
async function alsoOpenUncounted(scope: Locator): Promise<void> {
  const also = scope.locator('h3[id$="-also"]')
  if ((await also.count()) === 0) return
  const said = (await also.first().innerText()).trim()
  expect(said.toLowerCase(), '"Also open" says its own words').toBe(FLOW('owr.waiting.also').toLowerCase())
  expect(said, '"Also open" has no number').not.toMatch(/\d/)
}

/** The made-up words of this stage. */
// op-fx4: a reference of this stage's own, not Brand Alpha's fixture one: th1a-sheet (later in the run) calls P1 Brand Beta and
// scans its rows for Brand Alpha's markers, the fixture's reference among them.
const PO_REF = 'T-TH9-PO-0001'
const TRACKING = ['T-TH9-TRK-0001', 'T-TH9-TRK-0002'] as const
const TRACK_LINK = 'https://track.example.com/T-TH9-TRK-0002'
const PAPER_DDT = 'T-TH9-77/2026'
const AMEND_REASON = 'Made-up: Brand Alpha wants two more 50 and one fewer 52.'
const LG = words('lines-grid') // session 2 (N2–N10): the lines grid's words (its bar, a typed cell's mark, its columns)
const REFUSE_WORDS = 'Made-up: asked about an older version of the order; ask it again on this one.'
const LIFT_REASON = 'Made-up: the lining roll came in (TH9).' // F-PT T.2
// ---- F-OF T.2 (order FILES tab): step 16's words and files (made up; nobody of the floor named) ----
const FV = words('record-thread-files-view')
const FA = words('file-asks')
const RF = words('record-files')
// ---- F-CM T.3 (customer MONEY tab, 15-steps T.3): step 17's words — the tab's own (customer-money) and Finance's ----
const CMW = words('customer-money')
const FIN = words('finance')
const MOVE_REASON = 'Made-up: the customer asked one more day for the balance (TH9 step 17).'
/** YYYY-MM-DD as the office writes a day in English (formatDate: en-GB, 2-digit day and month). */
const dayWords = (iso: string) => iso.split('-').reverse().join('/')
/** The day after `iso` (YYYY-MM-DD). */
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
// ---- end F-CM T.3
const FILES_WORDS = {
  ask: 'Made-up: the pattern PDF for size 52, with seam allowances (TH9 step 16).',
  again: 'Made-up: the seam allowance is missing on the back panel (TH9 step 16).',
  priced: 'Made-up: the costed tech pack for the customer (TH9 step 16).',
  wrong: 'Made-up: uploaded to the wrong order (TH9 step 16).',
} as const
const FILES = { spec: pdf('T-TH9 size spec SEED-JKT-02'), wrong: pdf('T-TH9 wrong file'), first: pdf('T-TH9 pattern size 52 first'), second: pdf('T-TH9 pattern size 52 second') } as const
const SPEC_RENAMED = 't-th9-size-spec-seed-jkt-02-final.pdf'
// ---- end F-OF T.2
const CHANGE_REASON = 'Made-up: Brand Alpha wants one fewer 52 (TH9 step 13).' // F-OC T.2
// ---- F-OS T.2 (order SHIPMENTS tab): step 15's made-up words (office only; nobody of the floor named) ----
const SHIP_WORDS = Object.freeze({
  move: 'Made-up: one garment goes with the other draft (TH9 step 15).',
  takeOff: 'Made-up: SEED-SO-0002 leaves on its own date (TH9 step 15).',
  noDdt: 'Made-up: an immediate invoice travels with these goods (TH9 step 15).',
  ddtBack: 'Made-up: the DDT is issued after all (TH9 step 15).',
  labelled: 'Made-up: the customer confirmed the delivery by phone; the carrier never scanned it (TH9 step 15).',
  parcel: (seq: number) => `T-TH9-PCL-000${seq}`,
  eta: 'Made-up: the driver gave the day of the round (TH9 step 15).', // os-fx6
})
// ---- F-OO-215 (order overview lane): SEED-SO-0002's Overview ----
/**
 * SEED-SO-0002's headline as the seed gives it: its status words (its stage follows them, "Partly shipped · …"). B-OO-016 (Owner D9,
 * his pick A): the seed gives SEED-SO-0002 the status its facts give, PARTLY_SHIPPED (SEED-WO-0001 released, SEED-SH-0001 left with
 * part of it). Every other check of steps 9 and 10 asserts behaviour, never this status.
 */
const LIFE = words('order-life') // owb-of-f3: the nine words of a life (L9), the Where card's answer
const PROFILE = words('chat-profile')
const ANSWER = words('portal-answers')
const HOME = words('portal-customer-home')
const FLOW = words('order-record-flow') // owb-of-f3: the order page's look-match words (Asks & changes' All changes)
/** This stage's own order custom field (for every customer, office only) and its made-up values. */
const FIELD = { code: 'th9ui_box_note', labelEn: 'Box note TH9 (made up)', labelIt: 'Nota scatola TH9 (inventata)' } as const
const FIELD_VALUE = 'Made-up: two jackets per box, TH9 page'
const SHEET_VALUE = 'Made-up: from the sheet at the old version, TH9'
const OFFICE_NOTE = 'Made-up: call before delivery, TH9 office note.'
// ---- end F-OO-215
// ---- F-MS-106: the office's note beside the stage set by hand (never the customer's to read; never a person of the floor) ----
const HAND_NOTE = 'Made-up: the sewing room tablets were offline all morning, TH9.'

type Json = Record<string, any>
type Made = { id: string; number: string }

/** The order page's band yes: "Confirm the order" (a sales order) or "Approve: <kind>" (another kind of request). */
const YES = new RegExp(`^(${escape(OD('approval.confirm'))}|${escape(lead(OD('approval.approveKind')))})`)
const DONE = new RegExp(`^(${escape(OD('approval.confirmed'))}|${escape(OD('approval.approved'))})`)

async function orderOf(flow: Flow, page: Page, number: string): Promise<Made> {
  const list = await flow.read(page, `/sales/orders?q=${encodeURIComponent(number)}`)
  const row = ((list.orders ?? list.items ?? []) as Json[]).find((entry) => entry.number === number)
  expect(row, `the order ${number} (the seeds')`).toBeDefined()
  return { id: row!.id as string, number }
}
const statusOf = async (flow: Flow, page: Page, orderId: string): Promise<string> => ((await flow.read(page, `/sales/orders/${orderId}`)).order.status as string)
const tabs = (page: Page): Locator => page.getByRole('navigation', { name: OD('record.tabsLabel'), exact: true })
/**
 * owb-ss-f4 (the truth of owb-ss-lm1d #2154, the Owner's LOOK MATCH): the order's Shipments tab draws ONE line per shipment — its
 * number, pieces, parcels, "To … · carrier · Also carries … · Left / Expected / Delivered … · DDT · Split from / Merged into" and the
 * tracking, its state, its ONE next step and its open link "Open shipment SH-…" (its page in Warehouse, where the old row's ⋯ acts are).
 */
/** owr-s3-5 step 2: the line's open door is a button that opens the shipment window where the order reads its shipping (else a link). */
const shipmentDoor = (scope: Page | Locator, number: string): Locator => scope.getByRole('button', { name: OS('line.open', { number }), exact: true }).or(scope.getByRole('link', { name: OS('line.open', { number }), exact: true }))
const shipmentLine = (page: Page, number: string): Locator => page.locator('#shipments .fw-os-line-wrap').filter({ has: shipmentDoor(page, number) })
/**
 * owb-ss-f4 → owr-s3-5 step 2: the line's open door → the shipment's page in Warehouse, then one of its sections when asked. Where the
 * order reads its shipping the door opens the shipment window first, whose "Open SH-… in Warehouse" goes on to the same page (F1, S2's
 * local run of th9: it looked for a link).
 */
async function openShipment(desk: Desk, orderId: string, number: string, section?: 'lines' | 'carrier'): Promise<void> {
  const { page } = desk
  await desk.go(`/sales/orders/${orderId}?tab=shipments`)
  const open = shipmentDoor(shipmentLine(page, number), number).first()
  await seen(open, 60_000)
  const windowDoor = (await open.evaluate((node) => node.tagName)) !== 'A'
  await press(open)
  if (windowDoor) {
    const win = dialog(page)
    await seen(win, 60_000)
    await press(win.getByRole('link', { name: SWIN('openInWarehouse', { number }), exact: true }))
  }
  await page.waitForURL(/\/warehouse\/shipments\/[^/?]+/, { timeout: 60_000 })
  // The shipment is ONE page now; its parts (lines and boxes, courier and tracking …) are rows of its ⋯.
  if (section) {
    const part = page.locator(`[data-tab-id="${section}"][aria-current="page"]`) // the part's own page: its tab is the open one
    await chooseFromMenu(page.getByRole('button', { name: SHIP('record.more'), exact: true }).first(), page.getByRole('menuitem', { name: SPAGE(`parts.${section}`), exact: true }), part)
    await seen(part, 60_000)
  }
  await seen(section === 'carrier' ? page.getByRole('heading', { name: DEPTH('transport.title'), exact: true }) : page.getByRole('button', { name: SHIP('record.more'), exact: true }).first(), 60_000)
}
/** owb-ss-f4: an act of the shipment page's ⋯ (Split…, Move garments to…, Merge into…, travels without a DDT…), its window in place. */
async function shipmentAct(desk: Desk, orderId: string, number: string, item: string): Promise<Locator> {
  const { page } = desk
  await openShipment(desk, orderId, number)
  await chooseFromMenu(page.getByRole('button', { name: SHIP('record.more'), exact: true }).first(), page.getByRole('menuitem', { name: item, exact: true }))
  const box = dialog(page)
  await seen(box, 60_000)
  return box
}
/** The tab's Create shipment… — "Create shipment · 12 pieces…" while pieces are ready (owb-ss-lm1c: in the tab's answer line). */
const CREATE_SHIPMENT = new RegExp(`^(${escape(OD('step.createShipment'))}|${escape(lead(OS('ships.create.withCount')))})`)

/**
 * The waiting order's yes in place by the first of `desks` it is allowed to (the Owner first; a request addressed to Finance may be
 * Finance's alone), with the person's code when asked; the band's notice after.
 */
async function yesInPlace(flow: Flow, desks: readonly Desk[], orderId: string): Promise<Desk> {
  for (const desk of desks) {
    const { page } = desk
    // F-OO-111 → owr-s2-39a / owr-s2-42 (the design face; prototype rec.js orderBody: ONE notice, on Overview): the yes is read in
    // Overview's "Where it is" strip (the SAME door, YesDoorView); no tab draws the yes banner any more on the real page.
    await desk.go(`/sales/orders/${orderId}?tab=overview`)
    const yes = page.getByRole('button', { name: YES }).first()
    // op-fx4 (F-OP-101's doors): a reader who is not its approver reads who decides and gets no yes; the asker's yes is held.
    const notTheirs = page.getByText(new RegExp(`${escape(lead(OD('approval.whoDecides')))}|${escape(OD('approval.selfAsked'))}`))
    await seen(yes.or(notTheirs), 60_000)
    if (!(await yes.isVisible()) || !(await yes.isEnabled())) continue
    await answerOf(page, 'POST', /^\/approvals\/tasks\/[^/]+\/approve$/, async () => {
      await press(yes)
      await flow.stepUp(page, desk.person)
    })
    await seen(page.getByText(DONE).first(), 60_000)
    return desk
  }
  throw new Error(`the yes of ${orderId} is held for every desk asked (${desks.map((desk) => desk.person.key).join(', ')})`)
}

/**
 * The tracking dialog of a shipment: the number and its typed link (F-OP-135), saved or cleared. F-OS-301: a shipment with parcels
 * names its number "Consignment number (tracking, AWB or B/L)" and saves with "Save the numbers" (one without parcels keeps "Tracking
 * number" and Save). owb-ss-f4 (owb-ss-lm1d): the row's "Tracking numbers…" left the order's tab — the same window opens from the
 * shipment's page › Carrier & tracking › How it travels: "Type the tracking number…" (or "Change the tracking number…").
 */
async function typeTracking(desk: Desk, orderId: string, number: string, tracking: string | null, link: string | null): Promise<void> {
  const { page } = desk
  await openShipment(desk, orderId, number, 'carrier')
  await press(page.getByRole('button', { name: new RegExp(`^(${escape(DEPTH('transport.typeTracking'))}|${escape(DEPTH('transport.changeTracking'))})$`) }).first())
  const box = dialog(page)
  await seen(box)
  await box.getByRole('textbox', { name: OS('door.tracking.consignment'), exact: true }).or(box.getByRole('textbox', { name: DEPTH('transport.trackingNumber'), exact: true })).fill(tracking ?? '')
  if (link !== null) await box.getByRole('textbox', { name: DEPTH('transport.trackingLink'), exact: true }).fill(link)
  await press(tracking === null ? box.getByRole('button', { name: DEPTH('transport.clearTracking'), exact: true }) : box.getByRole('button', { name: OS('door.tracking.go'), exact: true }).or(box.getByRole('button', { name: DEPTH('transport.saveTracking'), exact: true })))
  await expect(box).toBeHidden({ timeout: 30_000 })
}

// ---- F-OO-215: the Overview's cards and the tab badges, as a reader finds them ----
/** An Overview card by its heading (the cards without a class of their own: Progress, Linked records, Order facts). */
const cardOf = (page: Page, title: string): Locator => page.locator('.fw-so-overview .nds-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
/** The Production tab's "Plan and material" (dates, material, papers, the way of each line), opened. */
async function openPlan(page: Page): Promise<void> {
  const plan = page.locator('details').filter({ has: page.locator('summary', { hasText: startsWith(FLOW('tb.plan')) }) }).first()
  await seen(plan, 60_000)
  if ((await plan.getAttribute('open')) === null) await plan.locator('summary').first().click()
  await seen(page.locator('#dates'), 60_000)
}
/** The one card "Facts and links", with its "More facts and links" open: the working facts, the linked records and the custom fields. */
async function factsAndLinks(page: Page): Promise<Locator> {
  const card = cardOf(page, FLOW('tb.facts.title')).first()
  await seen(card, 60_000)
  const more = card.locator('details.fw-flow-morefacts').first()
  if ((await more.getAttribute('open')) === null) await more.locator('summary').first().click()
  return card
}
/** A tab's badge (its count), or null when the tab draws none. */
async function badgeOf(page: Page, tab: string): Promise<number | null> {
  // owr-s2-27 (the design face): a count that needs you ("Changes 3 · Something here waits on you") is drawn in the tab's own toned
  // label, not in the DS's `.nds-tab-count` — so the number is read from what the tab link shows (F1, S2's local run of th9).
  const link = tabs(page).getByRole('link', { name: startsWith(OD(`tab.${tab}`)) }).first()
  const match = /(\d+)/.exec((await link.innerText()).replace(OD(`tab.${tab}`), ''))
  return match ? Number(match[1]) : null
}
/** The first number of a text ("5 · 2 in work" → 5), or null. */
const leadingNumber = (text: string): number | null => {
  const match = /^\s*(\d+)/.exec(text)
  return match ? Number(match[1]) : null
}
/** Opens a door (a dialog) and closes it with Escape — or, held, notes its words in the report; never pressed when held. */
async function openAndClose(page: Page, door: Locator, what: string): Promise<void> {
  await seen(door, 60_000)
  if ((await door.getAttribute('aria-disabled')) === 'true') {
    notHere(`${what}: held for this reader — ${(await door.getAttribute('aria-description')) ?? 'no words'}`)
    return
  }
  await press(door)
  const box = dialog(page)
  await seen(box, 60_000)
  await page.keyboard.press('Escape')
  await expect(box).toBeHidden({ timeout: 30_000 })
}
// ---- end F-OO-215

// ---- F-OC T.2: the brand's buyer may answer a yes ("Can approve"), as a customer that re-confirms its revised orders ----
async function buyerMayApprove(flow: Flow, office: Desk, partyId: string): Promise<void> {
  const access = await flow.read(office.page, `/partners/${partyId}`)
  const person = ((access.people ?? []) as Json[]).find((entry) => String(entry.email).toLowerCase() === BRAND_ALPHA.portalPerson.email.toLowerCase())
  expect(person, `${BRAND_ALPHA.tradeName}'s buyer is invited`).toBeTruthy()
  if ((person!.capabilities as string[]).includes('approve')) return
  byApi('the buyer’s "Can approve" (the customer page’s people window gives it; its own flow walks it)')
  await flow.write(office.page, 'POST', '/auth/office/step-up', { code: await flow.code(office.person) })
  await flow.write(office.page, 'PATCH', `/partners/${partyId}/people/${person!.id}`, { capabilities: [...new Set([...(person!.capabilities as string[]), 'approve'])], version: person!.version })
}
// ---- end F-OC T.2

/** Opens an address of A's record in B's portal and waits for its neutral words; the page holds nothing of A. */
async function refusedToBeta(beta: PortalDesk, path: string, ofAlpha: readonly string[], where: string): Promise<void> {
  // owr-s1-th9 (END RUN 10, run 47448241924 — NOT a leak): the band's Back goes to the page this tab came from (owr-b-57 / owr-b-59:
  // portal/shell/back.ts on the tab's own history, lib/record-frame/use-back.ts). Opened one after the other, the refused page's Back
  // held the address B itself had typed just before — another of A's ids — and the scan below reads every link. So B's own Home first:
  // each refused page's Back is B's own page, and the scan stays strict on everything else.
  await beta.go('/')
  await beta.go(path)
  await seen(beta.page.getByText(PO('record.missing')).first(), 60_000)
  await expectNothingOf(beta.page, BRAND_ALPHA, ofAlpha, where)
}

export default defineStage({
  proves:
    'the order page at the end: the Files tab at the end (F-OF T.2; s3-files N11/N31, files like Gmail): two files added at once on the order, an ask for a file uploaded, asked again, accepted and shared (the portal shows it), a file renamed and its v1 restored from its Versions…, a wrong file removed, put back from Removed and removed again by its tick box, Sales with the priced ask counted, Read-only with no act; the yes in place (a waiting order confirmed, a stale change refused with its reason; a yes the Owner asked is held for her); a work order made in place; edit mode’s strip says which work order follows now and which waits, Apply, the planner decides the waiting one on the order page; tracking typed, corrected and cleared ("No live tracking"); the made-elsewhere dialog with its paper DDT and its live rules; a combined shipment of two orders made in place (B-OP-047); the files viewer walk by keys; customer B never offered or shown A’s orders, A’s ids answer B’s neutral refusal; SEED-SO-0002’s Overview sections 1–8 (F-OO-215): the headline, strips and moves, a line’s ⋯, People, Next dates, Requests & changes = the Changes badge, Linked records = Customer ›, the Work orders row and no Shipments row, a custom value saved beside Order facts at the order’s version (the sheet’s edit at the old version stale), the office note saved after it; the Production tab at the end (F-PT T.2): the ready ask, the supervisor’s reply answering it (“Latest update”), the promise history and its door, a hold lifted from Problems & holds, Read-only with no act; the Changes tab at the end (F-OC T.2): a save with the tick asks the customer by e-mail (the FAKE mailbox), Waiting on the customer draws the revised order, the customer’s yes in its portal empties it and What changed says “Customer said yes”, the planner decides the waiting work-order change from Waiting, Read-only with no act; the Money tab at the end (F-OM T.2): a deposit accepted short (bank charges) counts as paid and the Lines’ More offers Make work orders, the balance "Set by hand", the margin’s hand cost and target, a price difference accepted by hand, a part payment undone, Sales with words and no amount, Read-only with no act; the Shipments tab at the end (F-OS T.2): split into several, a garment moved and a draft merged ("Merged into …"), an order taken off a shared draft in one go, a draft that travels without a DDT and its DDT put back, tracking numbers per parcel, the expected arrival set by hand and Mark delivered on our van (the order follows), Mark delivered over carrier labels with a reason ("Set by hand"), Sales and Read-only with no door',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const alphaId = await flow.seedId('party:P1')
    const betaId = await flow.seedId('party:P3')

    const world = await flow.step('set-up: P1 as Brand Alpha and P3 as Brand Beta with their portal buyers; a made-up rule asks Finance’s yes; an order for A (the Owner’s, with its prices); the seeds’ orders of P1', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      await ensureBrand(flow, sales, BRAND_BETA, betaId)
      // op-fx4: the seeds' requests for a yes carry a made-up fingerprint (STALE for every approver: SEED-SO-W39-01's credit yes as
      // SEED-SO-W39-02's change), so the yes in place is proven on a fresh request, as B-OP-071 O2 does: a made-up rule — every order
      // typed for company A waits for Finance's yes — switched on before the Owner types hers, off again once decided (step 1).
      const owner = await flow.desk('owner')
      const finance = ((await flow.read(owner.page, '/auth/roles')).roles as Json[]).find((role) => role.key === 'finance')
      expect(finance, 'the finance role').toBeDefined()
      await flow.write(owner.page, 'POST', '/auth/office/step-up', { code: await flow.code(owner.person) })
      const created = (await flow.write(owner.page, 'POST', '/approvals/rules', { kind: 'SALES_ORDER', companyId: flow.companyId, name: 'Made-up: every typed order waits for Finance', condition: { combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gt', value: '1' }] }, approver: { roleId: finance!.id }, sequence: 3, dueHours: 24 }, 201)).rule as Json
      await flow.write(owner.page, 'PUT', `/approvals/rules/${created.id}`, { version: created.version, active: true })
      // Lane rule (Sales = no price): an order typed with its prices is the Owner's; Sales keeps the no-price acts (step 3).
      const made = await flow.write(
        owner.page,
        'POST',
        '/sales/orders/manual',
        {
          companyId: flow.companyId,
          partyId: alphaId,
          customerRef: PO_REF,
          promiseDate: day(60),
          depositPct: null,
          // op-fx4: SEED-JKT-02 (the production seed's jacket of P1, its revision RELEASED with label, routing and BOM): step 2 releases
          // the work order made here; the product seed's SEED-JKT-01 stays a DRAFT revision, so its work order could never be released.
          lines: [{ styleId: await flow.seedId('production:style:JKT-02'), colourwayId: await flow.seedId('production:colourway:JKT-02:BLK'), unitPrice: '100', sizes: [{ size: '50', quantity: 4 }, { size: '52', quantity: 4 }] }],
        },
        201,
      )
      const seeded = {
        so2: await orderOf(flow, sales.page, 'SEED-SO-0002'),
        so3: await orderOf(flow, sales.page, 'SEED-SO-0003'),
        w3901: await orderOf(flow, sales.page, 'SEED-SO-W39-01'),
        w3902: await orderOf(flow, sales.page, 'SEED-SO-W39-02'),
      }
      const betaOrders = ((await flow.read(sales.page, `/sales/orders?partyId=${betaId}&limit=100`)).orders ?? []) as Json[]
      return { order: { id: made.order.id as string, number: made.order.number as string, status: made.order.status as string }, rule: created.id as string, ...seeded, betaNumbers: betaOrders.map((row) => row.number as string) }
    })
    const ofAlpha = [world.order.number, world.order.id, world.so2.number, world.so2.id, world.so3.number, world.so3.id, PO_REF, ...TRACKING, PAPER_DDT]

    await flow.step('1 · the yes in place: the Owner’s typed order held for her, confirmed by Finance with the code; SEED-SO-W39-01’s stale credit yes held for Finance; SEED-SO-W39-02’s change refused in place with its reason', async () => {
      const owner = await flow.desk('owner')
      const finance = await flow.desk('finance')
      // The yes the Owner asked (the set-up's made-up rule holds her typed order): held for its asker (rule 42, the Owner included),
      // confirmed in place by Finance with the code; the rule off again.
      expect(world.order.status, 'the made-up rule holds the typed order').toBe('PENDING_APPROVAL')
      // owr-s2-39a / owr-s2-42 (the design face): the yes is read in Overview's strip — for its asker the Confirm is HELD, its words
      // "You asked for this yes: another person decides" its reason (the DS's aria-description and tooltip). F1 (S2's local run of th9):
      // it looked for the old banner's words on Lines.
      await owner.go(`/sales/orders/${world.order.id}?tab=overview`)
      const own = owner.page.getByRole('button', { name: YES }).first()
      await seen(own, 60_000)
      await expect(own, 'nobody approves their own request').toBeDisabled()
      await expect(own).toHaveAttribute('aria-description', OD('approval.selfAsked'))
      const decided = await yesInPlace(flow, [finance], world.order.id)
      await flow.shot(decided.page, 'yes-confirmed')
      await expect.poll(() => statusOf(flow, owner.page, world.order.id), { timeout: 60_000 }).toBe('CONFIRMED')
      const rule = (await flow.read(owner.page, `/approvals/rules/${world.rule}`)).rule as Json
      await flow.write(owner.page, 'POST', '/auth/office/step-up', { code: await flow.code(owner.person) })
      await flow.write(owner.page, 'PUT', `/approvals/rules/${world.rule}`, { version: rule.version, active: false })

      // SEED-SO-W39-01 waits for its credit yes, Finance's: the Owner reads who decides (no yes of hers); Finance reads the yes held in
      // its stale words (the seeds' made-up fingerprint) and the no as its door — not decided here.
      await owner.go(`/sales/orders/${world.w3901.id}?tab=overview`) // owr-s2-39a / -42: "Who decides" is the Overview strip's words
      // owr-s2-39a / -42: on Overview the credit strip says who decides in its own words ("Credit hold — waits for Finance's yes · 22 d").
      await seen(owner.page.getByText(OD('where.strip.credit.waits', { who: 'Finance' }), { exact: false }).first(), 60_000)
      await expect(owner.page.getByRole('button', { name: YES }), 'the Owner is not its approver').toHaveCount(0)
      await finance.go(`/sales/orders/${world.w3901.id}?tab=overview`) // owr-s2-39a / -42: the yes door on Overview's strip
      await expect(finance.page.getByRole('button', { name: OD('approval.refuse'), exact: true }).first(), 'its no is Finance’s door').toBeEnabled({ timeout: 60_000 })
      await expect(finance.page.getByRole('button', { name: YES }).first(), 'its yes is stale: held').toBeDisabled()
      await flow.shot(finance.page, 'yes-stale-held')

      // SEED-SO-W39-02's change asks the Owner's role about an older version of the order (the seeds' made-up fingerprint: STALE by
      // design, op-19): the page holds the yes in the stale words before any press (op-fx4: the read says so, F-OP-101) and offers
      // the no, given in place with a reason and words.
      const { page } = owner
      // End check fix wave: this yes is the old change's (SALES_ORDER_CHANGE), which no banner ever holds (depth/model.ts
      // BANNER_YES_KINDS: the order's own and the credit's only): it is decided on its waiting row, place REQUEST, which Overview's
      // Requests & changes draws among the rows waiting on us (every one shown, F-OO-205). Lines draws no such row.
      await owner.go(`/sales/orders/${world.w3902.id}?tab=overview`)
      const yes = page.getByRole('button', { name: YES }).first()
      await seen(yes, 60_000)
      const refuse = page.getByRole('button', { name: OD('approval.refuse'), exact: true }).first()
      await expect(refuse, 'its no is the Owner’s door').toBeEnabled({ timeout: 60_000 })
      await expect(yes, 'its yes is stale: held').toBeDisabled()
      await expect(yes).toHaveAttribute('aria-description', OD('approval.refused.STALE'))
      await press(refuse)
      const box = dialog(page)
      const why = box.getByRole('combobox', { name: OD('approval.no.reason') })
      await seen(why, 60_000)
      await why.selectOption({ index: 1 })
      await box.getByRole('textbox', { name: startsWith(OD('approval.no.words')) }).fill(REFUSE_WORDS)
      await answerOf(page, 'POST', /^\/approvals\/tasks\/[^/]+\/reject$/, () => press(box.getByRole('button', { name: OD('approval.refuseGo'), exact: true })))
      await seen(page.getByText(OD('approval.refusedDone')).first(), 60_000)
      await flow.shot(page, 'yes-refused')
      await flow.settle()
      const after = (await flow.read(owner.page, `/sales/orders/${world.w3902.id}`)).order as Json
      expect(((after.openApprovals ?? []) as Json[]).filter((row) => row.kind === 'SALES_ORDER_CHANGE'), 'the change’s yes is decided').toEqual([])
    })

    const workOrder = await flow.step('2 · make a work order in place: the planner on Lines (the grid bar’s Make work orders…) → New work order → its DRAFT; released by the production lane', async () => {
      const planner = await flow.desk('planner')
      // owr-b-76 (END RUN 11 preflight): since owr-ord-fin1 (2b71a533b1) the real page (the flow's reads) draws no Make work orders in the
      // Work orders section. owr-buildc-f6 (row 19): Linked records draw no door on the real page either. owr-s4-f7c-more: the door is the
      // Lines tab's "More for the lines" › "Make work orders…" (the planner reads the READ table: no line ⋯), the same New work order dialog.
      // Session 2 (N2–N10): the lines grid's bar has it as its own button now (makeWorkOrdersButton).
      await planner.go(`/sales/orders/${world.order.id}?tab=lines`)
      const make = makeWorkOrdersButton(planner.page)
      await seen(make, 60_000)
      const box = dialog(planner.page)
      const created = await answerOf(planner.page, 'POST', /^\/production\/work-orders$/, async () => {
        await press(make)
        await seen(box.getByText(PROD('new.title')).first())
        await press(box.getByRole('button', { name: PROD('new.create'), exact: true }))
      })
      const made = created.workOrder as Json
      expect(made.status).toBe('DRAFT')
      // owr-b-87 (END RUN 16, run 47485824568): since owr-a-f8a (9d079bebb9; the lead's pick 5) a CONFIRMED order's Production tab is the
      // design's Baskets ("No basket yet. 1 line waits for a basket: …"): a DRAFT work order has no basket and is not listed there. Its own
      // page names its number (BUILD-C's owr-buildc-f6 takes the Work orders row out of Overview › Linked records, as the design's card).
      await planner.go(`/production/work-orders/${made.id}`)
      await seen(planner.page.getByText(made.number as string).first(), 60_000)
      await flow.shot(planner.page, 'work-order-made')
      // Its release is the production lane's own flow (10-work-order walks it through the screens).
      byApi('the release of the work order made here (10-work-order releases one through its screens)')
      const check = await flow.read(planner.page, `/production/work-orders/${made.id}/release-check`)
      const blockers = (check.blockers ?? []) as Json[]
      const fresh = (await flow.read(planner.page, `/production/work-orders/${made.id}`)).workOrder as Json
      await flow.write(planner.page, 'POST', `/production/work-orders/${made.id}/release`, { version: fresh.version, ...(blockers.length > 0 ? { materialOverride: { reason: 'Made-up: the leather arrives before cutting.' } } : {}) })
      return { id: made.id as string, number: made.number as string }
    })

    await flow.step('3 · Lines changed in place (Sales): Review and save as the design (the table, no money); Save changes says the released work order waits and the new pieces follow now; the planner decides the waiting change in place', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/${world.order.id}?tab=lines`)
      // F-OL-06 (Order LINES lane): no edit mode — the pieces are typed in the table. Two more 50 (a new DRAFT follows now), one fewer 52
      // (the released work order waits for production): one piece more, so the amount changes. Session 2 (N2–N10, #3257 / #3269): THE
      // lines grid, ONE row per size (the row `<line>~<size>`); earlier one Sizes run per line opened per-size boxes.
      const table = page.locator('.fw-lt')
      const grid = linesGrid(page)
      await seen(grid, 60_000)
      const lineId = (((await flow.read(page, `/sales/orders/${world.order.id}`)).order.lines as Json[])[0]!.id) as string
      const size50 = gridCell(grid, sizeRowId(lineId, '50'), 'pieces')
      const size52 = gridCell(grid, sizeRowId(lineId, '52'), 'pieces')
      await expect(size50).toHaveText('4', { timeout: 60_000 })
      await typeInCell(grid, sizeRowId(lineId, '50'), 'pieces', '6')
      await typeInCell(grid, sizeRowId(lineId, '52'), 'pieces', '3')
      // The mark under each changed cell ("was 4") and the bar at the foot: one change per size typed, "2 changes not saved".
      await expect(grid.getByText(LG('cell.was', { before: 4 }), { exact: true })).toHaveCount(2)
      const bar = changesBar(page, 2)
      await seen(bar)
      // Sales sees no money while changing: no price column (brand, factory, line total), no amount, no currency — in the grid to its
      // right edge, and nowhere on the tab.
      await expectNoMoney(grid, 'Sales changing the lines')
      await expect(table).not.toContainText('€')
      // The Totals card answers Sales with the pieces as typed ("9 pieces."), and no money figure (the design's card; its "You change
      // the pieces…" sentence is gone with the old table).
      await seen(table.getByText(OD('lines.head.pieces', { count: 9 }), { exact: true }).first())
      await expect(table.getByText(OD('lines.design.total'), { exact: true })).toHaveCount(0)
      await flow.shot(page, 'lines-changing-sales')
      await press(bar.getByRole('button', { name: LG('changes.reviewSave'), exact: true }))
      const reviewWindow = dialog(page)
      await seen(reviewWindow, 60_000)
      // owr-s2-42 item 4 (pins moved; prototype rec.js:392-405 leReviewModal): the design's table — Line · what, before → after, each
      // change "applies now"; Sales reads no money block (no Total before / after) and never an amount. What each work order does is
      // said once saved (the toast below), as the design's window draws no Production section. Session 2 (N2–N10): ONE row per size
      // changed — "Line 1 · <product> · 50 · Pieces" 4 → 6 and "… · 52 · Pieces" 4 → 3 (was ONE row "Sizes", "50: 4 · 52: 4" → "50: 6 · 52: 3").
      await seen(reviewWindow.getByRole('columnheader', { name: OD('review.colWhat'), exact: true }), 60_000)
      for (const [size, before, after] of [['50', '4', '6'], ['52', '4', '3']] as const) {
        const row = reviewWindow.getByRole('row').filter({ hasText: new RegExp(`· ${size} · ${escape(LG('col.pieces'))}`) })
        await expect(row, `the review's row of size ${size}`).toHaveCount(1)
        await expect(row.getByRole('cell')).toHaveText([new RegExp(`^${escape(lead(OD('review.line')))}`), before, after, OD('review.appliesNow')])
      }
      await expect(reviewWindow.getByRole('row')).toHaveCount(3) // the head and the two sizes: nothing else changes
      await expect(reviewWindow.getByText(OD('review.totalBefore'), { exact: true })).toHaveCount(0)
      await expect(reviewWindow).not.toContainText('€')
      // "Why (if you want)": the design's ONE box, focused on open.
      const why = reviewWindow.getByRole('textbox', { name: OD('review.whyIf'), exact: true })
      await expect(why).toBeFocused()
      await why.fill(AMEND_REASON)
      // The tick: on by default (the amount changes, as Sales reads it); taken off here (the ask is the approvals lane's flow).
      const ask = reviewWindow.getByRole('checkbox', { name: startsWith(OD('review.askAll')) })
      await expect(ask).toBeChecked()
      await ask.uncheck()
      await expect(ask).not.toBeChecked()
      await flow.shot(page, 'review-sales')
      const applied = await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/amendments$/, () => press(reviewWindow.getByRole('button', { name: OD('review.save'), exact: true })))
      expect((applied.workOrders.waiting as Json[]).map((entry) => entry.workOrderId)).toEqual([workOrder.id])
      expect((applied.workOrders.applied as Json[]).map((entry) => entry.route)).toEqual(['NEW_DRAFT'])
      // Not ticked: nothing asked of the customer (no re-acceptance), and no REVISED_ORDER question sent.
      expect(applied.amendment).toMatchObject({ reacceptance: 'NOT_NEEDED' })
      // The toast names what followed and what waits; the bar is gone, the boxes say the saved pieces.
      const changed = (applied.workOrders.applied as Json[]).map((entry) => entry.number).filter(Boolean).join(', ')
      await seen(page.getByText(OD('save.done.both', { changed, waits: workOrder.number }), { exact: true }).first(), 60_000)
      await expect(bar).toHaveCount(0)
      await expect(size50).toHaveText('6')
      await expect(size52).toHaveText('3')
      await flow.settle()

      // The planner decides it on the order page (F-OP-116, A14) — F-PT-105 (T.2): in Work orders' ONE strip "Waiting for a
      // decision", each change one row with its Decide…, which opens the ONE review window (Approvals' WorkOrderChangeReview as is)
      // → Lower to the order.
      // The design face (owr-s2-14 / S3 / S5's Production sections): the Production tab draws no Work orders strip any more; the change
      // waits as a "Still to do" row on the Changes tab with the SAME ONE Decide… (RequestsSection StillDoorView, F-OC-104). F1 (S2's
      // local run of th9): it looked for the old strip.
      const planner = await flow.desk('planner')
      await planner.go(`/sales/orders/${world.order.id}?tab=changes`)
      const decide = planner.page.getByRole('button', { name: OD('productionTab.wo.decide'), exact: true })
      await seen(decide, 60_000)
      await press(decide.first())
      const review = dialog(planner.page)
      await seen(review, 60_000)
      // What is done is said at the foot of the page and goes after some seconds: the look for it begins before the press.
      await Promise.all([
        seen(planner.page.getByText(OD('wo.changeApplied', { number: workOrder.number })).first(), 90_000),
        answerOf(planner.page, 'POST', /^\/production\/work-order-changes\/[^/]+\/apply$/, async () => {
          await press(review.getByRole('button', { name: APPROVALS('workOrderChange.apply.LOWER_TO_ORDER'), exact: true }))
          await flow.stepUp(planner.page, planner.person)
        }),
      ])
      await flow.settle()
      // Decided: no Decide… is left (nothing waits on this order any more).
      await expect(planner.page.getByRole('button', { name: OD('productionTab.wo.decide'), exact: true })).toHaveCount(0, { timeout: 60_000 })
      await flow.shot(planner.page, 'change-decided')
    })

    await flow.step('4 · tracking typed, corrected and cleared on a packed shipment of SEED-SO-0003 or SEED-SO-0002 (a carrier booked by hand): "No live tracking"', async () => {
      const warehouse = await flow.desk('warehouse')
      const { page } = warehouse
      // os-fx7 (W-01): Tracking numbers… is drawn only on a CARRIER shipment PACKED or SHIPPED with a parcel no label tracks — never
      // on a draft. A PACKED one here: a number the customer has not seen yet changes without a reason (after the goods left it asks why).
      const drawn = (row: Json): boolean => row.mayTypeTracking?.allowed === true && row.transportBy === 'CARRIER' && row.status === 'PACKED' && (((row.parcels ?? []) as Json[]).length === 0 || ((row.parcels ?? []) as Json[]).some((parcel) => parcel.source !== 'LABEL'))
      let typed: Json | null = null
      let typedOrder = world.so3.id
      for (const orderId of [world.so3.id, world.so2.id]) {
        const found = (((await flow.read(page, `/sales/orders/${orderId}`)).order.chain.shipments ?? []) as Json[]).find(drawn)
        if (found && !typed) {
          typed = found
          typedOrder = orderId
        }
      }
      if (!typed) {
        notHere('a packed shipment of SEED-SO-0003 or SEED-SO-0002 whose number may be typed here (its carrier booked by hand): none in this world')
        return
      }
      // owb-ss-f4 (owb-ss-lm1d): typed on the shipment's page (one click from the order's line); the order's line shows the number.
      // The line draws no "No live tracking" and no "Track ›" any more: the order's read says both (tracking.live, tracking.url).
      const trackingOf = async (): Promise<Json | null> => ((((await flow.read(page, `/sales/orders/${typedOrder}`)).order.chain.shipments ?? []) as Json[]).find((row) => row.id === typed!.id)?.tracking ?? null) as Json | null
      const howItTravels = page.locator('.fw-sh-cards, .fw-sh-stack').filter({ has: page.getByRole('heading', { name: DEPTH('transport.title'), exact: true }) }).last()
      await typeTracking(warehouse, typedOrder, typed.number, TRACKING[0], null)
      await seen(howItTravels.getByText(TRACKING[0], { exact: true }).first(), 60_000)
      await expect.poll(async () => (await trackingOf())?.number ?? null, { timeout: 60_000 }).toBe(TRACKING[0])
      expect(await trackingOf(), 'typed by hand: no live tracking').toMatchObject({ source: 'TYPED', live: false })
      await warehouse.go(`/sales/orders/${typedOrder}?tab=shipments`)
      await seen(shipmentLine(page, typed.number).getByText(TRACKING[0]), 60_000)
      await flow.shot(page, 'tracking-typed')
      await typeTracking(warehouse, typedOrder, typed.number, TRACKING[1], TRACK_LINK)
      await seen(howItTravels.getByText(TRACKING[1], { exact: true }).first(), 60_000)
      await expect(howItTravels.getByText(TRACKING[0], { exact: true })).toHaveCount(0)
      // The typed link beside the number (the customer's Track ›, the carrier's page): kept with the number.
      await expect.poll(async () => (await trackingOf())?.url ?? null, { timeout: 60_000 }).toBe(TRACK_LINK)
      expect(await trackingOf()).toMatchObject({ number: TRACKING[1], live: false })
      await warehouse.go(`/sales/orders/${typedOrder}?tab=shipments`)
      await seen(shipmentLine(page, typed.number).getByText(TRACKING[1]), 60_000)
      await expect(shipmentLine(page, typed.number).getByText(TRACKING[0])).toHaveCount(0)
      await typeTracking(warehouse, typedOrder, typed.number, null, null)
      await expect(howItTravels.getByText(TRACKING[1], { exact: true })).toHaveCount(0, { timeout: 60_000 })
      await expect.poll(async () => (await trackingOf())?.number ?? null, { timeout: 60_000 }).toBeNull()
      await warehouse.go(`/sales/orders/${typedOrder}?tab=shipments`)
      await seen(shipmentLine(page, typed.number), 60_000)
      await expect(shipmentLine(page, typed.number).getByText(TRACKING[1])).toHaveCount(0, { timeout: 60_000 })
      await flow.settle()
    })

    await flow.step('5 · a shipment made elsewhere: the dialog on SEED-SO-0002 — its released garments, the paper DDT, no Nexus DDT number, the live rules', async () => {
      const warehouse = await flow.desk('warehouse')
      const { page } = warehouse
      await warehouse.go(`/sales/orders/${world.so2.id}?tab=shipments`)
      await press(page.getByRole('button', { name: OD('elsewhere.title'), exact: true }).first())
      const box = dialog(page)
      await seen(box.getByText(OD('elsewhere.noNexusDdt')), 60_000)
      await seen(box.getByText(OD('elsewhere.lines')).first())
      // One garment of the black 52 (released, on no shipment), the paper DDT as printed. owr-b-76 (END RUN 11 preflight): picked by its
      // cell on purpose — the dialog also lists garments not released yet for the warehouse (shipping.unreleased.override, owr-b-68 D45),
      // and a "+" on one of those makes Record ask why (409 override/SHIP_UNRELEASED): the press is a released cell's own row (below).
      // owr-b-79 (END RUN 11): one cell's words ("SEED-JKT-02 · Black · 52") may name several cells (work orders, batches): the press is
      // the dialog's own row — its read (the same one: `unreleased`, the cells it may record, in their order), the first released one.
      const ready = await flow.read(page, `/shipping/ready?salesOrderId=${world.so2.id}&unreleased=1`)
      const listed = ((ready.orders ?? []) as Json[]).filter((row) => row.salesOrderId === world.so2.id).flatMap((row) => (row.cells ?? []) as Json[]).filter((cell) => Number(cell.shippable) + Math.max(0, Number(cell.beforeRelease ?? 0)) > 0)
      const at = listed.findIndex((cell) => Number(cell.shippable) > 0 && cell.serialTracked !== true)
      const steppers = box.getByRole('button', { name: startsWith(lead(OD('elsewhere.plus'))) })
      // op-fx4: the garments come with the dialog's own read — wait for them, or for the words that none is free.
      await seen(steppers.first().or(box.getByText(OD('elsewhere.noneReleased'))), 60_000)
      const more = steppers.nth(Math.max(at, 0))
      if (at >= 0) await expect(steppers, 'the dialog lists the cells of its own read, in its order').toHaveCount(listed.length)
      if (at < 0 || !(await more.isVisible())) {
        notHere('the record: nothing of SEED-SO-0002 is released and on no shipment in this world')
        await page.keyboard.press('Escape')
        return
      }
      await more.click()
      await box.getByRole('textbox', { name: startsWith(OD('elsewhere.ddtNumber')) }).fill(PAPER_DDT)
      // op-fx4: a carrier booked by hand is named (else Record is held for the empty field, whatever the dates say).
      await box.getByRole('textbox', { name: OD('ship.col.carrier'), exact: true }).fill('Made-up Courier')
      await flow.shot(page, 'elsewhere-dialog')
      // owr-b-92: the dialog draws the earliest day the goods may have left under Left on ("Not before the garments were released
      // (<day>)", the field's hint) whenever the preview knows it, and holds Record only while Left on is BEFORE that day (the same
      // words as the field's rule). Since owr-b-89 the seeds' releases happened as written (20 Nov), so they are past: compare the
      // hint's day with Left on — the dialog's default, today, untouched here. Released on or before it: Record is free and records.
      const record = box.getByRole('button', { name: startsWith(lead(OD('elsewhere.record_one'))) }).first()
      const beforeRelease = box.getByText(startsWith(lead(OD('elsewhere.beforeRelease')))).first()
      await expect(record).toBeVisible()
      // op-fx4: the rule comes with the dialog's preview ("Checking what the shipment would say…"): wait for it, or for Record free.
      await seen(beforeRelease.or(box.getByRole('button', { name: startsWith(lead(OD('elsewhere.record_one'))), disabled: false })), 60_000)
      const floor = /(\d{2})\/(\d{2})\/(\d{4})/.exec((await beforeRelease.isVisible().catch(() => false)) ? ((await beforeRelease.textContent()) ?? '') : '')
      const releasedOn = floor ? `${floor[3]}-${floor[2]}-${floor[1]}` : null
      if (releasedOn !== null && releasedOn > day()) {
        await expect(record, 'held while the garments are released after the day it left').toBeDisabled()
        notHere(`the record itself: the garments are released on ${releasedOn}, after the day it left (today) in this world (B-OP-071 O4 records one)`)
        await page.keyboard.press('Escape')
        return
      }
      await expect(record, 'free: the garments were released on or before the day it left').toBeEnabled()
      // Not pressed: the one released garment of SEED-SO-0002 on no shipment is the one step 6 joins to SEED-SO-0003's combined
      // shipment ("Also carries" on both) — recorded here, step 6 has nothing of SEED-SO-0002 to add (owr-b-92's run: it timed out).
      notHere('the record itself: B-OP-071 O4 records one; here Record is proven free and left unpressed — its garment is step 6’s')
      await page.keyboard.press('Escape')
    })

    await flow.step('6 · a combined shipment of two orders (B-OP-047): SEED-SO-0002 added in place, "Also carries" on both; B’s orders never offered', async () => {
      const warehouse = await flow.desk('warehouse')
      const { page } = warehouse
      await warehouse.go(`/sales/orders/${world.so3.id}?tab=shipments`)
      // owb-ss-f4 (owb-ss-lm1c/d): "Create shipment · 12 pieces…" in the tab's answer line (its plain words while nothing is counted).
      await press(page.getByRole('button', { name: CREATE_SHIPMENT }).first())
      const box = dialog(page)
      const others = box.getByRole('group', { name: SHIP('new.together.add', { customer: BRAND_ALPHA.legalName }) })
      await seen(others, 60_000)
      // Customer B's orders are never offered.
      for (const number of world.betaNumbers) await expect(box.getByText(number, { exact: true })).toHaveCount(0)
      await expectNothingOf(page, BRAND_BETA, world.betaNumbers, 'create shipment: the other orders offered')
      const other = others.getByRole('checkbox', { name: new RegExp(escape(world.so2.number)) }).first()
      await seen(other)
      // B-OP-047: it may join (the same address, currency and terms): offered free, never held.
      await expect(other).not.toHaveAttribute('aria-disabled', 'true')
      await other.check()
      const next = box.getByRole('button', { name: SHIP('new.next'), exact: true })
      if (await next.isVisible().catch(() => false)) await press(next)
      const all = box.getByRole('button', { name: SHIP('new.all'), exact: true })
      if (await all.isVisible().catch(() => false)) await all.click()
      const made = await answerOf(page, 'POST', /^\/shipping\/shipments$/, () => press(box.getByRole('button', { name: startsWith(lead(SHIP('new.create_other'))) }).first()), /^201$/)
      const shipment = made.shipment as Json
      await flow.settle()
      for (const [orderId, otherNumber] of [[world.so3.id, world.so2.number], [world.so2.id, world.so3.number]] as const) {
        await warehouse.go(`/sales/orders/${orderId}?tab=shipments`)
        await seen(shipmentLine(page, shipment.number as string), 60_000)
        await seen(shipmentLine(page, shipment.number as string).getByText(OS('line.alsoCarries', { orders: otherNumber })))
      }
      await flow.shot(page, 'shared-on-both')
    })

    await flow.step('7 · the files viewer walk by keys: → and ← over the order’s files, Esc back to the card', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/${world.w3902.id}?tab=files`)
      const cards = page.locator('.fw-rtv-card-open')
      await page.waitForTimeout(2_000)
      const count = await cards.count()
      if (count < 2) {
        notHere(`the walk: SEED-SO-W39-02 shows ${count} file card(s) here (two at least to walk)`)
        return
      }
      await cards.first().click()
      const viewer = dialog(page)
      await seen(viewer.getByText(POPUPS('viewer.counter', { n: 1, count })).first(), 60_000)
      await page.keyboard.press('ArrowRight')
      await seen(viewer.getByText(POPUPS('viewer.counter', { n: 2, count })).first())
      await page.keyboard.press('ArrowLeft')
      await seen(viewer.getByText(POPUPS('viewer.counter', { n: 1, count })).first())
      await flow.shot(page, 'files-viewer')
      await page.keyboard.press('Escape')
      await expect(viewer).toBeHidden({ timeout: 30_000 })
      await expect(cards.first(), 'the focus is back on the card').toBeFocused()
    })

    await flow.step('8 · two customers: B’s portal answers A’s orders with the neutral refusal; A’s pages hold nothing of B; the page at rest asks little', async () => {
      const beta = await signInToPortal(flow, BRAND_BETA, betaId)
      for (const order of [world.order, world.so2, world.so3]) {
        await refusedToBeta(beta, `/orders/${order.id}`, ofAlpha, `beta address of ${order.number}`)
        await refusedToBeta(beta, `/open/SalesOrder/${order.id}`, ofAlpha, `beta open ${order.number}`)
      }
      // A's order page holds nothing of B, tab after tab.
      for (const tab of ['overview', 'lines', 'production', 'shipments', 'money', 'files']) {
        await sales.go(`/sales/orders/${world.order.id}?tab=${tab}`)
        await seen(tabs(sales.page), 60_000)
        await expectNothingOf(sales.page, BRAND_BETA, world.betaNumbers, `A's order · ${tab}`)
      }
      // The order page at rest (fx-12): no loop of router requests.
      await sales.go(`/sales/orders/${world.order.id}?tab=overview`)
      await seen(tabs(sales.page), 60_000)
      await sales.page.waitForTimeout(3_000)
      const quiet = await routerActivity(sales.page, 8_000, async () => {})
      expect(quiet.mostOneAddress, quiet.lines.join('\n')).toBeLessThanOrEqual(2)
      expect(quiet.documents, quiet.lines.join('\n')).toBe(0)
      // A's portal shows its own order (the made-up reference), never B.
      const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      await alpha.go(`/orders/${world.order.id}`)
      await seen(alpha.page.getByText(PO_REF).first(), 60_000)
      await expectNothingOf(alpha.page, BRAND_BETA, world.betaNumbers, 'alpha portal order')
    })

    // ---- F-OO-215 (order overview lane, plan sections 1–8): SEED-SO-0002's Overview, read by Sales (orders.manage, no prices) ----------
    await flow.step('9 · SEED-SO-0002’s Overview, sections 1–6: the headline, the strips and the moves row, a line’s ⋯, People, Next dates (Decide…, Requested), Requests & changes = the Changes badge, Linked records = Customer ›, the Work orders row, no Shipments row', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/${world.so2.id}?tab=overview`)
      await seen(page.locator('.fw-so-overview'), 60_000)

      // 1 · Where it is now: the card's answer (the order's life, L9), the strips (at most 4 shown, each at most 3 real
      // buttons, its words), the order's own moves (More ▾ named for the order, every move there held with words or live).
      // owb-of-f3: the Where card is the prototype's (owb-of-lm2): its ONE answer says the order's life in the nine words (L9) — the
      // life the sheet read gives SEED-SO-0002 (CONFIRMED reads "Confirmed: waits for the print"); the old "status · stage" headline went.
      const where = cardOf(page, OD('overview.where'))
      // An order of which only some pieces left is not "Shipped": the card counts what left and what is still here, by the order's own numbers.
      const so2Row = ((await flow.read(page, `/sales/orders/sheet?q=${encodeURIComponent(world.so2.number)}`)).rows as Json[]).find((row) => row.number === world.so2.number)!
      const so2Life = so2Row.life as string
      let answer = so2Life === 'CONFIRMED' ? LIFE('note.WAITS_FOR_PRINT') : LIFE(`life.${so2Life}`)
      if (so2Row.factStatus === 'PARTLY_SHIPPED') {
        const lines = ((await flow.read(page, `/sales/orders/${world.so2.id}`)).order.lines as Json[]).filter((line) => !line.feeKind && !line.takenOut)
        const sum = (of: 'ordered' | 'shipped' | 'closedShort') => lines.reduce((n, line) => n + Number(line.progress[of]), 0)
        const [left, all] = [sum('shipped'), sum('ordered') - sum('closedShort')]
        expect(left, 'some pieces left').toBeGreaterThan(0)
        expect(left, 'not every piece left').toBeLessThan(all)
        answer = `${FLOW('lm.where.partly', { count: left, total: all })}. ${FLOW('lm.where.stillHere', { count: all - left })}`
      }
      await expect(where.locator('.fw-pt-answer').first()).toHaveText(startsWith(answer), { timeout: 60_000 })
      const strips = where.getByRole('list', { name: OD('where.strips'), exact: true })
      if ((await strips.count()) > 0) {
        const shown = strips.locator('li.fw-so-strip')
        const count = await shown.count()
        expect(count, 'at most four strips in view').toBeLessThanOrEqual(4)
        // F-CO-K2 (settle S4): a strip is the shared row on its baseline, whichever stylesheet loads first (its dead align-items went).
        if (count > 0) expect(await shown.first().evaluate((row) => getComputedStyle(row).alignItems), 'a strip sits on the shared row’s baseline').toBe('baseline')
        for (let index = 0; index < count; index += 1) {
          expect(await shown.nth(index).getByRole('button').count(), `strip ${index + 1}: at most three buttons`).toBeLessThanOrEqual(3)
          expect((await shown.nth(index).locator('.fw-so-strip-said').innerText()).trim(), `strip ${index + 1} says why`).not.toBe('')
        }
      } else notHere('the strips: nothing holds SEED-SO-0002 in this world (no hold, no yes)')
      const moves = where.getByRole('group', { name: OD('where.moves'), exact: true })
      if ((await moves.count()) > 0) {
        const more = moves.getByRole('button', { name: OD('where.moreOf', { number: world.so2.number }), exact: true })
        if ((await more.count()) > 0) {
          await press(more)
          await seen(page.getByRole('menuitem').first())
          await page.keyboard.press('Escape')
        }
      } else notHere('the moves row: SEED-SO-0002 offers this reader no move of its own here (a final order, or read-only)')
      await flow.shot(page, 'overview-where')

      // 2 · Progress by line: a line's ⋯ offers the line's own moves (each the band's dialog, held with words when it may not run).
      const lineMoves = cardOf(page, OD('overview.progress')).getByRole('button', { name: startsWith(lead(OD('progress.moves'))) }).first()
      if ((await lineMoves.count()) > 0) {
        await press(lineMoves)
        const moveWords = (['make', 'close', 'reopen', 'change', 'discuss'] as const).map((move) => escape(OD(`progress.move.${move}`)))
        await seen(page.getByRole('menuitem', { name: new RegExp(`^(${moveWords.join('|')})`) }).first())
        await page.keyboard.press('Escape')
      } else notHere('a line’s ⋯: no line of SEED-SO-0002 offers this reader a move')

      // 3 · People: they stand in the band ("Add people", or "2 people" with their faces); its one press opens who is on the order in the
      // chat panel, with the people who may be added. Nobody of another brand is ever offered.
      const peopleDoor = page.locator('.fw-rcf-hdr, .fw-rcf-dband').getByRole('button', { name: new RegExp(`(^${escape(FLOW('people.add'))}$|\\d+ (${['one', 'other'].map((n) => escape(FLOW(`lm.band.people_${n}`).replace(/\{count\}\s*/, ''))).join('|')}))`) }).first()
      await press(peopleDoor, 60_000)
      const who = page.locator('aside.fw-cp')
      await seen(who.getByText(new RegExp(`^\\d+ (${['one', 'other'].map((n) => escape(PROFILE(`info.peopleOrder_${n}`).replace(/\{count\}\s*/, ''))).join('|')})$`)).first(), 60_000)
      await expectNothingOf(page, BRAND_BETA, world.betaNumbers, 'the people of SEED-SO-0002, and who may be added')
      await page.keyboard.press('Escape')
      await sales.go(`/sales/orders/${world.so2.id}?tab=overview`)
      await seen(page.locator('.fw-so-overview'), 60_000)

      // 4 · Next dates: Decide… on a new date the customer refused (the ONE promise dialog); Wanted for · Promised as the design's facts.
      const dates = page.locator('.fw-so-dates')
      await seen(dates, 60_000)
      const decide = dates.getByRole('button', { name: OD('dates.decide'), exact: true })
      if ((await decide.count()) > 0) await openAndClose(page, decide.first(), 'Next dates’ Decide…')
      else notHere('Decide…: no new date of SEED-SO-0002 was refused by the customer in this world')
      // owr-s2-16 (the design face; prototype rec.js:105 datesRows): Wanted for · Promised as two facts — the wanted day changes on the
      // sheet / Lines and the promise on Production › Dates & plan, so the card has no Change… of its own any more (F1, S2's local run).
      const facts = dates.locator('.fw-flow-kv')
      await seen(facts, 60_000)
      for (const label of [FLOW('lm.draft.wanted'), FLOW('lm.facts.promised')]) await expect(facts.getByText(label, { exact: true }).first()).toBeVisible()

      // 5 · Asks & changes (owb-of-f3: the prototype's card, owb-of-lm2): the head's count chip is the Changes badge (N14: what waits, not
      // the sum of the groups), and its ONE door "All changes" opens the Changes tab (the old "Changes (N) ›" link).
      const requests = page.locator('.fw-so-rq')
      await seen(requests, 60_000)
      const changesLink = requests.getByRole('link', { name: FLOW('lm.asks.all'), exact: true })
      await seen(changesLink, 60_000)
      const countChip = requests.locator('.fw-ro-head .fw-sec-n')
      const changes = (await countChip.count()) > 0 ? Number((await countChip.first().innerText()).trim()) : 0
      // owr-s2-waits (#2800; P rec.js:98): on the design face the card draws Changes › Waiting's ONE groups part — a head is its words
      // and its count chip ("WAITING ON US" + "1"), no "·"; the older face keeps "Waiting on us · 1".
      // N14 (#3260, "one number everywhere"): the card's number is what waits (waitsNumberOf) — "Waiting on us" when above 0, else "Waiting
      // on <customer>"; "Still to do" and "Also open" are no waits and are not in it (the groups no longer add up to it). Card = badge.
      const { number: waitsNow, heads } = await waitsNumberOf(requests)
      expect(changes, `the card's number is what waits: ${heads.join(' | ')}`).toBe(waitsNow)
      expect((await badgeOf(page, 'changes')) ?? 0, 'the Changes badge is the card’s number').toBe(changes)
      // The walk's seed says 1 / 1 / 1 and Changes (3) on main; what this world shows is noted (behaviour is asserted above).
      test.info().annotations.push({ type: 'SEED-SO-0002 requests', description: `${heads.join(' · ') || 'none'} · Changes (${changes})` })

      // 6 · Linked records (owr-buildc-f6 row 19; P rec.js:110-113): the design's rows — Customer ›; the Work orders row while the order has
      // one (a DRAFT work order has no basket: this row is its only place on the page), its number the live work orders; no Shipments row
      // (the Shipments tab says them).
      // owr-buildc-lk1 (the last walk; P rec.js:110-113 `.linkrow`): each row is the ONE Linked row of both order pages — a boxed row
      // (`.fw-flow-link`: icon · the label with the record in bold · ›), the row itself the door; no label | value list on the real page.
      // They stand in the one card "Facts and links", under its "More facts and links".
      const linked = await factsAndLinks(page)
      const linkedRow = (label: string) => linked.locator('.fw-flow-link').filter({ hasText: startsWith(label) })
      await seen(linked.locator('.fw-flow-kv a').filter({ hasText: BRAND_ALPHA.tradeName }).first(), 60_000) // the customer is a fact of the card, and a door
      await expect(linkedRow(OD('overview.linked.shipments'))).toHaveCount(0)
      const so2Chain = ((await flow.read(page, `/sales/orders/${world.so2.id}`)).order as Json).chain as Json
      const so2WorkOrders = (so2Chain.workOrders ?? []) as Json[]
      const woRow = linkedRow(OD('overview.linked.workOrders'))
      if (so2WorkOrders.length === 0) await expect(woRow).toHaveCount(0)
      else {
        await seen(woRow, 60_000)
        // The row's bold words ("5 · 2 in work · …") start with the live count (the cancelled ones said in words).
        expect(leadingNumber(await woRow.first().locator('b').first().innerText()), 'Work orders: the live count').toBe(so2WorkOrders.filter((row) => row.status !== 'CANCELLED').length)
      }
      await expectNothingOf(page, BRAND_BETA, world.betaNumbers, 'SEED-SO-0002 overview')
      await flow.shot(page, 'overview-so2')
      // F-OC T.2: "Changes (N) ›" opens the Changes tab, whose Waiting says the same N (N14: what waits) — the card, the badge and the
      // tab are ONE list.
      await press(changesLink)
      const waiting = page.locator('#waiting')
      await seen(waiting, 60_000)
      await expect(page).toHaveURL(/[?&]tab=changes/)
      // N14: the tab's Waiting says the same number by the same rule (waitsNumberOf); each head its own count, "Also open" none.
      const tab = await waitsNumberOf(waiting)
      expect(tab.number, `the Changes tab's Waiting says the card's number: ${tab.heads.join(' | ')}`).toBe(changes)
    })

    await flow.step('10 · SEED-SO-0002’s Overview, sections 8 and 7: a custom value saved beside Order facts at the order’s version (the sheet at the old version is stale), then the office note saved at the new one', async () => {
      const { page } = sales
      // Set-up: this stage's order custom field, for every customer, office only (th4-sheet makes one through Admin › Fields & lists).
      const owner = await flow.desk('owner')
      const known = ((await flow.read(owner.page, '/fields/editor?recordType=ORDER')).fields ?? []) as Json[]
      if (!known.some((field) => field.code === FIELD.code)) {
        byApi('this stage’s order custom field (th4-sheet makes one through Admin › Fields & lists)')
        await flow.write(owner.page, 'POST', '/auth/office/step-up', { code: await flow.code(owner.person) })
        await flow.write(owner.page, 'POST', '/fields', { recordType: 'ORDER', type: 'TEXT', shownInPortal: false, ...FIELD }, 201)
      }
      await sales.go(`/sales/orders/${world.so2.id}?tab=overview`)

      // 8 · Custom fields: the card right after Order facts in the Overview's flow of cards (owb-of-f3: the prototype's two flowing
      // columns, owb-of-lm2, replaced the pairs) — the order page only, never at the body's end.
      await factsAndLinks(page)
      const fields = page.getByRole('region', { name: CF('cf.title'), exact: true })
      await seen(fields, 60_000)
      const overview = page.locator('.fw-so-overview')
      await expect(overview.filter({ has: fields })).toHaveCount(1)
      const factsHeading = overview.getByRole('heading', { name: FLOW('tb.facts.title'), exact: true })
      await expect(factsHeading).toBeVisible()
      const afterFacts = await fields.evaluate((region, facts) => !!facts && (facts.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, await factsHeading.elementHandle())
      expect(afterFacts, 'Custom fields comes after Order facts').toBe(true)
      await expect(page.getByRole('region', { name: CF('cf.title'), exact: true })).toHaveCount(1)
      const before = (await flow.read(page, `/sales/orders/${world.so2.id}`)).order.version as number
      await press(fields.getByRole('button', { name: CF('cf.edit'), exact: true }))
      await fields.getByRole('textbox', { name: startsWith(FIELD.labelEn) }).fill(FIELD_VALUE)
      // The save sends the order's version as read (B-OO-014) and moves it by one.
      const sent = page.waitForRequest((request) => request.method() === 'PUT' && /\/fields\/values\/ORDER\/[^/?]+$/.test(new URL(request.url()).pathname), { timeout: 60_000 })
      // F-OO-213: the page reads the order again once the save moved its version (no live message says it).
      const reread = page.waitForResponse(async (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/sales/orders/${world.so2.id}` && response.status() === 200 && ((await response.json().catch(() => null)) as Json | null)?.order?.version === before + 1, { timeout: 60_000 })
      const saved = await answerOf(page, 'PUT', /^\/fields\/values\/ORDER\/[^/]+$/, () => press(fields.getByRole('button', { name: startsWith(CF('cf.save')) }).first()))
      expect((await sent).postDataJSON(), 'the save sends the order’s version').toMatchObject({ recordVersion: before })
      expect(saved.recordVersion, 'the order’s version moved with its value').toBe(before + 1)
      await reread // the page holds the order at its new version: the next command (the office note) is sent at it
      await seen(fields.getByText(FIELD_VALUE), 60_000)
      await flow.shot(page, 'custom-value-saved')

      // The Orders sheet's edit at the version it read before the page's save: stale, the page's value stays (the lost update, fixed).
      byApi('the Orders sheet’s apply at the version read before the page’s save (th4-sheet walks the sheet’s screens)')
      const late = await flow.write(page, 'POST', '/views/bulk/apply', { listKey: 'sales.orders', rows: [{ id: world.so2.id, version: before, changes: { [`cf:${FIELD.code}`]: SHEET_VALUE } }] })
      expect((late.results as Json[])[0], 'the sheet at the old version').toMatchObject({ ok: false, refusal: { code: 'stale' } })
      const values = (await flow.read(page, `/fields/values/ORDER/${world.so2.id}`)).values as Json[]
      expect(values.find((value) => value.code === FIELD.code)?.value, 'the page’s value stays').toBe(FIELD_VALUE)

      // 7 · Order facts: the office note, saved through the sheet's own write at the version the page holds NOW — the page read the
      // order again after the custom value moved it (F-OO-213), so this is not refused as changed.
      const facts = await factsAndLinks(page)
      const noteRow = facts.locator('li.fw-so-fact-note')
      await seen(noteRow, 60_000)
      await press(noteRow.getByRole('button', { name: OD('doors.change'), exact: true }))
      const box = dialog(page)
      await seen(box.getByText(OD('facts.note.title', { number: world.so2.number })), 60_000)
      await box.getByRole('textbox', { name: startsWith(OD('facts.note.label')) }).fill(OFFICE_NOTE)
      const applied = await answerOf(page, 'POST', /^\/views\/bulk\/apply$/, () => press(box.getByRole('button', { name: OD('facts.note.go'), exact: true })))
      expect((applied.results as Json[])[0], 'the note at the page’s version').toMatchObject({ ok: true })
      await seen(page.getByText(OD('facts.note.saved')).first(), 60_000)
      await seen(noteRow.getByText(OFFICE_NOTE), 60_000)
      expect((await flow.read(page, `/sales/orders/${world.so2.id}`)).order.version, 'the note moved the version once more').toBe(before + 2)
      await flow.shot(page, 'office-note-saved')
      await flow.settle()
    })
    // ---- end F-OO-215

    // ---- F-MS-106 (set the stage by hand: the browser end test; review R1, R3, R4, R8, R13, R17; Owner D1–D9) -----------------------
    await flow.step('11 · the stage set by hand on SEED-SO-W39-02 (the Owner’s case, stage control B): the Planner clicks Sewing on the strip and sets it — headline, the hand row, the list’s mark, the History; P1 reads a plain Sewing, may still mark it Urgent; Ready to ship clicked — warned — and set; Change… of the reason alone; Change… down to Cutting (a correction) reads "Count to follow"; the Production tab’s stage bar opens the same dialog; Clear… → Preparing; held for Sales (the strip its one link) and on a Confirmed order', async () => {
      const planner = await flow.desk('planner')
      const { page } = planner
      const order = world.w3902
      const where = page.locator('.fw-so-where')
      // owb-of-f3: the Where card is the prototype's (owb-of-lm2): its answer says the life ("In production …", L9) and the stage strip
      // under it marks the stage as its current step — the old one-line headline "In production · Sewing" went.
      const nowStep = where.locator('.fw-so-where-stages li.nds-milestone[aria-current="step"] .nds-milestone-label')
      const expectStage = async (code: 'PREPARING' | 'CUTTING' | 'SEWING' | 'QUALITY' | 'READY'): Promise<void> => {
        await expect(where.locator('.fw-pt-answer').first()).toHaveText(startsWith(LIFE('life.IN_PRODUCTION')), { timeout: 60_000 })
        await expect(nowStep.first()).toHaveText(stageWord(code), { timeout: 60_000 })
      }
      const handRow = where.locator('.fw-so-hand')
      const stageWord = (code: 'PREPARING' | 'CUTTING' | 'SEWING' | 'QUALITY' | 'READY') => PROD(`parts.stage.${code}`)
      // F-SC-W5: a step of the stages, as a button (its name: "Set the stage of SEED-SO-W39-02 to Sewing…").
      const step = (scope: Locator, code: 'PREPARING' | 'CUTTING' | 'SEWING' | 'QUALITY' | 'READY') => scope.getByRole('button', { name: OD('where.manual.stepAria', { number: order.number, stage: stageWord(code) }), exact: true })
      const picked = (box: Locator, code: 'PREPARING' | 'CUTTING' | 'SEWING' | 'QUALITY' | 'READY') => expect(box.getByRole('radio', { name: startsWith(stageWord(code)) })).toBeChecked({ timeout: 30_000 })
      const hand = /^\/production\/brand-orders\/[^/]+\/stage$/
      const fresh = (await flow.read(page, `/sales/orders/${order.id}`)).order as Json
      expect(fresh.status, 'SEED-SO-W39-02 is in production').toBe('IN_PRODUCTION')
      // Set-up: P1 shares its production progress (+ Progress) for this step, so its buyer reads a stage's count words — the limits
      // card's own write (customer page; th-stages walk the card); put back as it was at the step's end.
      byApi('P1’s production share level for this step (the customer page’s limits card)')
      const owner = await flow.desk('owner')
      const shareLevel = async (level: string): Promise<void> => {
        const limits = (await flow.read(owner.page, `/partners/${alphaId}/production`)).production as Json
        await flow.write(owner.page, 'POST', '/auth/office/step-up', { code: await flow.code(owner.person) })
        await flow.write(owner.page, 'PUT', `/partners/${alphaId}/production`, { productionLevel: level, version: limits.version })
      }
      const sharedBefore = ((await flow.read(owner.page, `/partners/${alphaId}/production`)).production as Json).level as string
      if (sharedBefore === 'STATUS') await shareLevel('PROGRESS')

      // F-SC-W5: a click on Sewing in the strip under the headline opens the ONE dialog with Sewing picked (the door "Set the stage by
      // hand…" stays beside the quiet line: the keyboard path). System or scanners down, the office's note; the lines say the customer
      // reads a plain stage and is told after the 10-minute window (R3b), and the cut-offs stay the floor's.
      await planner.go(`/sales/orders/${order.id}?tab=overview`)
      await expectStage('PREPARING')
      const door = where.getByRole('button', { name: OD('where.manual.open'), exact: true })
      await seen(door, 60_000)
      await expect(door, 'a Planner may set it').not.toHaveAttribute('aria-disabled', 'true', { timeout: 60_000 })
      // The strip's steps are buttons for a Planner (no link): every stage but Preparing, the one the customer reads.
      await expect(where.locator('.fw-prp-strip-go'), 'no link for who may set the stage').toHaveCount(0, { timeout: 60_000 })
      await expect(where.locator('.fw-prp-strip-pick')).toHaveCount(4)
      await press(step(where, 'SEWING'))
      const box = dialog(page)
      await seen(box.getByText(OD('where.manual.title', { number: order.number })), 60_000)
      await picked(box, 'SEWING')
      await box.getByRole('combobox', { name: OD('where.manual.reason'), exact: true }).selectOption('OUTAGE')
      await box.getByRole('textbox', { name: startsWith(PROD('raise.note')) }).fill(HAND_NOTE)
      for (const line of [OD('where.manual.customer'), OD('where.manual.told', { minutes: 10 }), OD('where.manual.cuts')]) await seen(box.getByText(line, { exact: true }))
      await flow.shot(page, 'hand-stage-dialog')
      const set = await answerOf(page, 'PUT', hand, () => press(box.getByRole('button', { name: OD('where.manual.go'), exact: true })))
      expect(set, 'made at Preparing and set to Sewing by hand (R1)').toMatchObject({ floor: 'PREPARING', stage: 'SEWING', byHand: { stage: 'SEWING', reasonCode: 'OUTAGE', note: HAND_NOTE } })
      const who = set.byHand.setBy.name as string
      await expect(box).toBeHidden({ timeout: 30_000 })

      // The headline and the hand row: who and why, the office's note, no work order records it (it stands until cleared).
      await expectStage('SEWING')
      await seen(handRow, 60_000)
      // F-CO-K2 (settle S4): the hand row is the shared row on its baseline too (its dead align-items went: no stylesheet order decides).
      expect(await handRow.evaluate((row) => getComputedStyle(row).alignItems), 'the hand row sits on the shared row’s baseline').toBe('baseline')
      for (const text of [OD('where.manual.tag'), OD('where.manual.by', { who }), OD('where.manual.reasons.OUTAGE'), OD('where.manual.noWork'), HAND_NOTE]) await expect(handRow, text).toContainText(text)
      await flow.shot(page, 'hand-stage-set')

      // The History says it (the order's own row of the act, R6), after a fresh read of the page — on the order's Changes tab, whose ONE
      // log names it ("Stage set by hand", owr-s2-bgf3's key in the order log map). The ONE chat panel draws no record steps (owr-s1-14,
      // chat.js:68: messages only — the design), so the line is read where the record keeps it (S1, 2026-12-02).
      await planner.go(`/sales/orders/${order.id}?tab=changes`)
      await seen(page.locator('.fw-clog').getByText(CHL('action.STAGE_BY_HAND'), { exact: true }).first(), 60_000)

      // ms-fx1: the Orders sheet's hand mark, read where its "Where it is" column is drawn at first — the customer page's Work tab (the
      // same sheet and cell, WhereItIsCell; Sales › Orders' own default view has no such column, it is offered in Customise). Searched
      // for this one order, as Sales (an office fact: the mark only, never who or why): its row's Where it is cell says the same
      // Sewing with its small hand mark (its words for a screen reader, the tip).
      await sales.go(`/sales/customers/${alphaId}?tab=work&q=${encodeURIComponent(order.number)}`)
      const whereCell = sales.page.locator(`.ag-row[row-id="${order.id}"] .ag-cell[col-id="whereItIs"]`).first()
      await seen(whereCell, 60_000)
      await expect(whereCell).toContainText(stageWord('SEWING'), { timeout: 60_000 })
      await expect(whereCell).toContainText(OD('list.byHand.mark'), { timeout: 60_000 })
      await flow.shot(sales.page, 'hand-stage-list')

      // P1's buyer: a plain Sewing on its order — no count is claimed (the floor counts sewing only on a work order: never "0 of 8
      // sewn"), never "by hand", the reason, the note or who; its own "Mark urgent" is still offered (nothing cut: R8).
      const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      const portalText = async () => (await alpha.page.locator('main').innerText().catch(() => '')) || (await alpha.page.locator('body').innerText())
      const saysNothingOfTheHand = async (place: string) => {
        const text = await portalText()
        for (const word of ['by hand', HAND_NOTE, who, OD('where.manual.reasons.OUTAGE')]) expect(text, `${place}: ${word}`).not.toContain(word)
        // R13: a stage's count of 0 reads "Count to follow", never "0 of 8 cut" (the count words of factory-domain portal-read).
        expect(text, `${place}: no "0 of N" count`).not.toMatch(/\b0 of \d+ (cut|sewn|checked|packed)\b/)
      }
      await alpha.go(`/orders/${order.id}`)
      await seen(alpha.page.getByText(STAGE_WORDS.SEWING.en, { exact: true }).first(), 60_000)
      await saysNothingOfTheHand('P1’s order at Sewing')
      await flow.shot(alpha.page, 'hand-stage-portal-sewing')
      // The old production page is the look "Where it is" of the customer's Orders; every act on an order is one menu, in each look.
      await alpha.go('/production')
      await seen(alpha.page.locator('.fw-pband').getByRole('heading', { name: PO('list.bandTitle'), exact: true }), 60_000)
      await saysNothingOfTheHand('P1’s orders, where they are')
      const own = ((await flow.read(alpha.page, '/portal/production/board')).items as Json[]).find((item) => item.customerRef === fresh.customerRef)
      expect(own, 'the order is on the customer’s board').toBeTruthy()
      expect(own!.stage.code, 'the board knows the stage the office set').toBe('SEWING')
      await openOrdersLook(alpha.page, 'list')
      const menu = alpha.page.getByRole('button', { name: ACTS('menu', { name: own!.yourNumber.words.en as string }), exact: true }).first()
      await seen(menu, 60_000)
      await press(menu)
      const sooner = alpha.page.getByRole('menuitem', { name: startsWith(ACTS('acts.SOONER')) }).first()
      await seen(sooner)
      await expect(sooner, 'never held for a cut that did not happen').not.toHaveAttribute('aria-disabled', 'true')
      await expect(sooner).not.toContainText(ACTS('why.notStarted'))
      await alpha.page.keyboard.press('Escape')
      await saysNothingOfTheHand('P1’s production list')

      // F-SC-W5: Ready to ship by hand — clicked on the strip while Sewing stands (a Change… with Ready picked): the dialog warns that
      // quality has not released every piece (a warning, never a hold); the reason and note set stay; set — the headline reads it.
      await planner.go(`/sales/orders/${order.id}?tab=overview`)
      await expectStage('SEWING')
      await press(step(where, 'READY'))
      const ready = dialog(page)
      await seen(ready.getByText(OD('where.manual.changeTitle', { number: order.number })), 60_000)
      await picked(ready, 'READY')
      await seen(ready.getByText(READY_UNRELEASED_WORDS.en, { exact: true }))
      await flow.shot(page, 'hand-stage-ready-warned')
      const readied = await answerOf(page, 'PUT', hand, () => press(ready.getByRole('button', { name: OD('where.manual.changeGo'), exact: true })))
      expect(readied, 'Ready to ship by hand: only the stage moves').toMatchObject({ floor: 'PREPARING', stage: 'READY', byHand: { stage: 'READY', reasonCode: 'OUTAGE' } })
      await expectStage('READY')
      expect((await flow.read(page, `/sales/orders/${order.id}`)).order.status, 'the order status never changes').toBe('IN_PRODUCTION')
      await alpha.go(`/orders/${order.id}`)
      await seen(alpha.page.getByText(new RegExp(`^${escape(STAGE_WORDS.READY.en)}`)).first(), 60_000)
      await saysNothingOfTheHand('P1’s order at Ready to ship')

      // F-SC-W6: Change… (the hand row's own door, the keyboard path) opens on Ready to ship as it stands — held while nothing differs
      // (the domain's words); another reason alone is taken at the same stage, and the customer is told nothing (it still reads Ready).
      await planner.go(`/sales/orders/${order.id}?tab=overview`)
      const changeDoor = where.getByRole('button', { name: OD('where.manual.changeAria', { number: order.number }), exact: true })
      await press(changeDoor)
      const reword = dialog(page)
      await seen(reword.getByText(OD('where.manual.changeTitle', { number: order.number })), 60_000)
      await picked(reword, 'READY')
      const changeGo = reword.getByRole('button', { name: OD('where.manual.changeGo'), exact: true })
      await expect(changeGo, 'nothing differs yet').toHaveAttribute('aria-description', STAGE_SET_REFUSAL_WORDS.NOTHING_TO_CHANGE.en, { timeout: 30_000 })
      await reword.getByRole('combobox', { name: OD('where.manual.reason'), exact: true }).selectOption('FEW_PEOPLE')
      await seen(reword.getByText(OD('where.manual.same', { customer: STAGE_WORDS.READY.en }), { exact: true }))
      const reworded = await answerOf(page, 'PUT', hand, () => press(changeGo))
      expect(reworded, 'the reason alone changed: the same stage').toMatchObject({ floor: 'PREPARING', stage: 'READY', byHand: { stage: 'READY', reasonCode: 'FEW_PEOPLE' } })
      await expect(reword).toBeHidden({ timeout: 30_000 })
      await expect(handRow).toContainText(OD('where.manual.reasons.FEW_PEOPLE'), { timeout: 60_000 })
      await alpha.go(`/orders/${order.id}`)
      await seen(alpha.page.getByText(new RegExp(`^${escape(STAGE_WORDS.READY.en)}`)).first(), 60_000)
      for (const word of [OD('where.manual.reasons.FEW_PEOPLE')]) expect(await alpha.page.locator('body').innerText(), word).not.toContain(word)

      // Change… down to Cutting (the same door; Cutting picked over the pre-picked Ready) — a move back, told as a correction only if
      // the stage it leaves was told; the buyer reads "Cutting · Count to follow" (R13: nothing cut yet).
      await planner.go(`/sales/orders/${order.id}?tab=overview`)
      await press(changeDoor)
      const change = dialog(page)
      await seen(change.getByText(OD('where.manual.changeTitle', { number: order.number })), 60_000)
      await change.getByRole('radio', { name: startsWith(stageWord('CUTTING')) }).check()
      await seen(change.getByText(OD('where.manual.back', { customer: STAGE_WORDS.CUTTING.en, minutes: 10 }), { exact: true }))
      const changed = await answerOf(page, 'PUT', hand, () => press(change.getByRole('button', { name: OD('where.manual.changeGo'), exact: true })))
      expect(changed).toMatchObject({ floor: 'PREPARING', stage: 'CUTTING', byHand: { stage: 'CUTTING', reasonCode: 'FEW_PEOPLE' } })
      await expectStage('CUTTING')
      await alpha.go(`/orders/${order.id}`)
      await seen(alpha.page.getByText(`${STAGE_WORDS.CUTTING.en} · ${COUNT_TO_FOLLOW_WORDS.en}`, { exact: true }).first(), 60_000)
      await saysNothingOfTheHand('P1’s order at Cutting')
      await flow.shot(alpha.page, 'hand-stage-portal-cutting')

      // F-SC-W5 → the design face (prototype rec.js:444 "Production now": the stage line, the department strip, Passed — no stage bar
      // to press): the stage is set by hand from Overview's "Where it is now" strip only (above); the Production tab offers no second
      // door (F1, S2's local run of th9: it pressed the old bar's step).
      await planner.go(`/sales/orders/${order.id}?tab=production`)
      const now = page.locator('#now')
      await seen(now, 60_000)
      await expect(step(now, 'SEWING'), 'Production now draws no stage door (the design)').toHaveCount(0)

      // Clear… → back to the floor's stage, Preparing — a move down, told by the one rule: what the customer was told of Cutting is the
      // API's notice (the keeper's markers, ms-fx1), so the dialog's line is read from it — told: the correction after the window; its
      // notice still waiting: not told yet, never now; never told: not told now (then what it reads, with no notice).
      await planner.go(`/sales/orders/${order.id}?tab=overview`)
      // pt-sc-fx1: the hand row's Clear… door (the floor's own step on the strip has a name of its own and opens the same confirm).
      await expect(step(where, 'PREPARING'), 'the floor\'s step is not a Set').toHaveCount(0)
      await seen(where.getByRole('button', { name: OD('where.manual.stepFloorAria', { number: order.number, stage: stageWord('PREPARING') }), exact: true }))
      await press(handRow.getByRole('button', { name: OD('where.manual.clearAria', { number: order.number }), exact: true }))
      const clear = dialog(page)
      await seen(clear.getByText(OD('where.manual.clearTitle'), { exact: true }), 60_000)
      const notice = ((await flow.read(page, `/sales/orders/${order.id}/production?parts=headline`)).headline as Json | null)?.stage?.byHand?.notice as { told: boolean; waitsUntil: string | null } | null | undefined
      const goes = notice?.waitsUntil ? Date.parse(notice.waitsUntil) : Number.NaN
      if (notice && (notice.told || (Number.isFinite(goes) && Date.now() >= goes))) await seen(clear.getByText(OD('where.manual.clearCorrection', { customer: STAGE_WORDS.CUTTING.en, minutes: 10 }), { exact: true }))
      else if (notice && Number.isFinite(goes)) await seen(clear.getByText(OD('where.manual.clearUntold', { customer: STAGE_WORDS.CUTTING.en, minutes: 10 }), { exact: true }))
      else if (notice) await seen(clear.getByText(OD('where.manual.clearNever', { customer: STAGE_WORDS.CUTTING.en }), { exact: true }))
      else notHere('the headline sends no notice of the stage set by hand: Clear… says nothing of it (never a guess)')
      if (notice && !notice.told && !(Number.isFinite(goes) && Date.now() >= goes)) await seen(clear.getByText(OD('where.manual.clearFloor', { customer: STAGE_WORDS.PREPARING.en }), { exact: true }))
      const cleared = await answerOf(page, 'DELETE', hand, () => press(clear.getByRole('button', { name: OD('where.manual.clearGo', { stage: stageWord('PREPARING') }), exact: true })))
      expect(cleared).toMatchObject({ floor: 'PREPARING', stage: 'PREPARING', byHand: null })
      await expectStage('PREPARING')
      await expect(handRow).toHaveCount(0, { timeout: 60_000 })
      await seen(where.getByRole('button', { name: OD('where.manual.open'), exact: true }), 60_000)
      await flow.shot(page, 'hand-stage-cleared')

      // owb-of-f3: the Where card is the prototype's (owb-of-lm2): the stage set by hand is drawn only for who may set it, or while one
      // stands. Sales (Production sets it — manual-stage D6) gets no door and no step to press; nor does a Confirmed order (production
      // has not started) for the Planner. The old held door with its words went with the old card.
      await sales.go(`/sales/orders/${order.id}?tab=overview`)
      await seen(sales.page.locator('.fw-so-where .fw-pt-answer'), 60_000)
      await expect(sales.page.locator('.fw-so-where').getByRole('button', { name: OD('where.manual.open'), exact: true })).toHaveCount(0)
      await expect(sales.page.locator('.fw-so-where .fw-prp-strip-pick')).toHaveCount(0)
      const confirmed = (((await flow.read(page, `/sales/orders?partyId=${alphaId}&status=CONFIRMED&limit=5`)).orders ?? []) as Json[])[0]
      if (confirmed) {
        await planner.go(`/sales/orders/${confirmed.id as string}?tab=overview`)
        await seen(where.locator('.fw-pt-answer'), 60_000)
        await expect(where.getByRole('button', { name: OD('where.manual.open'), exact: true })).toHaveCount(0)
        await expect(where.locator('.fw-prp-strip-pick')).toHaveCount(0)
        await flow.shot(page, 'hand-stage-held-confirmed')
      } else notHere('a Confirmed order of P1 in this world: none, so its held door is the unit tests’ (where.vitest)')
      if (sharedBefore === 'STATUS') await shareLevel('STATUS')
      await flow.settle()
    })
    // ---- end F-MS-106

    // ---- F-PT T.2 (order PRODUCTION tab, 15-steps T.2; C1, L7, L9): the Production tab at the end -----------------------------------
    const inWork = await flow.step('12 · set-up: a supervisor, a hold of the planner, an ask the supervisor answered, the promise moved twice', () => productionWorld(flow, world.order.id))

    await flow.step('12 · the Production tab: Ask for an update asks in ONE press — "Update asked · time"; the supervisor’s reply answered the world’s ask — "Latest update"', async () => {
      // Sales: owr-a-f8a (row 27; prototype rec.js:423 prodAsk, :445): Production now's Ask for an update asks in ONE press — the office
      // note on the order, its supervisor asked, an answer needed (POST /production/notes, the note dialog's own route) — and the head then
      // says "Update asked · time" with no second Ask (one ask open at a time). The world's own ask was answered before (C1), so the door is
      // open. The free-text note dialog stays in the band's ⋯ and on Overview's People card.
      await sales.go(`/sales/orders/${world.order.id}?tab=production`)
      const now = sales.page.locator('#now')
      const ask = now.getByRole('button', { name: FLOW('owr.now.ask'), exact: true })
      await seen(ask, 60_000)
      const asked = await answerOf(sales.page, 'POST', /^\/production\/notes$/, () => press(ask))
      const written = (asked.written ?? []) as Json[]
      expect(written, 'the ask is written on the order').toHaveLength(1)
      expect(written[0]?.issueId, 'an answer is needed: the ask raised its issue').toBeTruthy()
      // the flag draws its message icon before the words: matched anywhere in its text
      await seen(now.getByText(new RegExp(escape(lead(FLOW('owr.now.asked'))))).first(), 60_000)
      await expect(now.getByRole('button', { name: FLOW('owr.now.ask'), exact: true })).toHaveCount(0)
      // C1 (B-PT-015): the supervisor's reply in the thread answered the ask — the tab's latest update names it and quotes it.
      expect((await askState(flow, world.order.id, inWork.ask.issueId)).status).toBe('ANSWERED')
      // owr-s2-bgf3 (the design face; prototype rec.js:444): "Latest update from the floor · name · time · words" under Production now
      // (F1, S2's local run of th9: the design face drew no such line — added to FlowNow, the asks read the page holds).
      await seen(now.getByText(startsWith(lead(FLOW('owr.now.latest')))).first(), 60_000)
      await seen(now.getByText(WORLD_WORDS.reply).first())
      await flow.shot(sales.page, 'production-now-answered')
    })

    await flow.step('12b · the Production tab, "Plan and material": the promise history (the newest move open, the earlier ones folded) and the ONE promise door', async () => {
      await sales.go(`/sales/orders/${world.order.id}?tab=production`)

      // Dates & plan: the promise history (the newest move open, the earlier one folded); We promised's Change… is the ONE promise
      // dialog with its honest hint (the portal tells the customer; the floor is not told) — closed unsaved (the world moved it).
      // Dates, material, papers and routes are the tab's fourth part, folded until it is asked for: "Plan and material".
      await openPlan(sales.page)
      const dates = sales.page.locator('#dates')
      const history = sales.page.locator('#promise-moves')
      await seen(history.getByText(OD('productionTab.history.title'), { exact: true }), 60_000)
      await seen(history.getByText(WORLD_WORDS.lineMove).first())
      // The earlier moves folded under ONE "Show n earlier move(s)" (the newest open, MOVES_OPEN = 1): n is what this world moved by now
      // (S2's local run of th9: 3 earlier — the steps before move the promise too), so the words are matched with any n.
      const earlierWords = new RegExp(`^(${escape(OD('productionTab.history.earlier', { count: 1 })).replace('1', '\\d+')}|${escape(OD('productionTab.history.earlier', { count: 7 })).replace('7', '\\d+')})$`)
      await seen(history.getByText(earlierWords))
      // owr-s2-4 step 4 (M-46, the design face): the ONE promise dialog's door is the section head's "Change the promise…" (the design's
      // way in), not a tile's Change… (F1, S2's local run of th9).
      await press(dates.getByRole('button', { name: FLOW('owr.promise.door'), exact: true }).first())
      const promise = dialog(sales.page)
      // the design's window says the same honest hint in its words: the customer sees the new date at once, the history keeps the old
      await seen(promise.getByText(FLOW('owr.promise.sees'), { exact: true }))
      await press(promise.getByRole('button', { name: OD('common.cancel'), exact: true }))
      await flow.shot(sales.page, 'production-dates-history')
    })

    await flow.step('12c · the Production tab: the planner lifts a hold in the ONE lift dialog; Read-only reads the whole tab and finds no act', async () => {

      // The planner (the hold right): the hold is Problems & holds' strip — Overview's own — with its office note; its Lift the hold…
      // opens the ONE lift dialog; the reason typed, released; the strip goes.
      const planner = await flow.desk('planner')
      await planner.go(`/sales/orders/${world.order.id}?tab=production`)
      const holds = planner.page.locator('#holds')
      const strip = holds.locator('li', { hasText: inWork.hold.workOrderNumber }).filter({ has: planner.page.getByRole('button', { name: OD('wo.act.lift'), exact: true }) }).first()
      await seen(strip, 60_000)
      await seen(holds.getByText(WORLD_WORDS.holdNote).first())
      await press(strip.getByRole('button', { name: OD('wo.act.lift'), exact: true }))
      const lift = dialog(planner.page)
      await seen(lift.getByText(PWO('liftHold.title')).first(), 60_000)
      await lift.getByRole('textbox', { name: PWO('liftHold.reason') }).fill(LIFT_REASON)
      // fx8: a production hold is lifted through the work order's own lift route (workorders.hold, no step-up) — one work order's
      // POST /production/work-orders/:id/holds/:holdId/lift, or the ONE lift of several (POST /production/work-orders/holds/lift).
      await answerOf(planner.page, 'POST', /^\/production\/work-orders\/(?:[^/]+\/holds\/[^/]+|holds)\/lift$/, () => press(lift.getByRole('button', { name: PWO('liftHold.go'), exact: true })))
      await flow.settle()
      await expect(holds.getByRole('button', { name: OD('wo.act.lift'), exact: true })).toHaveCount(0, { timeout: 60_000 })
      await flow.shot(planner.page, 'production-hold-lifted')

      // L7: Read-only reads the whole tab and finds no act — no Ask, no Lift, no Change…, no Make work orders, no Record.
      const reader = await flow.desk('reader')
      await reader.go(`/sales/orders/${world.order.id}?tab=production`)
      await seen(reader.page.locator('#now'), 60_000)
      await seen(reader.page.locator('#holds'))
      await openPlan(reader.page)
      for (const name of [OD('productionTab.ask.button'), FLOW('owr.now.ask') /* the design face's ask */, FLOW('owr.promise.door') /* its promise door */, OD('wo.act.lift'), OD('doors.change'), OD('step.makeWorkOrders'), OD('productionTab.receipt.open')]) await expect(reader.page.locator('.fw-pt').getByRole('button', { name, exact: true }), name).toHaveCount(0)
      await flow.shot(reader.page, 'production-read-only')
    })
    // ---- end F-PT T.2

    // ---- F-OC T.2 (order CHANGES tab, 15-steps T.2; L5, R1, B-OC-001, B-OC-002, B-OC-011): the Changes tab at the end -------------
    const revised = await flow.step('13 · the Changes tab: a Lines save with the tick asks Brand Alpha by e-mail (the FAKE mailbox) → Waiting on Brand Alpha draws the revised order', async () => {
      const { page } = sales
      // Who the ask goes to: the confirmation's own rule — the quote's contact, else the first active orders contact with an e-mail
      // (this order was typed: no quote).
      const contacts = ((await flow.read(page, `/parties/${alphaId}`)).party.contacts ?? []) as Json[]
      const to = contacts.find((contact) => contact.status === 'ACTIVE' && !!contact.email && ((contact.roles ?? []) as string[]).includes('ORDERS'))?.email as string | undefined
      expect(to, `${BRAND_ALPHA.tradeName} has an orders contact with an e-mail`).toBeTruthy()
      const mailsBefore = await flow.mailsTo(to!)

      // Sales lowers 52 by one on Lines (the released work order waits for production again) and saves with the tick on.
      await sales.go(`/sales/orders/${world.order.id}?tab=lines`)
      // Session 2 (N2–N10): THE lines grid, ONE row per size (as step 3): the pieces of the 52 typed in its row.
      const grid = linesGrid(page)
      await seen(grid, 60_000)
      const lineId = (((await flow.read(page, `/sales/orders/${world.order.id}`)).order.lines as Json[])[0]!.id) as string
      const size52 = gridCell(grid, sizeRowId(lineId, '52'), 'pieces')
      await expect(size52).toHaveText(/^\d+$/, { timeout: 60_000 })
      const before52 = Number(await size52.innerText())
      expect(before52, 'the 52s step 3 left').toBeGreaterThan(0)
      await typeInCell(grid, sizeRowId(lineId, '52'), 'pieces', String(before52 - 1))
      const bar = changesBar(page, 1)
      await press(bar.getByRole('button', { name: LG('changes.reviewSave'), exact: true }))
      const reviewWindow = dialog(page)
      await seen(reviewWindow, 60_000)
      // owr-s2-42 (the S2 lead's review; the design's window, prototype rec.js:392-405): "Why (if you want)" — the ONE box — and the ONE tick.
      const why = reviewWindow.getByRole('textbox', { name: OD('review.whyIf'), exact: true })
      if ((await why.count()) > 0) await why.first().fill(CHANGE_REASON)
      // The tick stays on (the amount changes, as Sales reads it): the customer is asked to accept the new order.
      await expect(reviewWindow.getByRole('checkbox', { name: startsWith(OD('review.askAll')) })).toBeChecked()
      await expect(reviewWindow).not.toContainText('€')
      const askAnswer = page.waitForResponse((entry) => entry.request().method() === 'POST' && new URL(entry.url()).pathname.replace(/^\/api/, '') === '/approvals-out', { timeout: 60_000 })
      const applied = await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/amendments$/, () => press(reviewWindow.getByRole('button', { name: OD('review.save'), exact: true })))
      expect(applied.amendment, 'the save asks the customer').toMatchObject({ reacceptance: 'NEEDED' })
      expect(((applied.workOrders.waiting ?? []) as Json[]).map((entry) => entry.workOrderId), 'the released work order waits for production').toContain(workOrder.id)
      // R1 (L5): ONE ask on the REVISION the save made, by e-mail — never on the order.
      const askResponse = await askAnswer
      const asked = (await askResponse.json().catch(() => ({}))) as Json
      expect(askResponse.status(), `POST /approvals-out: ${JSON.stringify(asked).slice(0, 400)}`).toBe(201)
      expect(asked).toMatchObject({ delivery: 'SENT', request: { kind: 'REVISED_ORDER', status: 'OPEN', record: { type: 'SalesOrderAmendment', id: applied.amendment.id } } })
      // The FAKE mailbox holds the request mail with its one-use link, to that contact.
      const mailed = await flow.linkSentTo(to!, mailsBefore)
      expect(mailed.templateKey).toBe(APPROVAL_MAIL_TEMPLATES.request)
      // The notice says where the ask went, once it went (F-OC-304): by e-mail.
      const numbers = (entries: Json[]) => entries.map((entry) => (entry.number as string | null) ?? 'WO-…').join(', ')
      const changed = numbers((applied.workOrders.applied ?? []) as Json[])
      const waits = numbers((applied.workOrders.waiting ?? []) as Json[])
      const which = changed && waits ? 'both' : changed ? 'changed' : waits ? 'waits' : 'plain'
      await seen(page.getByText(OD(`changesTab.saved.${which}Email`, { changed, waits, customer: BRAND_ALPHA.legalName }), { exact: true }).first(), 60_000)
      await flow.settle()

      // Waiting on Brand Alpha: the revised order asked (B-OC-002), in the customer's group, never an amount; What changed: the
      // revision waits for their yes.
      await sales.go(`/sales/orders/${world.order.id}?tab=changes`)
      const theirs = page.locator('#waiting [aria-labelledby="fw-oc-g-customer"]')
      const askedRow = theirs.locator(`#about-ApprovalRequest-${asked.request.id}`)
      await seen(askedRow, 60_000)
      // owr-s2-fx17 (END RUN 17): the office's words since F3b (P rec.js waitingOf row 10; customer-waits ACCEPT): the changed order waits.
      await expect(askedRow).toContainText(/The changed order waits for the customer to accept it/i)
      await expect(askedRow).not.toContainText('€')
      // owb-of-f3: What changed is the base's ONE order log on the prototype's Changes tab (owb-of6 step 2: no revision rows of its own);
      // the revision that waits for the customer's yes is said in Customer's agreement — the tag and "Revision N waits for their yes".
      const agreement = page.locator('#confirmation')
      // owr-s2-36 (the design face; AgreementSection DesignAgreement): the tag "Waits for the customer to accept" and the design's ONE
      // sentence (F1, S2's local run of th9: the older face's "Waiting for their yes" / "Revision N waits…").
      await seen(agreement.getByText(FLOW('owr.agree.tag.waiting'), { exact: true }).first(), 60_000)
      await expect(agreement).toContainText(FLOW('owr.agree.waiting'))
      await expectNothingOf(page, BRAND_BETA, world.betaNumbers, "A's Changes tab")
      await flow.shot(page, 'changes-waiting-on-customer')

      return { requestId: asked.request.id as string, revision: applied.amendment.revision as number }
    })

    await flow.step('13b · Brand Alpha’s buyer opens "Accept the new order": the window says what changed and both sums; one Yes, signed with the name they are signed in with', async () => {
      await buyerMayApprove(flow, await flow.desk('owner'), alphaId)
      const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      // Two looks wait beside the changed order. The window that answers several at once holds the looks alone, from the order's page and from the
      // list: its one yes never answers the changed order, whose sums are not on that screen.
      // Sales adds their two pictures on the Files tab and asks with them (an ask with a PDF is not answered with others: it is read alone, whole).
      const looks = [png('made-up-photo-of-the-sample-th9.png', [120, 72, 40]), png('made-up-photo-of-the-colour-th9.png', [150, 24, 32])]
      await sales.go(`/sales/orders/${world.order.id}?tab=files`)
      const add = sales.page.locator('#files').getByRole('button', { name: FV('tiles.add'), exact: true })
      await seen(add, 60_000)
      let complete = 0
      const both = sales.page.waitForResponse((entry) => entry.request().method() === 'POST' && /^\/files\/[^/]+\/complete$/.test(new URL(entry.url()).pathname.replace(/^\/api/, '')) && entry.ok() && ++complete === 2, { timeout: 120_000 })
      const [chooser] = await Promise.all([sales.page.waitForEvent('filechooser', { timeout: 30_000 }), press(add)])
      await chooser.setFiles(looks)
      await both
      await flow.settle()
      const fileOf = async (name: string) => (((await flow.read(sales.page, `/files?recordType=SalesOrder&recordId=${world.order.id}`)).files ?? []) as Json[]).find((file) => file.originalName === name && file.status === 'AVAILABLE')?.id as string | undefined
      byApi('the ask of two looks, a sample and a colour, each with its file (the office’s ask window has its own tests)')
      for (const [at, kind] of (['SAMPLE', 'COLOUR'] as const).entries()) {
        await expect.poll(() => fileOf(looks[at]!.name), { timeout: 60_000 }).toBeTruthy()
        await flow.write(sales.page, 'POST', '/approvals-out', { kind, recordType: 'SalesOrder', recordId: world.order.id, question: `Made-up: is this ${kind.toLowerCase()} right?`, fileIds: [await fileOf(looks[at]!.name)], send: false }, 201)
      }
      const looksOnly = async (door: Locator): Promise<void> => {
        await press(door, 60_000)
        const window = alpha.page.getByRole('dialog', { name: startsWith(ANSWER('window.title.thing', { count: 2 })) })
        await seen(window, 60_000)
        await expect(window.locator('[data-ask]'), 'the two looks').toHaveCount(2)
        await expect(window.locator(`[data-ask="${revised.requestId}"]`), 'never the changed order among them').toHaveCount(0)
        await seen(window.getByRole('button', { name: ANSWER('window.yesThese', { count: 2 }), exact: true }))
        await expect(window).not.toContainText('€')
        await flow.shot(alpha.page, 'portal-looks-together')
        await press(window.getByRole('button', { name: ANSWER('window.later'), exact: true }))
        await expect(window).toBeHidden()
      }
      await alpha.go(`/orders/${world.order.id}`)
      await looksOnly(alpha.page.getByRole('button', { name: ANSWER('strip.lookAll', { count: 2 }), exact: true }).first())
      await alpha.go('/orders')
      await openOrdersLook(alpha.page, 'list')
      const own = ((await flow.read(alpha.page, '/portal/production/board')).items as Json[]).find((item) => item.id === world.order.id)
      expect(own, 'the order is on the customer’s board').toBeTruthy()
      await looksOnly(alpha.page.getByRole('button', { name: ACTS('waits.yesFor', { name: own!.yourNumber.words.en as string, count: 3 }), exact: true }).first())
      await alpha.go(`/orders/${world.order.id}`)
      // owr-s2-31 / -36 (the design face): the portal page says it twice, the band's door and its Asks & changes row's — the SAME window
      const reviewDoor = alpha.page.getByRole('button', { name: PO('reconfirm.review'), exact: true }).first()
      await press(reviewDoor, 60_000)
      const answer = alpha.page.getByRole('dialog', { name: startsWith(ANSWER('window.titleOne', { name: ANSWER('kind.REVISED_ORDER') })) })
      // Before the yes the customer reads what they say yes to: the line, its pieces before and after, and the order's two sums before and after.
      const read = await flow.read(alpha.page, `/portal/approvals/${revised.requestId}`)
      const change = read.content.revisedOrder as Json
      const line = (change.lines as Json[])[0]!
      await seen(answer.getByText(HOME('approve.order', { number: change.orderNumber, revision: revised.revision }), { exact: true }), 60_000)
      await expect(answer).toContainText(HOME('approve.arrow', { before: line.piecesBefore, after: line.piecesAfter }))
      expect(line.piecesAfter, 'one fewer').toBe(line.piecesBefore - 1)
      const euro = (minor: number) => new RegExp(`€\\s?${(minor / 100).toLocaleString('en-GB', { minimumFractionDigits: minor % 100 === 0 ? 0 : 2 })}`)
      for (const sum of ['netAmountBefore', 'netAmountAfter', 'grossAmountBefore', 'grossAmountAfter'] as const) {
        expect(change[sum], sum).toBeGreaterThan(0)
        await expect(answer, `${sum} is read before the yes`).toContainText(euro(change[sum] as number))
      }
      expect(change.netAmountAfter, 'one piece fewer costs less').toBeLessThan(change.netAmountBefore as number)
      await expect(answer).toContainText(ANSWER('window.signed', { name: BRAND_ALPHA.portalPerson.name }))
      await flow.shot(alpha.page, 'portal-revision-read')
      await answerOf(alpha.page, 'POST', /^\/portal\/approvals\/hold$/, () => press(answer.getByRole('button', { name: ANSWER('window.yesOne'), exact: true })))
      await seen(alpha.page.getByText(ANSWER('said.yes', { count: 1 })).first(), 60_000)
      await flow.shot(alpha.page, 'portal-revision-confirmed')
      await flow.settle()
    })

    await flow.step('13c · the office reads the yes: the row is gone; the planner decides the work order’s change; Read-only finds no act', async () => {
      const { page } = sales
      // The office: the row is gone from Waiting on Brand Alpha; What changed says "Customer said yes" on that revision (B-OC-011).
      await sales.go(`/sales/orders/${world.order.id}?tab=changes`)
      await seen(page.locator('#history'), 60_000)
      await expect(page.locator(`#about-ApprovalRequest-${revised.requestId}`)).toHaveCount(0, { timeout: 60_000 })
      // owb-of-f3: the yes is read in Customer's agreement (What changed is the ONE order log): no revision waits for their yes any more.
      await expect(page.locator('#confirmation').getByText(FLOW('owr.agree.tag.waiting'), { exact: true })).toHaveCount(0, { timeout: 60_000 }) // the design's tag (above)
      await flow.shot(page, 'changes-customer-said-yes')

      // The planner decides the work-order change the save left waiting — from Waiting › Still to do (Decide…, the ONE review window).
      const planner = await flow.desk('planner')
      await planner.go(`/sales/orders/${world.order.id}?tab=changes`)
      const decide = planner.page.locator('#waiting #still-to-do').getByRole('button', { name: OD('productionTab.wo.decide'), exact: true }).first()
      await seen(decide, 60_000)
      await press(decide)
      const decideWindow = dialog(planner.page)
      await seen(decideWindow, 60_000)
      await answerOf(planner.page, 'POST', /^\/production\/work-order-changes\/[^/]+\/apply$/, async () => {
        await press(decideWindow.getByRole('button', { name: APPROVALS('workOrderChange.apply.LOWER_TO_ORDER'), exact: true }))
        await flow.stepUp(planner.page, planner.person)
      })
      await flow.settle()
      await expect(planner.page.locator('#waiting').getByRole('button', { name: OD('productionTab.wo.decide'), exact: true })).toHaveCount(0, { timeout: 60_000 })
      await flow.shot(planner.page, 'changes-change-decided')

      // Read-only reads the whole tab and finds no act: no Decide…, Answer…, Confirm / Refuse…, Ask…, Restore…, Send…, Change the lines ›.
      const reader = await flow.desk('reader')
      await reader.go(`/sales/orders/${world.order.id}?tab=changes`)
      const tab = reader.page.locator('.fw-oc')
      await seen(tab.locator('#waiting'), 60_000)
      await seen(tab.locator('#history'))
      for (const name of [OD('productionTab.wo.decide'), OD('band.answer'), OD('approval.refuse'), OD('changesTab.waiting.manage')]) await expect(tab.getByRole('button', { name, exact: true }), name).toHaveCount(0)
      await expect(tab.getByRole('button', { name: YES }), 'no yes').toHaveCount(0)
      for (const name of [lead(OD('changesTab.agreement.ask')), lead(OD('changesTab.history.restoreOf')), lead(OD('changesTab.agreement.send')), OD('changesTab.freeze.lines')]) await expect(tab.getByRole('button', { name: startsWith(name) }).or(tab.getByRole('link', { name: startsWith(name) })), name).toHaveCount(0)
      await flow.shot(reader.page, 'changes-read-only')
    })
    // ---- end F-OC T.2

    // ---- F-OM T.2 (order MONEY tab, 15-steps T.2; L1, L3, B-OM-016, B-OM-017, B-OM-020): the Money tab at the end ---------------------
    await flow.step('14 · the Money tab: Finance accepts the deposit short (bank charges) → paid, the Lines’ More offers Make work orders; the balance "Set by hand"; the margin\'s hand cost and target; Accept the difference… → "Accepted by hand"; Undo this payment… on another order; Sales reads words, no amount, no money door; Read-only sees no act', async () => {
      // The world by the API (th9-money-world.ts): T-TH9-MONEY-0001 (the deposit paid short within the tolerance, the balance's day
      // moved by hand, a commission set by hand and a target, the customer's price under ours) and T-TH9-MONEY-0002 (a part payment).
      const money = await moneyWorld(flow)
      const finance = await flow.desk('finance')
      const { page } = finance

      // L1 (B-OM-016): Accept short (bank charges)… — the missing part stays owed (the final invoice). F-OM-fx3 (W-01): short within the
      // company's tolerance, it is the deposit row's ONE act (Record a payment moved to its ⋯).
      await finance.go(`/sales/orders/${money.money.id}?tab=money`)
      const deposit = page.locator(`#about-DepositRequest-${money.money.depositRequestId}`)
      await seen(deposit, 60_000)
      await seen(deposit.getByText(OD('moneyTab.plan.pill.PART'), { exact: true }).first())
      // owr-s2-37a / -39a (the design face; P/rec.js:664 stepRow): the row draws its FIRST act as its own button ("Accept short" leads
      // when the difference is within the rule); every other act is a line of the Money tab's ONE More, under the step's name.
      const shortDoor = deposit.getByRole('button', { name: OD('moneyTab.plan.act.ACCEPT_SHORT'), exact: true })
      if ((await shortDoor.count()) > 0) await press(shortDoor.first())
      else await chooseFromMenu(page.getByRole('button', { name: FLOW('owr.money.more'), exact: true }).first(), page.getByRole('menuitem', { name: OD('moneyTab.plan.act.ACCEPT_SHORT'), exact: true }).first())
      const shortBox = dialog(page)
      await seen(shortBox.getByText(OD('moneyTab.hand.ACCEPT_SHORT.happens.owed'), { exact: true }), 60_000)
      await shortBox.getByRole('textbox', { name: startsWith(OD('moneyTab.hand.reason')) }).fill(MONEY_WORDS.acceptShort)
      await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/money-plan$/, async () => {
        await press(shortBox.getByRole('button', { name: startsWith(lead(OD('moneyTab.hand.ACCEPT_SHORT.go'))) }))
        await flow.stepUp(page, finance.person)
      })
      await flow.settle()
      await seen(deposit.getByText(OD('moneyTab.plan.pill.PAID'), { exact: true }).first(), 60_000)
      const accepted = ((await scheduleOf(flow, money.money.id)).requests as Json[]).find((request) => request.id === money.money.depositRequestId)
      expect(accepted, 'the deposit PAID by hand, accepted short').toMatchObject({ status: 'PAID' })
      // The balance's due day moved by hand (the world's MOVE_DUE): its row says "Set by hand".
      await seen(page.locator(`#about-DepositRequest-${money.balance.requestId}`).getByText(OD('moneyTab.plan.setByHand'), { exact: true }).first(), 60_000)
      // The margin: the commission set by hand (Put back beside it), the target in the meter's words, freight said honestly.
      const margin = page.locator('#margin')
      await seen(margin.getByText(OD('moneyTab.margin.kind.COMMISSION'), { exact: true }).first(), 60_000)
      await seen(margin.getByRole('button', { name: OD('moneyTab.margin.putBack.door'), exact: true }).first())
      // owr-s2-37a (the design face): the margin's answer line says the target in its words ("… · the target is 35 % · under the target.")
      await expect(margin).toContainText(lead(FLOW('owr.money.margin.target')))
      await flow.shot(page, 'money-accepted-short')

      // L3 (B-OM-020): Accept the difference… from Price check's ⋯ (Finance: the plan right + price) — both prices stay.
      const price = page.locator('#price-check')
      await seen(price.getByText(OD('moneyTab.price.tag.notEqual'), { exact: true }).first(), 60_000)
      // owr-s2-37a step 4 (the design face: no ⋯ on the money cards): Price check's acts are lines of the Money tab's ONE More.
      await chooseFromMenu(page.getByRole('button', { name: FLOW('owr.money.more'), exact: true }).first(), page.getByRole('menuitem', { name: OD('moneyTab.price.accept.door'), exact: true }))
      const acceptBox = dialog(page)
      await seen(acceptBox.getByText(OD('moneyTab.price.accept.happens.stay'), { exact: true }), 60_000)
      await acceptBox.getByRole('textbox', { name: startsWith(OD('moneyTab.hand.reason')) }).fill(MONEY_WORDS.accept)
      const acceptance = await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/price-check\/accept$/, () => press(acceptBox.getByRole('button', { name: OD('moneyTab.price.accept.go'), exact: true })))
      expect(acceptance.accepted, 'the difference accepted by hand, the nets as read').toMatchObject({ ourNet: money.prices.ourNet, brandNet: money.prices.brandNet })
      await seen(price.getByText(OD('moneyTab.price.tag.accepted'), { exact: true }).first(), 60_000)
      await flow.shot(page, 'money-difference-accepted')

      // The planner: Make work orders is offered, not held (the deposit never holds it: owr-s2-f15dep). owb-of-f3: the
      // band has ONE next act now (owb-of-lm20: Confirm → Print and start → Ship). owr-s4-f7c-more: the door is the Lines tab's
      // "More for the lines" › "Make work orders…" (step 2's; the planner's read table has no line ⋯), not disabled. Session 2 (N2–N10):
      // the lines grid's bar has it as its own button now.
      const planner = await flow.desk('planner')
      await planner.go(`/sales/orders/${money.money.id}?tab=lines`)
      const make = makeWorkOrdersButton(planner.page)
      await seen(make, 60_000)
      await expect(make).not.toHaveAttribute('aria-disabled', 'true')
      await flow.shot(planner.page, 'money-make-work-orders')

      // B-OM-017: Undo this payment… on the other order — the part payment's ⋯ in its row; reversed and voided in one step.
      await finance.go(`/sales/orders/${money.undo.id}?tab=money`)
      const balance = page.locator(`#about-DepositRequest-${money.partPayment.depositRequestId}`)
      await seen(balance, 60_000)
      // owr-s2-37a / -39a (the design face; P/rec.js:664-666): no row ⋯ — a payment received is a row of "Payments received" (its ref
      // says which), whose ✕ "Take this payment out" opens the SAME undo window (F1, S2's local run of th9: it looked for the row ⋯).
      const received = page.getByRole('group', { name: FLOW('owr.money.received'), exact: true })
      const takeOut = received.locator('.fw-om-payrow').filter({ hasText: 'T-TH9-PAY-PART' }).getByRole('button', { name: FLOW('owr.money.takeOut'), exact: true }).first()
      await seen(takeOut, 60_000)
      await press(takeOut)
      const undoBox = dialog(page)
      // om-fx2: a "What happens" line is an element of its own (an <li>); "What never changes." shares its line with its bold label.
      await seen(undoBox.getByText(OD('moneyTab.undo.happens.reversed'), { exact: true }), 60_000)
      await expect(undoBox).toContainText(OD('moneyTab.undo.never'))
      await undoBox.getByRole('textbox', { name: startsWith(OD('moneyTab.hand.reason')) }).fill(MONEY_WORDS.undo)
      await answerOf(page, 'POST', /^\/payments\/[^/]+\/undo$/, async () => {
        await press(undoBox.getByRole('button', { name: OD('moneyTab.undo.go'), exact: true }))
        await flow.stepUp(page, finance.person)
      })
      await flow.settle()
      const undone = ((await scheduleOf(flow, money.undo.id)).requests as Json[]).find((request) => request.id === money.partPayment.depositRequestId)
      expect(((undone?.payments ?? []) as Json[]).map((entry) => entry.paymentId), 'the payment is off the request (reversed, voided)').not.toContain(money.partPayment.paymentId)
      await expect(balance.getByText(OD('moneyTab.plan.pill.PART'), { exact: true }), 'the balance is open again').toHaveCount(0, { timeout: 60_000 })
      await flow.shot(page, 'money-payment-undone')

      // The money wall: Sales reads the plan in words — never an amount, no money door, no Price check, no Margin.
      await sales.go(`/sales/orders/${money.money.id}?tab=money`)
      const salesTab = sales.page.locator('.fw-om')
      await seen(salesTab.locator('#payments'), 60_000)
      await expect(salesTab).not.toContainText('€')
      for (const name of [OD('deposit.record'), OD('moneyTab.plan.act.send'), OD('moneyTab.plan.act.sendAgain'), OD('moneyTab.margin.setCost.door'), OD('priceCheck.card.edit')]) await expect(salesTab.getByRole('button', { name, exact: true }), name).toHaveCount(0)
      // owr-s2-37a (the design face): its money acts' own words — never drawn for this reader either
      await expect(salesTab.getByRole('button', { name: FLOW('owr.money.recordPay'), exact: true })).toHaveCount(0)
      await expect(salesTab.getByRole('button', { name: exactly(FLOW('owr.money.askPay')) })).toHaveCount(0)
      await expect(salesTab.locator('#price-check')).toHaveCount(0)
      await expect(salesTab.locator('#margin')).toHaveCount(0)
      await expectNothingOf(sales.page, BRAND_BETA, world.betaNumbers, "A's Money tab")
      await flow.shot(sales.page, 'money-sales-words')

      // Read-only reads the whole tab and finds no act (no Record, no Send, no Open for payment, no Waive…, no Set a cost, no target).
      const reader = await flow.desk('reader')
      await reader.go(`/sales/orders/${money.money.id}?tab=money`)
      const readTab = reader.page.locator('.fw-om')
      await seen(readTab.locator('#payments'), 60_000)
      for (const name of [OD('deposit.record'), OD('moneyTab.plan.act.send'), OD('moneyTab.plan.act.sendAgain'), OD('schedule.verbs.open'), OD('moneyTab.plan.act.waive'), OD('moneyTab.margin.setCost.door'), OD('moneyTab.margin.target.door'), OD('priceCheck.card.edit')]) await expect(readTab.getByRole('button', { name, exact: true }), name).toHaveCount(0)
      // owr-s2-37a (the design face): its money acts' own words — never drawn for this reader either
      await expect(readTab.getByRole('button', { name: FLOW('owr.money.recordPay'), exact: true })).toHaveCount(0)
      await expect(readTab.getByRole('button', { name: exactly(FLOW('owr.money.askPay')) })).toHaveCount(0)
      await expect(readTab).not.toContainText('€')
      await flow.shot(reader.page, 'money-read-only')
      // B's buyer and A's Money: step 8 already opens A's order (with ?tab=money) in B's portal — the neutral refusal.
    })
    // ---- end F-OM T.2

    // ---- F-OS T.2 (order SHIPMENTS tab; 15-steps T.2): the tab at the end, on the seeds' orders of P1 ----
    await flow.step('15 · the Shipments tab: step 6’s shared draft split into 3 in place, a garment moved, a draft merged ("Merged into …"); SEED-SO-0002 taken off in one go; travels without a DDT and back; tracking numbers per parcel; the expected arrival and Mark delivered on our van (the order follows); Mark delivered over carrier labels with a reason; Sales and Read-only with no door', async () => {
      const warehouse = await flow.desk('warehouse')
      const { page } = warehouse
      const rowsOf = async (orderId: string): Promise<Json[]> => ((await flow.read(page, `/sales/orders/${orderId}`)).order.chain.shipments ?? []) as Json[]
      // owb-ss-f4: the order's deliveries read — what the old row's "Set by hand" tag drew (the expected day typed, a delivery over labels).
      const deliveryOf = async (orderId: string, shipmentId: string): Promise<Json | null> => ((((await flow.read(page, `/sales/orders/${orderId}/deliveries`)).shipments ?? []) as Json[]).find((row) => row.id === shipmentId) ?? null) as Json | null
      /** owb-ss-f4: Mark delivered… — the line's ONE next step on the order's tab (on its way to the customer), Warehouse's window in place. */
      // owr-s3-10b (ship.js:139 sbtn('shDelivered', …, 'Mark delivered', 'check')): the line's door is ONE press, the design's words with
      // no "…" (F1, S2's local run of th9: it looked for "Mark delivered…"). Where the server asks why (over carrier labels) the press opens
      // the SAME Mark delivered window; on our own van it is done at once (no window).
      const DELIVER = OS('line.markDelivered')
      const markDelivered = async (orderId: string, number: string): Promise<Locator> => {
        await warehouse.go(`/sales/orders/${orderId}?tab=shipments`)
        await press(shipmentLine(page, number).getByRole('button', { name: DELIVER, exact: true }))
        const box = dialog(page)
        await seen(box, 60_000)
        return box
      }
      const ownersOf = async (shipmentId: string): Promise<string | null> => {
        for (const order of [world.so3, world.so2]) if ((await rowsOf(order.id)).some((row) => row.id === shipmentId)) return order.id
        return null
      }
      // owb-ss-f4 (owb-ss-lm1d): the row's ⋯ left the order's tab — Split…, Move garments to…, Merge into… and travels without a DDT
      // are the shipment page's ⋯ (shipmentAct: the line's open link, then the act; the SAME Warehouse windows); Take its garments off
      // is on its Lines & cartons; the expected arrival and the tracking numbers on Carrier & tracking; Mark delivered… is the line's
      // next step on the order's tab (Warehouse's window in place). The line's small words say Split from / Merged into / no DDT.
      const rowAct = (orderId: string, number: string, item: string) => shipmentAct(warehouse, orderId, number, item)

      // ── D3: split into several, move, merge — on step 6's draft (SEED-SO-0003 first, SEED-SO-0002 beside it) ──
      const shared = (await rowsOf(world.so3.id)).find((row) => row.status === 'DRAFT' && ((row.orders ?? []) as Json[]).length > 1 && row.orders[0]?.id === world.so3.id)
      const preview = shared ? await flow.read(page, `/shipping/shipments/${shared.id}/split`) : null
      const movable = ((preview?.lines ?? []) as Json[]).filter((line) => (line.movable as number) > 0)
      const units = movable.flatMap((line) => Array.from({ length: line.movable as number }, () => line))
      const total = ((preview?.lines ?? []) as Json[]).reduce((sum, line) => sum + (line.quantity as number), 0)
      let children: string[] = []
      // owb-ss-f4: the figures said, so a "not here" never hides a read that went wrong (step 6's draft = every released garment of both orders).
      if (!shared || units.length < 2 || total < 3) notHere(`split into several: step 6’s shared draft ${shared ? `${shared.number as string} carries ${total} garment(s), ${units.length} that may move` : 'was not found on SEED-SO-0003'} — three garments, two of them movable, are needed (cartons and serials stay)`)
      else {
        const box = await rowAct(world.so3.id, shared.number as string, DEPTH('split.menu'))
        await box.getByRole('spinbutton', { name: OS('door.split.into'), exact: true }).fill('3')
        // New shipment 1 and 2 take one garment each (the same line when it gives two); the rest stays on the draft.
        for (const [index, line] of [units[0]!, units[1]!].entries()) {
          await box.getByRole('spinbutton', { name: OS('door.split.movesTo', { line: line.label as string, size: line.size as string, n: index + 1 }), exact: true }).fill('1')
        }
        await box.getByRole('radio', { name: startsWith(DEPTH('splitReason.PART_READY')) }).click()
        await flow.shot(page, 'shipments-split-into-3')
        const split = await answerOf(page, 'POST', /^\/shipping\/shipments\/[^/]+\/split$/, () => press(box.getByRole('button', { name: OS('door.split.goInto', { count: 3 }), exact: true })), /^201$/)
        children = ((split.shipments ?? []) as Json[]).map((made) => made.id as string)
        expect(children, 'two new shipments in ONE command (groups[])').toHaveLength(2)
        await flow.settle()
        // Each new shipment says where it came from, on the order whose garments it carries (S3: its own first order).
        for (const id of children) {
          const owner = await ownersOf(id)
          expect(owner, `the new shipment ${id} shows on an order of A`).not.toBeNull()
          const made = (await rowsOf(owner!)).find((row) => row.id === id)!
          expect(made.splitFrom, 'split from the shared draft').toMatchObject({ id: shared.id })
          await warehouse.go(`/sales/orders/${owner}?tab=shipments`)
          await seen(shipmentLine(page, made.number as string).getByText(OS('ships.chip.splitFrom', { number: shared.number as string })), 60_000)
        }
      }

      // Move: one more garment of the draft onto the first new shipment (both drafts of the same customer, locked together).
      const [first, second] = children
      const left = shared ? await flow.read(page, `/shipping/shipments/${shared.id}/split`) : null
      const stillMovable = ((left?.lines ?? []) as Json[]).find((line) => (line.movable as number) > 0)
      const stillTotal = ((left?.lines ?? []) as Json[]).reduce((sum, line) => sum + (line.quantity as number), 0)
      const firstRow = first ? ((await rowsOf((await ownersOf(first)) ?? world.so3.id)).find((row) => row.id === first) ?? null) : null
      if (!shared || !firstRow || !stillMovable || stillTotal < 2) notHere('move garments to…: nothing more may move off the draft while something stays')
      else {
        const box = await rowAct(world.so3.id, shared.number as string, OS('ships.act.move'))
        await box.getByRole('radio', { name: startsWith(`${firstRow.number as string} · `) }).check()
        await box.getByRole('spinbutton', { name: DEPTH('split.movesOf', { line: stillMovable.label as string, size: stillMovable.size as string }), exact: true }).fill('1')
        await box.getByRole('radio', { name: startsWith(DEPTH('splitReason.CUSTOMER_REQUEST')) }).click()
        await box.getByRole('textbox', { name: startsWith(OS('door.wordsOptional')) }).fill(SHIP_WORDS.move)
        const moved = await answerOf(page, 'POST', /^\/shipping\/shipments\/[^/]+\/move$/, () => press(box.getByRole('button', { name: startsWith(lead(OS('move.go_one'))) }).first()))
        expect(moved.moved, 'one garment moved').toMatchObject({ garments: 1, merged: false })
        await flow.settle()
      }

      // Merge: the second new shipment into the first — it is cancelled "Merged into …", never deleted.
      const secondOwner = second ? await ownersOf(second) : null
      const secondRow = secondOwner ? ((await rowsOf(secondOwner)).find((row) => row.id === second) ?? null) : null
      if (!secondRow || !firstRow || !secondOwner) notHere('merge into…: the split made no two drafts to merge')
      else {
        const box = await rowAct(secondOwner, secondRow.number as string, OS('ships.act.merge'))
        await box.getByRole('radio', { name: startsWith(`${firstRow.number as string} · `) }).check()
        await answerOf(page, 'POST', /^\/shipping\/shipments\/[^/]+\/merge$/, () => press(box.getByRole('button', { name: OS('move.mergeGo', { number: firstRow.number as string }), exact: true })))
        await flow.settle()
        const emptied = (await flow.read(page, `/shipping/shipments/${second}`)).shipment as Json
        expect(emptied, 'the emptied draft stays, cancelled').toMatchObject({ status: 'CANCELLED' })
        expect(String(emptied.cancelReason)).toMatch(/^Merged into /)
        // Where the order still lists it (its first order): "Show N cancelled", then "Merged into …" on its row.
        if ((await rowsOf(secondOwner)).some((row) => row.id === second)) {
          await warehouse.go(`/sales/orders/${secondOwner}?tab=shipments`)
          await press(page.locator('#shipments').getByRole('button', { name: startsWith(lead(OD('ship.showCancelled', { count: 2 }))) }).first())
          await seen(shipmentLine(page, secondRow.number as string).getByText(OS('ships.chip.mergedInto', { number: firstRow.number as string })), 60_000)
        }
        await flow.shot(page, 'shipments-merged')
      }

      // ── X1-B2: SEED-SO-0002 taken off the shared draft in ONE step (all or nothing; the draft keeps SEED-SO-0003's garments) ──
      const onSo2 = shared ? (await rowsOf(world.so2.id)).find((row) => row.id === shared.id) : undefined
      if (!shared || !onSo2) notHere('take this order off…: SEED-SO-0002 has no garment left on step 6’s draft')
      else {
        // owb-ss-f4: the shipment page › Lines & cartons — SEED-SO-0002's group (its number heads it) → Take its garments off.
        await openShipment(warehouse, world.so2.id, shared.number as string, 'lines')
        await press(page.getByRole('region', { name: startsWith(world.so2.number) }).getByRole('button', { name: DEPTH('shipOrders.takeOff'), exact: true }))
        const box = dialog(page)
        await seen(box, 60_000)
        await box.getByRole('textbox', { name: startsWith(OS('door.why')) }).fill(SHIP_WORDS.takeOff)
        await answerOf(page, 'POST', /^\/shipping\/shipments\/[^/]+\/orders\/[^/]+\/take-off$/, () => press(box.getByRole('button', { name: DEPTH('shipOrders.takeOffGo'), exact: true })))
        await flow.settle()
        await expect.poll(async () => (await rowsOf(world.so2.id)).some((row) => row.id === shared.id), { timeout: 60_000 }).toBe(false)
        expect((await rowsOf(world.so3.id)).some((row) => row.id === shared.id), 'the draft stays on SEED-SO-0003').toBe(true)
      }

      // ── D6 (O7 B): a draft that travels without a DDT (a reason; "Set by hand"), then its DDT put back (the world as it was) ──
      const draft = (await rowsOf(world.so3.id)).find((row) => row.status === 'DRAFT' && row.origin !== 'ELSEWHERE' && row.ddtRequired === true && !row.ddt)
      if (!draft) notHere('travels without a DDT: no draft of SEED-SO-0003 that needs a DDT in this world')
      else {
        const box = await rowAct(world.so3.id, draft.number as string, OS('ships.act.ddtOff'))
        await box.getByRole('checkbox', { name: OS('door.ddt.tick'), exact: true }).check()
        await box.getByRole('textbox', { name: startsWith(OS('door.why')) }).fill(SHIP_WORDS.noDdt)
        await answerOf(page, 'PUT', /^\/shipping\/shipments\/[^/]+\/ddt-required$/, () => press(box.getByRole('button', { name: OS('door.ddt.go'), exact: true })))
        await flow.settle()
        await warehouse.go(`/sales/orders/${world.so3.id}?tab=shipments`)
        await seen(shipmentLine(page, draft.number as string).getByText(OS('ships.chip.noDdt')), 60_000)
        await flow.shot(page, 'shipments-without-ddt')
        const back = await rowAct(world.so3.id, draft.number as string, OS('ships.act.ddtBack'))
        await back.getByRole('textbox', { name: startsWith(OS('door.why')) }).fill(SHIP_WORDS.ddtBack)
        await answerOf(page, 'PUT', /^\/shipping\/shipments\/[^/]+\/ddt-required$/, () => press(back.getByRole('button', { name: OS('door.ddt.backGo'), exact: true })))
        await flow.settle()
        await warehouse.go(`/sales/orders/${world.so3.id}?tab=shipments`)
        await seen(shipmentLine(page, draft.number as string), 60_000)
        await expect(shipmentLine(page, draft.number as string).getByText(OS('ships.chip.noDdt'))).toHaveCount(0, { timeout: 60_000 })
      }

      // ── D4 (B-OS-022): Tracking numbers… per parcel, where a parcel without a label may take one (PACKED or left) ──
      const so0101 = await orderOf(flow, page, 'SEED-SO-0101')
      const candidates = [world.so3.id, world.so2.id, so0101.id]
      // owb-ss-f4: a shipment that left first (the customer reads its numbers in the portal, S1's owb-po6.3), else a packed one.
      let typedOn: { orderId: string; number: string; seqs: number[]; left: boolean } | null = null
      for (const left of [true, false]) {
        for (const orderId of candidates) {
          for (const row of await rowsOf(orderId)) {
            const free = ((row.parcels ?? []) as Json[]).filter((parcel) => parcel.source === null && parcel.number === null)
            if (typedOn || row.mayTypeTracking?.allowed !== true || row.status !== (left ? 'SHIPPED' : 'PACKED') || free.length === 0) continue
            typedOn = { orderId, number: row.number as string, seqs: free.map((parcel) => parcel.seq as number), left }
          }
        }
      }
      if (!typedOn) notHere('tracking numbers per parcel: no packed or left shipment of A carried by a carrier booked by hand with a parcel no label tracks')
      else {
        // owb-ss-f4: the shipment page › Carrier & tracking › How it travels → Type the tracking number… (the same window, per parcel).
        await openShipment(warehouse, typedOn.orderId, typedOn.number, 'carrier')
        await press(page.getByRole('button', { name: new RegExp(`^(${escape(DEPTH('transport.typeTracking'))}|${escape(DEPTH('transport.changeTracking'))})$`) }).first())
        const box = dialog(page)
        await seen(box.getByText(startsWith(lead(OS('door.tracking.parcels')))).first(), 60_000)
        for (const seq of typedOn.seqs) await box.getByRole('textbox', { name: OS('door.tracking.parcelNumber', { seq }), exact: true }).fill(SHIP_WORDS.parcel(seq))
        // After the goods left a number the customer saw that changes asks why (none was typed before: no reason here).
        await answerOf(page, 'PUT', /^\/shipping\/shipments\/[^/]+\/own-transport\/tracking$/, () => press(box.getByRole('button', { name: OS('door.tracking.go'), exact: true })))
        await flow.settle()
        const typedRow = (await rowsOf(typedOn.orderId)).find((row) => row.number === typedOn!.number)
        expect(((typedRow?.parcels ?? []) as Json[]).filter((parcel) => parcel.source === 'TYPED').map((parcel) => parcel.number)).toEqual(expect.arrayContaining(typedOn.seqs.map((seq) => SHIP_WORDS.parcel(seq))))
        await flow.shot(page, 'shipments-parcel-numbers')
      }

      // ── B-OS-016, D5: SEED-SO-0101's own-van shipment — the expected arrival set by hand, then Mark delivered… (our van: no reason) ──
      const van = (await rowsOf(so0101.id)).find((row) => row.status === 'SHIPPED' && row.transportBy === 'SENDER')
      if (!van) notHere('our van: SEED-SO-0101 has no shipment on its way with our van in this world')
      else {
        // os-fx6: the day inside the window the server allows (not before the goods left, at most a year ahead) — two days after the
        // later of today and its departure (since owr-b-89 the seeds' departures lie in the past; one dated ahead still moves the window),
        // never a fixed calendar day.
        const leftAt = Date.parse(String(van.shippedAt ?? ''))
        const etaDay = new Date(Math.max(Date.now(), Number.isFinite(leftAt) ? leftAt : 0) + 2 * 86_400_000).toISOString().slice(0, 10)
        // owb-ss-f4: the shipment page › Carrier & tracking › How it travels → Set expected arrival… (the same window).
        await openShipment(warehouse, so0101.id, van.number as string, 'carrier')
        await press(page.getByRole('button', { name: OS('ships.act.eta'), exact: true }).first())
        const eta = dialog(page)
        await seen(eta, 60_000)
        await pickDate(eta, OS('door.eta.day'), etaDay)
        // Why: required when it moves a day the customer already reads (F-OS-306), optional else — always said here.
        await eta.getByRole('textbox').last().fill(SHIP_WORDS.eta)
        await answerOf(page, 'PUT', /^\/shipping\/shipments\/[^/]+\/eta$/, () => press(eta.getByRole('button', { name: OS('door.eta.go'), exact: true })))
        await flow.settle()
        // Set by hand (the old row's tag): the deliveries read says the day was typed; the order's line says Expected <day>.
        await expect.poll(async () => (await deliveryOf(so0101.id, van.id as string))?.etaByHand ?? null, { timeout: 60_000 }).toBe(true)
        await warehouse.go(`/sales/orders/${so0101.id}?tab=shipments`)
        await seen(shipmentLine(page, van.number as string).getByText(OS('line.expected', { day: dayWords(etaDay) })), 60_000)
        await flow.shot(page, 'shipments-van-expected')
      }
      // A delivery is typed at a time not before the goods left and not in the future: a departure dated ahead takes none yet.
      const vanLeft = van ? Date.parse(String(van.shippedAt ?? '')) : Number.NaN
      // owb-ss-f4: the door's place is read even when the write cannot run — the line's next step on the order's tab.
      const doorOnLine = async (orderId: string, number: string) => {
        await warehouse.go(`/sales/orders/${orderId}?tab=shipments`)
        await seen(shipmentLine(page, number).getByRole('button', { name: DELIVER, exact: true }), 60_000)
      }
      if (van && !(Number.isFinite(vanLeft) && vanLeft <= Date.now())) {
        await doorOnLine(so0101.id, van.number as string)
        notHere('Mark delivered… on our van (its door, the line’s next step, is drawn): SEED-SO-0101’s departure is after now in this world (a delivery is never before it left; since owr-b-89 the seeds’ departures lie in the past)')
      }
      else if (van) {
        const before = await statusOf(flow, page, so0101.id)
        // Our van: why is not asked (no carrier's tracking to know better than) — owr-s3-10b: ONE press, no window, no typed status.
        await warehouse.go(`/sales/orders/${so0101.id}?tab=shipments`)
        await answerOf(page, 'POST', /^\/shipping\/shipments\/[^/]+\/own-transport\/events$/, () => press(shipmentLine(page, van.number as string).getByRole('button', { name: DELIVER, exact: true })))
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await flow.settle()
        // The order follows its shipments (the worker's sales.ordersFollowShipments): every garment delivered → Delivered (os-fx5: from
        // Shipped; an order already closed in this world stays as it is).
        if (before === 'SHIPPED') await expect.poll(() => statusOf(flow, page, so0101.id), { timeout: 60_000 }).toBe('DELIVERED')
        else notHere(`the order following its delivered shipment: SEED-SO-0101 is ${before} in this world, not Shipped`)
        await warehouse.go(`/sales/orders/${so0101.id}?tab=shipments`)
        await seen(shipmentLine(page, van.number as string).getByText(new RegExp(`${escape(lead(OS('line.delivered')))} \\d{2}/\\d{2}/\\d{4}`)), 60_000)
        await flow.shot(page, 'shipments-van-delivered')
      }

      // ── D5 (B-OS-015): Mark delivered… over carrier labels — the person says why; tagged "Set by hand" (L1: Mark returned… beside it) ──
      const labelled = (await rowsOf(world.so2.id)).find((row) => row.status === 'SHIPPED' && row.transportBy === 'CARRIER' && (((row.parcels ?? []) as Json[]).some((parcel) => parcel.source === 'LABEL') || row.mayTypeTracking?.code === 'LABELLED'))
      const labelledLeft = labelled ? Date.parse(String(labelled.shippedAt ?? '')) : Number.NaN
      if (!labelled) notHere('over carrier labels: no shipment of SEED-SO-0002 on its way with a carrier label in this world')
      else if (!(Number.isFinite(labelledLeft) && labelledLeft <= Date.now())) {
        await doorOnLine(world.so2.id, labelled.number as string)
        notHere(`Mark delivered… over carrier labels (its door, the line’s next step, is drawn): ${labelled.number as string}’s departure is after now in this world (a delivery is never before it left; since owr-b-89 the seeds’ departures lie in the past)`)
      }
      else {
        const box = await markDelivered(world.so2.id, labelled.number as string)
        await seen(box.getByText(OS('door.status.labelled')), 60_000)
        await box.getByRole('textbox', { name: startsWith(OS('door.why')) }).fill(SHIP_WORDS.labelled)
        await expect(box.getByRole('radio')).toHaveCount(0) // os-fx7 (W-05): Mark delivered only — never a hand "In transit" over labels
        await answerOf(page, 'POST', /^\/shipping\/shipments\/[^/]+\/own-transport\/events$/, () => press(box.getByRole('button', { name: OS('door.mark.go.DELIVERED'), exact: true })))
        await flow.settle()
        await expect.poll(async () => (await rowsOf(world.so2.id)).find((row) => row.id === labelled.id)?.status, { timeout: 60_000 }).toBe('DELIVERED')
        // "Set by hand" over a carrier's own labels (a TEST label is never tracked: then it reads as typed by the office) — the old row's
        // tag; owb-ss-f4: the deliveries read says it (overrode, with the reason), the order's line says Delivered <day>.
        if (((labelled.parcels ?? []) as Json[]).some((parcel) => parcel.source === 'LABEL')) expect((await deliveryOf(world.so2.id, labelled.id as string))?.byHand, 'set by hand over the carrier').toMatchObject({ overrode: true, reason: SHIP_WORDS.labelled })
        await warehouse.go(`/sales/orders/${world.so2.id}?tab=shipments`)
        await seen(shipmentLine(page, labelled.number as string).getByText(new RegExp(`${escape(lead(OS('line.delivered')))} \\d{2}/\\d{2}/\\d{4}`)), 60_000)
        await flow.shot(page, 'shipments-labelled-by-hand')
      }

      // ── D2: Sales reads every cell with no shipment door; Read-only reads with no act at all ──
      for (const key of ['sales', 'reader'] as const) {
        const desk = key === 'sales' ? sales : await flow.desk('reader')
        await desk.go(`/sales/orders/${world.so3.id}?tab=shipments`)
        const tab = desk.page.locator('#shipments')
        await seen(tab, 60_000)
        // owb-ss-f4 (owb-ss-lm1c/d): Create shipment… and "Add to SH-…" stand in the tab's answer line; a line's door is its next step
        // (Pack it… · Mark delivered…) — the open link stays (reading the shipment's page is not a door). Tracking numbers… left the tab.
        // Sales plans how an order travels (plan.md § 5 D, owb-ss1: shipping.plan), so its Create shipment… is the plan's door; Read-only has none.
        const answer = desk.page.locator('#ship-answer')
        await seen(answer, 60_000)
        if (key === 'reader') await expect(answer.getByRole('button', { name: CREATE_SHIPMENT }), `${key}: Create shipment…`).toHaveCount(0)
        await expect(answer.getByRole('button', { name: startsWith(lead(OS('ships.addTo'))) }), `${key}: Add to …`).toHaveCount(0)
        for (const name of [OD('elsewhere.title'), OS('ships.act.delivered'), DELIVER]) await expect(tab.getByRole('button', { name, exact: true }), `${key}: ${name}`).toHaveCount(0)
        await expect(tab.getByRole('link', { name: startsWith(OS('line.pack')) }), `${key}: Pack it…`).toHaveCount(0)
        await expectNothingOf(desk.page, BRAND_BETA, world.betaNumbers, `A's Shipments tab (${key})`)
        await flow.shot(desk.page, `shipments-${key}`)
      }

      // ── A's buyer reads the parcel numbers typed for its shipment in the portal (B's portal refuses A's orders: step 8) ──
      if (!typedOn) notHere('the typed parcel numbers in A’s portal: none was typed in this world')
      else {
        const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
        // os-fx5: a parcel's number is on the portal order's Shipments tab.
        await alpha.go(`/orders/${typedOn.orderId}?tab=shipments`)
        // owb-ss-f4 (S1's owb-po6.3 / owb-po-lm4): the portal lists a shipment once it LEFT (or waits at our warehouse) — a packed one and
        // its typed numbers are not the customer's to read yet: none of them shows.
        if (typedOn.left) await seen(alpha.page.getByText(SHIP_WORDS.parcel(typedOn.seqs[0]!)).first(), 60_000)
        else {
          await seen(alpha.page.locator('#shipments'), 60_000)
          for (const seq of typedOn.seqs) await expect(alpha.page.getByText(SHIP_WORDS.parcel(seq))).toHaveCount(0)
          notHere(`the typed parcel numbers read in A’s portal: ${typedOn.number} is packed, not left — the portal lists a shipment once it left (owb-po6.3); none of its numbers shows`)
        }
        await expectNothingOf(alpha.page, BRAND_BETA, world.betaNumbers, 'alpha portal: typed parcel numbers')
      }
    })
    // ---- end F-OS T.2

    // ---- F-OF T.2 (order FILES tab): the tab at the end, on SEED-SO-0002 ----
    await flow.step('16 · the Files tab: Add files (two at once, on the order); Ask for a file… of a person → Upload for this ask → Ask again… → uploaded again → Accept… and share (the portal shows it); Rename… → Versions… → Restore v1; Remove → Removed (1) → Put back → Remove again by its tick box; Sales reads the priced ask counted; Read-only finds no act', async () => {
      const owner = await flow.desk('owner')
      const { page } = owner
      const files = page.locator('#files')
      const asks = page.locator('#asks')
      // s3-files (N11, N31, #3251 — files like Gmail): ONE list of tiles — the name, "from <who> · day · size", Download and ⋯.
      const card = (scope: Page, name: string) => scope.locator('#files li.fw-ft-tile').filter({ has: scope.locator('.fw-ft-name', { hasText: exactly(name) }) })
      const openFiles = async (desk: Desk) => {
        await desk.go(`/sales/orders/${world.so2.id}?tab=files`)
        await seen(desk.page.locator('#files'), 60_000)
      }
      const row = (scope: Page, text: string) => scope.locator('.fw-ask-row').filter({ hasText: text })

      // ── Add files (s3-files, N31; picture 14): the head's "Add files" opens the device's chooser; the two files go at once, on the order
      // (nothing to fill in: no "where it belongs" any more, so no line is chosen) ──
      await openFiles(owner)
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 30_000 }), press(files.getByRole('button', { name: FV('tiles.add'), exact: true }), 60_000)])
      // The two uploads (announce → store → complete) run after the chooser closes: wait for both completes before the page is read
      // again, or the reload stops them half-way.
      const completes = (count: number) => {
        let seenCompletes = 0
        return page.waitForResponse((entry) => entry.request().method() === 'POST' && /^\/files\/[^/]+\/complete$/.test(new URL(entry.url()).pathname.replace(/^\/api/, '')) && entry.ok() && ++seenCompletes === count, { timeout: 120_000 })
      }
      const bothDone = completes(2)
      await chooser.setFiles([FILES.spec, FILES.wrong])
      await bothDone
      await flow.settle()
      await openFiles(owner)
      await seen(card(page, FILES.spec.name), 120_000)
      await seen(card(page, FILES.wrong.name), 60_000)
      notHere('Add a file… to Line 1: since s3-files (N31) the Files tab adds files on the order — no groups, nothing to fill in; a line keeps its own files on Lines')
      const onOrder = ((await flow.read(page, `/files?recordType=SalesOrder&recordId=${world.so2.id}`)).files ?? []) as Json[]
      for (const one of [FILES.spec, FILES.wrong]) expect(onOrder.find((file) => file.originalName === one.name), `${one.name} is on the order`).toMatchObject({ status: 'AVAILABLE' })
      await flow.shot(page, 'files-added')

      // ── Ask for a file… of a person: the Factory designer when the stack holds the role (S3: tasks.manage), else the Planner ──
      const roles = ((await flow.read(page, '/auth/roles')).roles ?? []) as Json[]
      const askedKey = roles.some((role) => role.key === 'designer' && !role.archivedAt) ? ('designer' as const) : ('planner' as const)
      if (askedKey === 'planner') notHere('the Factory designer asked: the stack holds no `designer` role; the Planner is asked instead')
      const askedName = askedKey === 'designer' ? 'Dina Designer' : 'Paola Planner'
      const asked = await flow.desk(askedKey)
      await press(asks.getByRole('button', { name: FA('band.ask'), exact: true }), 60_000)
      const askBox = dialog(page)
      await askBox.getByRole('textbox', { name: startsWith(FA('ask.what')) }).fill(FILES_WORDS.ask)
      const pick = askBox.getByRole('combobox', { name: FA('ask.pick.PERSON'), exact: true })
      await expect(pick.locator('option', { hasText: askedName }), `${askedName} may be asked (the choices read)`).toHaveCount(1, { timeout: 60_000 })
      await pick.selectOption({ label: askedName })
      await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/file-asks$/, () => press(askBox.getByRole('button', { name: FA('ask.send'), exact: true })))
      await flow.settle()
      await seen(row(page, FILES_WORDS.ask), 60_000)

      // ── As that person: Upload for this ask (the asker's words on top of the ONE upload window) ──
      const uploadFor = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
        await openFiles(asked)
        const mine = row(asked.page, FILES_WORDS.ask)
        await seen(mine, 60_000)
        await press(mine.getByRole('button', { name: FA('act.upload'), exact: true }))
        const box = dialog(asked.page)
        await seen(box.getByText(FILES_WORDS.ask).first(), 30_000) // the asker's words on top
        await box.locator('input[type="file"]').setInputFiles(file)
        // owr-s2-13: "Upload for this ask" is the design's window — the ask's words on its second line, Upload.
        await answerOf(asked.page, 'POST', /^\/sales\/orders\/[^/]+\/file-asks\/[^/]+\/answer$/, () => press(box.getByRole('button', { name: FV('add.goAsk'), exact: true })))
        await flow.settle()
      }
      await uploadFor(FILES.first)

      // ── Back: "arrived to check" → Ask again… (why) → uploaded again ──
      await openFiles(owner)
      await expect(asks).toContainText(FA('band.answer.arrived', { count: 1 }), { timeout: 60_000 })
      await press(row(page, FILES_WORDS.ask).getByRole('button', { name: FA('act.again'), exact: true }))
      const againBox = dialog(page)
      await againBox.getByRole('textbox', { name: startsWith(FA('again.why')) }).fill(FILES_WORDS.again)
      await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/file-asks\/[^/]+\/ask-again$/, () => press(againBox.getByRole('button', { name: FA('again.go'), exact: true })))
      await flow.settle()
      await uploadFor(FILES.second)

      // ── Accept… with "Share with {customer}": the file shows in A's portal Documents ──
      await openFiles(owner)
      await press(row(page, FILES_WORDS.ask).getByRole('button', { name: FA('act.accept'), exact: true }), 60_000)
      const acceptBox = dialog(page)
      await acceptBox.getByRole('checkbox', { name: startsWith(lead(FA('accept.share'))) }).check()
      await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/file-asks\/[^/]+\/accept$/, () => press(acceptBox.getByRole('button', { name: FA('accept.go'), exact: true })))
      await flow.settle()
      await openFiles(owner)
      await expect(row(page, FILES_WORDS.ask)).toHaveCount(0, { timeout: 60_000 })
      await flow.shot(page, 'files-ask-accepted')
      const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      await alpha.go(`/orders/${world.so2.id}?tab=files`) // pp-t: the order's Files tab by its own name (an old ?tab=documents still lands there)
      // The customer reads what the file is and of which order, never the name it was uploaded with (that one can hold another customer or a price).
      const { customerSeq } = (await flow.read(page, `/sales/orders/${world.so2.id}`)).order as Json
      const shown = shownFileName({ contentType: FILES.second.mimeType, originalName: FILES.second.name }, 'DOCUMENT', 1, { kind: 'ORDER', seq: customerSeq }, 'en')
      await seen(alpha.page.getByText(new RegExp(`^${escape(shown).replace(' 1 ', ' \\d+ ')}$`)).first(), 60_000)
      const read = await alpha.page.locator('body').innerText()
      for (const file of [FILES.first, FILES.second]) expect(read, 'the uploaded name stays with the office').not.toContain(file.name)
      await expectNothingOf(alpha.page, BRAND_BETA, world.betaNumbers, 'alpha portal: the accepted file')

      // ── Rename… (a new version with the new name) → Versions… → Restore v1 (the old name back as the next version) — the tile's ⋯ ──
      const menu = async (name: string, item: string) => {
        const target = card(page, name)
        await seen(target, 60_000)
        await chooseFromMenu(target.getByRole('button', { name: FV('acts.menu.label', { name }), exact: true }), page.getByRole('menuitem', { name: startsWith(item) }))
      }
      await menu(FILES.spec.name, FV('tiles.menu.rename'))
      const rename = dialog(page)
      await rename.getByRole('textbox', { name: FV('acts.rename.field'), exact: true }).fill(SPEC_RENAMED)
      await answerOf(page, 'POST', /^\/files\/[^/]+\/rename$/, async () => {
        await press(rename.getByRole('button', { name: FV('acts.rename.go'), exact: true }))
        await flow.stepUp(page, owner.person)
      })
      await flow.settle()
      await openFiles(owner)
      await seen(card(page, SPEC_RENAMED), 60_000)
      // s3-files: "Versions… 2" on the tile's ⋯ (a file with more than one version) opens the page's ONE depth.
      await menu(SPEC_RENAMED, FV('tiles.menu.versions'))
      const versions = dialog(page)
      await seen(versions.getByText(RF('versions.title', { name: SPEC_RENAMED })).first(), 60_000)
      const firstVersion = versions.getByRole('row').filter({ has: page.getByText(RF('versions.number', { n: 1 }), { exact: true }) })
      await answerOf(page, 'POST', /^\/files\/[^/]+\/restore$/, async () => {
        await press(firstVersion.getByRole('button', { name: RF('versions.restore'), exact: true }), 60_000)
        await flow.stepUp(page, owner.person)
      })
      await flow.settle()
      await press(versions.getByRole('button', { name: RF('versions.close'), exact: true }).last()) // the footer's Close (the head's ✕ shares the name)
      await openFiles(owner)
      await seen(card(page, FILES.spec.name), 60_000) // v1's name is in force again (a new version)
      await flow.shot(page, 'files-renamed-restored')

      // ── Remove (s3-files, N11: it can come back — no "are you sure"): "File removed · Undo"; the tile goes to "Removed (1)" at the end, Put
      // back brings it back; then removed again by its tick box ("Remove 1"), as a person clears what went to the wrong order ──
      const removedOf = async () => (((await flow.read(page, `/files?recordType=SalesOrder&recordId=${world.so2.id}`)).files ?? []) as Json[]).find((file) => file.originalName === FILES.wrong.name)
      await answerOf(page, 'POST', /^\/files\/[^/]+\/remove$/, async () => {
        await menu(FILES.wrong.name, FV('tiles.menu.remove'))
        await flow.stepUp(page, owner.person, 3_000)
      })
      await seen(page.getByText(FV('tiles.removedToast', { count: 1 })).first(), 30_000)
      await expect(card(page, FILES.wrong.name)).toHaveCount(0, { timeout: 60_000 })
      const fold = files.locator('details.fw-ft-removed')
      await seen(fold, 60_000)
      await fold.locator('summary').click()
      const putBack = fold.getByRole('button', { name: FV('tiles.putBackOf', { name: FILES.wrong.name }), exact: true })
      await answerOf(page, 'POST', /^\/files\/[^/]+\/put-back$/, async () => {
        await press(putBack, 30_000)
        await flow.stepUp(page, owner.person, 3_000)
      })
      await flow.settle()
      await openFiles(owner)
      await seen(card(page, FILES.wrong.name), 60_000)
      expect((await removedOf())?.status, 'put back').toBe('AVAILABLE')
      await card(page, FILES.wrong.name).getByRole('checkbox', { name: FV('select.one', { name: FILES.wrong.name }), exact: true }).check()
      await answerOf(page, 'POST', /^\/files\/[^/]+\/remove$/, async () => {
        await press(files.getByRole('button', { name: FV('tiles.bulkRemove', { count: 1 }), exact: true }))
        await flow.stepUp(page, owner.person, 3_000)
      })
      await flow.settle()
      await openFiles(owner)
      await seen(card(page, FILES.spec.name), 60_000) // the list is drawn (not its loading rows) before "gone" is read
      await expect(card(page, FILES.wrong.name)).toHaveCount(0, { timeout: 60_000 })
      await seen(files.locator('details.fw-ft-removed'), 30_000)
      expect((await removedOf())?.status ?? 'REMOVED', 'removed again (the bytes kept: it can come back)').not.toBe('AVAILABLE')
      await flow.shot(page, 'files-removed')

      // ── Sales reads the rows; a priced ask (made by the API, asked of Finance, who sees prices) is counted, never named ──
      byApi('the priced ask of step 16 (asked of Finance, who sees prices): its words never reach Sales')
      const finance = await flow.person('finance')
      await flow.write(page, 'POST', `/sales/orders/${world.so2.id}/file-asks`, { words: FILES_WORDS.priced, fileKind: 'DOCUMENT', target: { type: 'SALES_ORDER' }, who: { kind: 'PERSON', userId: finance.id }, dueOn: day(5), priced: true }, 201)
      await flow.settle()
      await openFiles(sales)
      const salesAsks = sales.page.locator('#asks')
      await seen(salesAsks, 60_000)
      await expect(salesAsks).toContainText(FA('band.counted.priced', { count: 1 }), { timeout: 60_000 })
      await expect(sales.page.getByText(FILES_WORDS.priced)).toHaveCount(0)
      await expectNothingOf(sales.page, BRAND_BETA, world.betaNumbers, "A's Files tab (sales)")
      await flow.shot(sales.page, 'files-sales')

      // ── Read-only reads: no Add files, no drop line, no Ask for a file…, a tile's ⋯ without Rename… (Versions… only) ──
      const reader = await flow.desk('reader')
      await openFiles(reader)
      await expect(reader.page.getByRole('button', { name: FV('tiles.add'), exact: true })).toHaveCount(0)
      await expect(reader.page.getByRole('group', { name: FV('tiles.dropLabel'), exact: true })).toHaveCount(0)
      await expect(reader.page.getByRole('button', { name: FA('band.ask'), exact: true })).toHaveCount(0)
      const readCard = card(reader.page, FILES.spec.name)
      await seen(readCard, 60_000)
      const more = readCard.getByRole('button', { name: FV('acts.menu.label', { name: FILES.spec.name }), exact: true })
      if ((await more.count()) === 0) notHere('Read-only: the spec card has no ⋯ (nothing it may open from there)')
      else {
        await more.click()
        await seen(reader.page.getByRole('menuitem', { name: startsWith(FV('tiles.menu.versions')) }), 30_000)
        await expect(reader.page.getByRole('menuitem', { name: startsWith(FV('tiles.menu.rename')) })).toHaveCount(0)
        await expect(reader.page.getByRole('menuitem', { name: startsWith(FV('tiles.menu.remove')) })).toHaveCount(0)
        await reader.page.keyboard.press('Escape')
      }
      await flow.shot(reader.page, 'files-reader')
    })
    // ---- end F-OF T.2

    // ---- F-CM T.3 (customer MONEY tab, 15-steps T.3; Z5, Z12, Z18): the customer's Money tab at the end, on P1 (Brand Alpha) ----
    await flow.step('17 · the customer’s Money tab: Finance reads the answer; the money order is a row of To collect (owr-s2-32: one row per order in work) that opens ITS Money tab; there More › Move due day… under the balance’s name, one day later with a reason → the step shows the new day with no reload; ?tab=money#credit brings Credit & terms into view; Sales reads no amount and finds no money act; Read-only finds no act', async () => {
      // Step 14's world (th9-money-world.ts, made once there): T-TH9-MONEY-0001's balance before shipping is open, its day moved once.
      const customer = await flow.seedId('party:P1')
      const finance = await flow.desk('finance')
      const { page } = finance
      const found = await flow.read(page, `/sales/orders?q=${encodeURIComponent(MONEY_WORDS.moneyRef)}`)
      const listed = (found.orders ?? found.items ?? []) as Json[]
      const order = listed.find((entry) => entry.customerRef === MONEY_WORDS.moneyRef) ?? (listed.length === 1 ? listed[0] : undefined)
      expect(order, `step 14's money order (${MONEY_WORDS.moneyRef})`).toBeDefined()
      const balanceOf = async (): Promise<Json | undefined> => ((await scheduleOf(flow, order!.id as string)).steps as Json[]).find((entry) => entry.kind === 'BEFORE_SHIPPING' && entry.status !== 'CANCELLED' && entry.depositRequestId)
      const now = await balanceOf()
      expect(now, 'its balance before shipping, open with its request').toBeDefined()
      await finance.go(`/sales/customers/${customer}?tab=money`)
      // owr-s2-32 / -39b (the design face; prototype rec.js:223): the tab's answer is ONE band line "Orders in work: … Delivered: …"
      // (.fw-cm-ans), never a "nothing" sentence (F1, S2's local run of th9: it waited for the older face's .fw-om-head).
      const tab = page.locator('.fw-cm')
      const answer = tab.locator('.fw-cm-ans').first()
      await seen(answer, 60_000)
      await expect(answer).toContainText(CMW('cm.answer.inWork'))
      // cm-fx3: the balance's request is an OPEN item of this customer in the page's company — said first, by the API.
      const requestId = now!.depositRequestId as string
      const open = await flow.read(page, `/payments/open-items?companyId=${encodeURIComponent(flow.companyId)}&partyId=${encodeURIComponent(customer)}`)
      expect(((open.items ?? []) as Json[]).map((item) => item.id), `the balance's request ${requestId} is an open item of P1 in the page's company`).toContain(requestId)
      // owr-s2-32 step 5c (C-O10c; prototype rec.js:225): To collect is ONE row per order in work — its number and one small line of its
      // payment steps — and the row OPENS that order's Money tab, where the design draws the payment acts (Move due day… moved there).
      const collect = page.locator('#collect')
      await seen(collect, 60_000)
      await expect(collect.locator('[aria-busy="true"]'), 'To collect has read its rows').toHaveCount(0, { timeout: 60_000 })
      const row = page.locator(`#cm-Order-${order!.id as string}`)
      const moreRows = collect.getByRole('button', { name: /^Show \d+ more rows?$/ })
      await expect(row.or(moreRows).first(), 'the row, or the door to the rows past the first ones').toBeVisible({ timeout: 60_000 })
      if ((await row.count()) === 0 && (await moreRows.count()) > 0) await press(moreRows)
      await expect(row, `the money order ${order!.number as string} is a row of To collect`).toBeVisible({ timeout: 60_000 })
      await expect(row).toContainText(order!.number as string)
      await flow.shot(page, 'customer-money-collect')
      await press(row.locator('.fw-cm-olink'))
      await expect(page).toHaveURL(new RegExp(`/sales/orders/${escape(order!.id as string)}\\?tab=money`), { timeout: 60_000 })
      // On the order's Money tab (owr-s2-37a / -39a): the step's other acts are lines of the tab's ONE More, under the step's name.
      const stepRow = page.locator(`#about-DepositRequest-${requestId}`)
      await seen(stepRow, 60_000)
      const later = nextDay(now!.dueDate as string)
      await expect(stepRow).toContainText(dayWords(now!.dueDate as string))
      const stepName = (await stepRow.locator('.fw-om-payrow-t b').first().innerText()).trim()
      await press(page.getByRole('button', { name: FLOW('owr.money.more'), exact: true }).first())
      await press(page.locator('.nds-menu-heading').filter({ hasText: new RegExp(`^${escape(stepName)}$`) }).locator('xpath=following-sibling::*[@role="menuitem"]').filter({ hasText: OD('moneyTab.plan.act.MOVE_DUE') }).first())
      const moveBox = dialog(page)
      await expect(moveBox).toContainText(lead(OD('moneyTab.hand.MOVE_DUE.title')), { timeout: 60_000 })
      await pickDate(moveBox, OD('moneyTab.hand.field.day'), later)
      await moveBox.getByRole('textbox', { name: startsWith(OD('moneyTab.hand.reason')) }).fill(MOVE_REASON)
      await answerOf(page, 'POST', /^\/sales\/orders\/[^/]+\/money-plan$/, () => press(moveBox.getByRole('button', { name: startsWith(OD('moneyTab.hand.MOVE_DUE.go')) })))
      await flow.settle()
      // No reload: the tab reads its money again by itself.
      await expect(stepRow).toContainText(dayWords(later), { timeout: 60_000 })
      const moved = (await balanceOf())
      expect(moved, 'the balance moved by hand from the customer’s tab').toMatchObject({ dueDate: later, byHand: { act: 'MOVE_DUE' } })
      await flow.shot(page, 'customer-money-moved')

      // The address #credit lands: Credit & terms comes into view.
      await finance.go(`/sales/customers/${customer}?tab=money#credit`)
      await expect(page.locator('#credit')).toBeInViewport({ timeout: 60_000 })
      await flow.shot(page, 'customer-money-credit')

      // The money wall: Sales holds none of prices, receivables or credit, so the Money tab is not offered at all — its address lands on
      // the Work tab with the ONE line that says why (F-CM-104 cm.note.noTab; F1, S2's local run of th9: it waited for the tab's answer).
      // No amount, no money act, no Price check, no Margin; nothing of Brand Beta.
      const acts = [OD('deposit.record'), OD('moneyTab.plan.act.send'), FIN('recordPay.title'), `${FIN('recordPay.title')} ›`, CMW('tab.changeLimit'), CMW('cm.credit.set'), CMW('cm.chase.statement')]
      await sales.go(`/sales/customers/${customer}?tab=money`)
      await seen(sales.page.getByText(CMW('cm.note.noTab'), { exact: true }), 60_000)
      await expect(sales.page.locator('.fw-cm')).toHaveCount(0)
      const salesPage = sales.page.locator('main')
      await expect(salesPage).not.toContainText('€')
      for (const name of acts) await expect(salesPage.getByRole('button', { name, exact: true }), name).toHaveCount(0)
      await expect(salesPage.locator('#price-check')).toHaveCount(0)
      await expect(salesPage.locator('#margin')).toHaveCount(0)
      await expectNothingOf(sales.page, BRAND_BETA, world.betaNumbers, "A's customer Money tab")
      await flow.shot(sales.page, 'customer-money-sales')

      // Read-only reads the whole tab and finds no act.
      const reader = await flow.desk('reader')
      await reader.go(`/sales/customers/${customer}?tab=money`)
      // Its role decides whether the tab is offered (F-CM-104: prices, receivables or credit): either the tab draws, or the Work tab
      // with the line that says why — in both, no money act and no amount.
      const readNote = reader.page.getByText(CMW('cm.note.noTab'), { exact: true })
      const readAnswer = reader.page.locator('.fw-cm .fw-cm-ans')
      await expect(readNote.or(readAnswer).first()).toBeVisible({ timeout: 60_000 })
      const readTab = (await readNote.count()) > 0 ? reader.page.locator('main') : reader.page.locator('.fw-cm')
      for (const name of [...acts, OD('moneyTab.plan.act.MOVE_DUE'), OD('moneyTab.plan.act.waive')]) await expect(readTab.getByRole('button', { name, exact: true }), name).toHaveCount(0)
      await expect(readTab).not.toContainText('€')
      await flow.shot(reader.page, 'customer-money-read-only')
    })
    // ---- end F-CM T.3
  },
})
