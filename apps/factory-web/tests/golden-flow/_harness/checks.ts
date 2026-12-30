import { expect, test } from '@playwright/test'
import pg from 'pg'
import type { Capture, Flow } from './flow'
import { inPart, PLAN_STAGES } from './stages'

/**
 * The end checks of the browser golden flow (PLAN §4.7), read from the run's own database (the stack's throwaway one,
 * as its owner: reads only) and from what every browser context asked the API:
 *
 *   audit     every write a screen made (a 2xx POST/PUT/PATCH/DELETE through the web's API proxy) left at least one
 *             AuditLog row with its request id; the few unsafe calls that write nothing are listed with their reason
 *   ledger    the stock ledger reconciles: no stock key below zero at any location; every move of the run that changes
 *             the site's stock value has exactly one valuation of the same quantity and sign; every hide of the run's
 *             receipts holds what came in less what went out
 *   numbers   DDT and invoice numbers have no gap: each fiscal series the run used gave exactly the numbers from its
 *             next value at the start to its next value now, each on a document of that number, and the series as a
 *             whole has no hole
 *   floor     no answer to a floor context carries a cost, margin or price field
 *   links     no answer to a supplier's link carries a price, cost, margin, amount or total; the customer's link answers
 *             carry no cost or margin, and the prices they carry are of the customer's own documents (every party named
 *             in them is the customer)
 *   worker    nothing waits in the outbox; no worker handler failed its last try
 */

type Json = Record<string, any>

/**
 * Of a run in parts (`--part 2/3`) the plan's road moves stock, issues DDT and invoices, works on the tablets and opens the links: that a run did each of
 * these, so that no check below passes on nothing, is asked where the road is. Every check itself runs in every part, on all that part did.
 */
const WITH_ROAD = inPart(process.env.FACTORY_BGF_PART || undefined, PLAN_STAGES[0])
const FISCAL_KINDS = ['DDT', 'INVOICE', 'DEPOSIT_INVOICE', 'CREDIT_NOTE']

/**
 * owr-s1-29 (END RUN 6, the lead's pick A): a presigned address goes through the gateway (platform/files/store.ts presignDownload →
 * platform/gateway/gateway.ts call): it writes the gateway's call ledger and the account's health, never a command's rows. The ledger IS
 * the record of an outside call; the AuditLog is for commands. The same exact words for every presign below.
 */
const PRESIGN_WRITES = "writes only the gateway's call ledger (one IntegrationCall row per presigned address) and the store account's lastOkAt (at most once a minute): a presign is no command, the ledger is its record"

/** Unsafe calls that write nothing by design (no command, so no audit row), each with its reason. */
const NOT_WRITES: readonly { readonly path: RegExp; readonly when?: (capture: Capture) => boolean; readonly why: string }[] = [
  { path: /^\/local-files\?/, why: 'the bytes of a presigned upload go to the local file store (the FAKE R2), not a command' },
  { path: /^\/auth\/office\/sign-out$/, why: 'signing out ends the session cookie' },
  { path: /^\/auth\/office\/sign-in$/, when: (capture) => (capture.body as Record<string, unknown> | undefined)?.status === 'totp_required', why: 'the password step of the sign-in asks for the code and writes nothing' },
  { path: /^\/shipping\/shipments\/[0-9a-f-]+\/ddt\/preview(\/pdf)?$/, why: 'the DDT as it would be (the SAMPLE draft): nothing stored, no number used' },
  { path: /^\/compliance\/certificates\/gate$/, why: 'a question to the certificate gate (the lapse check on a chosen day): it answers, it writes nothing' },
  { path: /^\/duplicates\/(parties|materials)\/check$/, why: 'a question to the duplicate check while a record is typed (the records it looks like): it answers, it writes nothing' },
  { path: /^\/parties\/new-customer\/look$/, why: 'a question while a new brand is typed (New brand: a customer with a name like it, an address that is a login already): it answers, it writes nothing' },
  { path: /^\/threads\/unread$/, why: "the new-message counts of a page of records (B-TH-027: a read in a POST, its records in the body): it answers, it writes nothing" },
  // owr-s2-preview (END RUN 8): proved by apps/factory-api/src/modules/sales/orders/money-plan-acts.pg.vitest.test.ts "END RUN 8 — the money
  // plan's preview writes NOTHING" (rows, versions and times kept; no audit row, event or deposit page).
  { path: /^\/sales\/orders\/[0-9a-f-]+\/money-plan\/preview$/, why: "a money plan change as it would be (money-plan.ts previewMoneyPlan: reads only, no command): before → after or the refusal in words, nothing written" },
  // ---- End check (fix-browser-1): the threads stages' questions, which run in the full flow for the first time
  { path: /^\/threads\/[A-Za-z]+\/[0-9a-f-]+\/emails\/check$/, why: 'the send check of a mail from a record (platform/email-out/mis-send/check.ts): read only, nothing written, nothing sent' },
  { path: /^\/fields\/rows\/[A-Z_]+$/, why: 'the custom values of a page of rows (B-TH-245: a read in a POST, its row ids in the body)' },
  {
    path: /^\/templates\/mail\/events\/[a-z_.]+\/fill$/,
    // Only the office's tick on a drafted language not read yet is recorded (templates.useUnreadText): its answer says read: false.
    when: (capture) => (capture.body as Record<string, unknown> | undefined)?.read !== false,
    why: "a mail's starting words for a record, filled for the composer: nothing is sent or stored",
  },
  {
    path: /^\/views\/bulk\/apply$/,
    // A row refused (e.g. stale: another change came first, TH-4's cell edit) runs no command; a row saved is audited and counted.
    when: (capture) => {
      const results = ((capture.body as Record<string, unknown> | undefined)?.results ?? []) as { ok: boolean }[]
      return results.length > 0 && results.every((row) => !row.ok)
    },
    why: 'a bulk or cell edit whose every row was refused (platform/views/bulk/bulk.ts): no command ran, nothing written',
  },
  // ---- end fix-browser-1
  {
    path: /^\/floor\/device\/state$/,
    // A report whose answer was not read (the page moved on) is bookkeeping too unless it said the app was updated.
    when: (capture) => (capture.body as Record<string, unknown> | undefined)?.appUpdated !== true,
    why: "the tablet's own state report (app version, battery, queue count): bookkeeping written without an audit row by design (a new app version is audited)",
  },
  // ---- End check (fx-6): the batch picture reads (factory-api modules/product/images/small-pictures.ts; B-SA-074 adds the work orders' one)
  // B-CQ-030 (cq W3): + the portal orders' and drafts' one (`/sales/order-requests/pictures`, Quotes & incoming's "Customer is writing").
  { path: /^\/(sales\/(orders|quotes|inquiries|order-requests)|production\/work-orders)\/pictures$/, why: `the small pictures of a page of records (a read in a POST, its record ids in the body; small-pictures.ts smallAddresses): ${PRESIGN_WRITES}` },
  // ---- end fx-6
  // ---- owb-pd-f6: the product list's batch look read (its picture column reads it in every view since owb-pd4, StylesPage.tsx)
  { path: /^\/product\/pictures\/looks$/, why: "each product's main picture, picture count and colourways (modules/product/images/gallery.ts galleryLooks, a read in a POST, ≤ 60 style ids in the body): it answers, it writes nothing" },
  // ---- op-fx4: the order page's questions (th9-order-page runs them in the full flow for the first time)
  { path: /^\/sales\/orders\/[0-9a-f-]+\/amendments\/preview$/, why: "what an amendment would change and what each work order would do (modules/sales/orders/amend.ts previewAmendment): it answers, it writes nothing" },
  { path: /^\/shipping\/shipments\/elsewhere\/preview$/, why: 'what recording a shipment made elsewhere would say now (modules/shipping/elsewhere/elsewhere.ts previewElsewhere): nothing written' },
  { path: /^\/sales\/orders\/[0-9a-f-]+\/files\/previews$/, why: `the order's file cards' previews (B-OP-050, a read in a POST, its file ids in the body; order-files-previews.ts): ${PRESIGN_WRITES}` },
  // ---- end op-fx4
  // ---- owr-s1-29 (END RUN 6: th9-order-page and th7-files run them in the full flow; each path read, the lead's pick A)
  { path: /^\/production\/notes\/check$/, why: 'what "Note to N" / "Ask the supervisor" would do, read before Send (B-PR-43a, modules/production/notes/check.ts: only reads; notes.pg.vitest.test.ts:138 counts the messages before and after): a read, nothing written' },
  { path: /^\/(portal\/)?chat\/thumbnails$/, why: `the small previews of a chat's pictures (owr-s1-3, platform/threads/chat/thumbnails.ts; a read in a POST, its file ids in the body): ${PRESIGN_WRITES}` },
  // ---- end owr-s1-29
  // ---- N15 (owner round 2026-12-17, Session 3, #3260): "not read yet" marks — opening an order or a Sent order marks it seen; a row may
  // be marked seen or unread by hand, one or many, in the office and in the portal (modules/sales/orders/seen.ts: bookkeeping, not a
  // command; order-page.pg.vitest.test.ts:117-124 proves no audit row and no event).
  {
    path: /^\/(sales\/(orders|order-requests)|portal\/(sales-orders|order-requests))\/([0-9a-f-]+\/)?(seen|unread)(-many)?$/,
    why: "the person's own \"not read yet\" mark (opened, or marked seen / unread by hand): bookkeeping written without an audit row by design (seen.ts: nobody reads what another person has seen; an audit row per page view would flood the audit)",
  },
  // ---- end N15
  { path: /^\/sales\/order-requests\/[0-9a-f-]+\/confirm\/look$/, why: "everything the Confirm would ask, before the press (modules/sales/confirm/look.ts): the Confirm's own steps in a transaction that is always rolled back" },
  { path: /^\/floor\/badge-check$/, why: 'whether this badge chooses its first PIN now (platform/auth/floor/first-pin.ts badgeCheck): it only reads the badge; the choice itself is audited' },
  {
    path: /^\/shipping\/packing\/[0-9a-f-]+\/papers$/,
    when: (capture) => (capture.asked as { labels?: boolean } | null | undefined)?.labels === false,
    why: 'the delivery note as a PDF to print, when the label printer took the box labels already (modules/shipping/finish/papers.ts): a stored paper read; with the box labels in it they are marked as printed, and that has its audit row',
  },
  {
    path: /^\/quality\/queue\/scan$/,
    when: (capture) => (capture.body as { started?: boolean } | undefined)?.started === false,
    why: 'a label scanned at the inspection bench that leads to an inspection already open (modules/quality/queue/scan.ts startFromScan): it answers which one; an inspection it OPENS (201, started) is audited',
  },
  {
    path: /^\/shell\/undo-keep$/,
    why: 'a person is at the message with "Undo" (platform/shell/undo-keep.ts): what their own act set going waits a little longer in the queue; nothing is written in the database, and the act itself has its audit rows',
  },
  {
    path: /^\/invoicing\/presses\/check$/,
    why: "the invoice these goods would make, looked at before the press (modules/invoicing/presses/check.ts): made by the press's own code and taken away with the transaction, nothing is kept",
  },
]
/** The message of "send it now" (its writer's open page, when the ten seconds are over); null: another door. */
const waitOf = (capture: Capture): string | null => /^(?:\/portal)?\/threads\/waiting\/([0-9a-f-]{36})\/send$/.exec(capture.path)?.[1] ?? null
/** The messages that a page says stood on its reader's screen (POST /threads/<type>/<id>/read). */
const onScreenOf = (capture: Capture): readonly string[] =>
  /^\/threads\/[^/]+\/[0-9a-f-]{36}\/read$/.test(capture.path) ? ((capture.asked as { onScreen?: readonly string[] } | null | undefined)?.onScreen ?? []) : []
const notAWrite = (capture: Capture) => NOT_WRITES.some((rule) => rule.path.test(capture.path) && (!rule.when || rule.when(capture)))

async function query<T = Json>(flow: Flow, sql: string, values: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: flow.adminUrl })
  await client.connect()
  try {
    return (await client.query(sql, values)).rows as T[]
  } finally {
    await client.end()
  }
}

/** Every key path of a JSON value whose last key matches `pattern`. */
export function keyPaths(value: unknown, pattern: RegExp, at = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => keyPaths(item, pattern, `${at}[${index}]`))
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Json).flatMap(([key, item]) => [...(pattern.test(key) ? [`${at}.${key}`] : []), ...keyPaths(item, pattern, `${at}.${key}`)])
}

/** Every party id a JSON value names (`partyId` fields and `party: { id }` objects). */
function partiesNamed(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(partiesNamed)
  if (!value || typeof value !== 'object') return []
  const entries = Object.entries(value as Json)
  return entries.flatMap(([key, item]) => [
    ...(key === 'partyId' && typeof item === 'string' ? [item] : []),
    ...(key === 'party' && item && typeof item === 'object' && typeof (item as Json).id === 'string' ? [(item as Json).id as string] : []),
    ...partiesNamed(item),
  ])
}

const describe = (capture: Capture) => `${capture.stage} ${capture.context}: ${capture.method} ${capture.path}`

export const endChecks = {
  /** Before the first stage: where each fiscal series stands. */
  async before(flow: Flow): Promise<void> {
    if (flow.state.numberingAtStart) return
    const series = await query(flow, `SELECT id, kind::text AS kind, code, "nextValue" AS next FROM "NumberSeries" WHERE kind::text = ANY($1)`, [FISCAL_KINDS])
    flow.state.numberingAtStart = Object.fromEntries(series.map((row) => [row.id, row.next]))
  },

  /** Every check says what it found (soft): one red never hides the next one. */
  async after(flow: Flow): Promise<void> {
    await flow.settle()

    await test.step('audit: every write a screen made left its audit rows', async () => {
      const writes = flow.captures.filter((capture) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(capture.method) && capture.status >= 200 && capture.status < 300)
      const counted = writes.filter((capture) => !notAWrite(capture))
      const ids = counted.map((capture) => capture.requestId).filter((id): id is string => Boolean(id))
      const audited = new Set((await query<{ requestId: string }>(flow, 'SELECT DISTINCT "requestId" FROM "AuditLog" WHERE "requestId" = ANY($1)', [ids])).map((row) => row.requestId))
      // A repeat of a write (same Idempotency-Key) answers from the first one's receipt: its audit rows are the first's.
      const auditedKeys = new Set(counted.filter((capture) => capture.idempotencyKey && capture.requestId && audited.has(capture.requestId)).map((capture) => capture.idempotencyKey))
      const without = counted.filter((capture) => !(capture.requestId && audited.has(capture.requestId)) && !(capture.idempotencyKey && auditedKeys.has(capture.idempotencyKey)))
      // A chat message that waited its ten seconds is sent by the writer's open page or by the worker, whoever is first; the second finds it settled and writes
      // nothing. Such a press counts only when the history has the end of that very message, written by the other one.
      const waitIds = without.flatMap((capture) => waitOf(capture) ?? [])
      const settled = new Set(
        (await query<{ id: string }>(flow, `SELECT DISTINCT "recordId"::text AS id FROM "AuditLog" WHERE "recordType" = 'ChatWait' AND "recordId"::text = ANY($1) AND after ->> 'state' IN ('SENT', 'FAILED')`, [waitIds])).map((row) => row.id),
      )
      // Messages that name the reader and stood on their screen are told once more when a notice comes within the minute (it may be made only then). With nothing
      // left to end, that writes nothing. It counts only when this very page told of the same messages before, and that is in the history.
      const heard = counted.filter((capture) => onScreenOf(capture).length > 0 && capture.requestId && audited.has(capture.requestId))
      const toldBefore = (capture: Capture): boolean => {
        const seen = onScreenOf(capture)
        return seen.length > 0 && heard.some((first) => first.context === capture.context && first.path === capture.path && seen.every((id) => onScreenOf(first).includes(id)))
      }
      const unaudited = without.filter((capture) => !settled.has(waitOf(capture) ?? '') && !toldBefore(capture)).map(describe)
      test.info().annotations.push({ type: 'audit', description: `${counted.length} writes through the screens, ${counted.length - unaudited.length} audited; ${writes.length - counted.length} that write nothing by design (uploads to the file store, the sign-in’s password step, the DDT preview, the gate’s lapse check, the duplicate check, the threads’ unread counts, the tablets’ state reports, the product list’s picture looks) not counted` })
      expect.soft(writes.length, 'the screens made writes').toBeGreaterThan(0)
      expect.soft(unaudited, 'writes without an audit row').toEqual([])
    })

    await test.step('ledger: the stock ledger reconciles', async () => {
      const negative = await query(
        flow,
        `WITH flows AS (
           SELECT "tenantId", "siteId", "toLocationId" AS location, "itemId", "itemColourId", "lotId", "hideId", "baseQuantity" AS q FROM "StockMove" WHERE "toLocationId" IS NOT NULL
           UNION ALL
           SELECT "tenantId", "siteId", "fromLocationId", "itemId", "itemColourId", "lotId", "hideId", -"baseQuantity" FROM "StockMove" WHERE "fromLocationId" IS NOT NULL)
         SELECT location, "itemId", "lotId", "hideId", sum(q)::text AS balance FROM flows GROUP BY 1, 2, 3, 4, "tenantId", "siteId", "itemColourId" HAVING sum(q) < 0`,
      )
      expect.soft(negative, 'stock keys below zero').toEqual([])
      const moves = await query(
        flow,
        `SELECT m.id, m.reason::text AS reason, m."baseQuantity"::text AS quantity, (m."toLocationId" IS NOT NULL) AS inward,
                count(v.id)::int AS valuations, coalesce(sum(v.quantity), 0)::text AS valued
           FROM "StockMove" m LEFT JOIN "StockValuation" v ON v."moveId" = m.id AND v."tenantId" = m."tenantId"
          WHERE m."createdAt" >= $1 AND m."createdAt" <= now() AND ((m."fromLocationId" IS NULL) <> (m."toLocationId" IS NULL))
          GROUP BY m.id`,
        // The run's: made since the flow began and not after now (the base seed dates its own story ahead).
        [flow.startedAt],
      )
      const unvalued = moves.filter((move) => move.valuations !== 1 || Math.abs(Number(move.valued)) !== Number(move.quantity) || Math.sign(Number(move.valued)) !== (move.inward ? 1 : -1))
      if (WITH_ROAD) expect.soft(moves.length, 'the run moved stock').toBeGreaterThan(0)
      expect.soft(unvalued.map((move) => `${move.reason} ${move.id}: ${move.valuations} valuation(s), ${move.valued} for ${move.inward ? '+' : '-'}${move.quantity}`), 'moves without their one valuation').toEqual([])
      const hides = await query(
        flow,
        `SELECT h.code, h.state::text AS state, h.area::text AS area,
                coalesce((SELECT sum(CASE WHEN m."toLocationId" IS NOT NULL AND m."fromLocationId" IS NULL THEN m."baseQuantity" WHEN m."fromLocationId" IS NOT NULL AND m."toLocationId" IS NULL THEN -m."baseQuantity" ELSE 0 END) FROM "StockMove" m WHERE m."hideId" = h.id), 0)::text AS onhand
           FROM "Hide" h WHERE h."createdAt" >= $1 AND h."createdAt" <= now()`,
        [flow.startedAt],
      )
      const wrong = hides.filter((hide) => (hide.state === 'CONSUMED' ? Number(hide.onhand) !== 0 : Number(hide.onhand) < 0 || Number(hide.onhand) > Number(hide.area)))
      test.info().annotations.push({ type: 'ledger', description: `${moves.length} value-changing moves of the run, each valued once; ${hides.length} hides of the run reconcile` })
      expect.soft(wrong.map((hide) => `${hide.code} ${hide.state}: on hand ${hide.onhand} of ${hide.area}`), 'hides whose ledger does not add up').toEqual([])
    })

    await test.step('numbers: DDT and invoice numbers have no gap', async () => {
      const start = flow.state.numberingAtStart as Record<string, number>
      const series = await query(flow, `SELECT id, kind::text AS kind, code, "nextValue" AS next, "startValue" AS first FROM "NumberSeries" WHERE kind::text = ANY($1)`, [FISCAL_KINDS])
      const problems: string[] = []
      const used: string[] = []
      for (const row of series) {
        const allocations = await query(flow, `SELECT value, formatted, "recordType" AS type, "recordId" AS record FROM "NumberAllocation" WHERE "seriesId" = $1 ORDER BY value`, [row.id])
        const values = allocations.map((entry) => entry.value as number)
        for (let index = 1; index < values.length; index++) if (values[index] !== values[index - 1] + 1) problems.push(`${row.kind} ${row.code}: ${values[index - 1]} then ${values[index]}`)
        // The run's numbers: from the series' next value when the flow began (the seed dates its own documents ahead).
        const from = start[row.id] ?? row.first
        const ours = allocations.filter((entry) => (entry.value as number) >= from)
        const expected = Array.from({ length: row.next - from }, (_, index) => from + index)
        if (JSON.stringify(ours.map((entry) => entry.value)) !== JSON.stringify(expected)) problems.push(`${row.kind} ${row.code}: the run took ${ours.map((entry) => entry.value).join(', ') || 'nothing'}, the series moved ${from} → ${row.next}`)
        for (const entry of ours) {
          const table = entry.type === 'Ddt' ? '"Ddt"' : entry.type === 'Invoice' ? '"Invoice"' : null
          if (!table) continue
          const [found] = await query(flow, `SELECT number FROM ${table} WHERE id = $1`, [entry.record])
          if (found?.number !== entry.formatted) problems.push(`${row.kind} ${entry.formatted}: the ${entry.type} carries ${found?.number ?? 'nothing'}`)
        }
        if (ours.length > 0) used.push(`${row.kind} ${ours.map((entry) => entry.formatted).join(', ')}`)
      }
      test.info().annotations.push({ type: 'numbers', description: used.join('; ') || 'no fiscal number taken' })
      if (WITH_ROAD) expect.soft(used.length, 'the run issued fiscal documents').toBeGreaterThan(0)
      expect.soft(problems, 'gaps in the fiscal series').toEqual([])
    })

    await test.step('floor: no cost, margin or price in what a tablet reads', async () => {
      const floor = flow.captures.filter((capture) => capture.kind === 'floor' && capture.body !== undefined)
      const found = floor.flatMap((capture) => keyPaths(capture.body, /cost|margin|price/i).map((path) => `${describe(capture)} ${path}`))
      test.info().annotations.push({ type: 'floor', description: `${floor.length} floor answers read, none with a cost, margin or price field` })
      if (WITH_ROAD) expect.soft(floor.length, 'the tablets read answers').toBeGreaterThan(0)
      expect.soft(found, 'cost, margin or price fields on the floor').toEqual([])
    })

    await test.step("links: prices only on the party's own document", async () => {
      const links = flow.captures.filter((capture) => capture.kind === 'link' && capture.body !== undefined)
      const supplier = links.filter((capture) => capture.context.startsWith('link-supplier'))
      const customer = links.filter((capture) => capture.context.startsWith('link-customer'))
      const supplierPrices = supplier.flatMap((capture) => keyPaths(capture.body, /price|cost|margin|amount|total/i).map((path) => `${describe(capture)} ${path}`))
      const customerCosts = customer.flatMap((capture) => keyPaths(capture.body, /cost|margin/i).map((path) => `${describe(capture)} ${path}`))
      const own = flow.state.party?.id as string | undefined
      const others = customer.flatMap((capture) =>
        keyPaths(capture.body, /price|amount|total/i).length === 0 ? [] : partiesNamed(capture.body).filter((party) => party !== own).map((party) => `${describe(capture)} names party ${party}`),
      )
      test.info().annotations.push({ type: 'links', description: `${supplier.length} supplier and ${customer.length} customer link answers read` })
      if (WITH_ROAD) expect.soft(supplier.length + customer.length, 'the links were read').toBeGreaterThan(0)
      expect.soft(supplierPrices, 'prices on the supplier’s link').toEqual([])
      expect.soft(customerCosts, 'costs or margins on the customer’s links').toEqual([])
      expect.soft(others, 'another party’s document on the customer’s links').toEqual([])
    })

    await test.step('worker: nothing waits, nothing failed', async () => {
      const waiting = await query(flow, `SELECT type FROM "OutboxEvent" WHERE status <> 'PUBLISHED'`)
      expect.soft(waiting.map((row) => row.type), 'events not published').toEqual([])
      const worker = await flow.control<{ failures: string[]; retried: string[] }>('GET', '/worker')
      if (worker.retried.length > 0) test.info().annotations.push({ type: 'worker', description: `retried: ${worker.retried.join(' | ')}` })
      expect.soft(worker.failures, 'handlers that failed their last try').toEqual([])
    })

    if (flow.problems.length > 0) test.info().annotations.push({ type: 'page errors', description: flow.problems.join(' | ') })
  },
}
