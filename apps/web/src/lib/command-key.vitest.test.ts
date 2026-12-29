/**
 * The Idempotency-Key lifecycle the web runs against the API's durable command receipts
 * (`apps/api/src/lib/command-idempotency.ts`): one key per intent, kept while the outcome is
 * unknown, dropped once a response settles it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  CommandKey,
  IDEMPOTENCY_KEY_HEADER,
  REUSED_ERROR,
  RUNNING_ERROR_PREFIX,
  commandConflict,
  commandConflictMessage,
  commandKeyFor,
  keepsKey,
  sendCommand,
} from './command-key'

const RUNNING_BODY = { error: 'The same request is still running. Wait for its result before sending it again.' }
const REUSED_BODY = { error: 'This Idempotency-Key was already used for a different request.' }

/** Keys k1, k2, … in minting order, so a test can say exactly which key went out. */
function counter() {
  let n = 0
  return () => `k${++n}`
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('commandConflict', () => {
  it('reads the idempotency layer’s 409 and 422 by their words, not by status alone', () => {
    expect(commandConflict(409, RUNNING_BODY)).toBe('running')
    expect(commandConflict(422, REUSED_BODY)).toBe('reused')
    // A route's own 409s are answers from the command itself, not the key layer.
    expect(commandConflict(409, { error: 'Wizard is already submitted.' })).toBeNull()
    expect(commandConflict(409, { error: 'GALE-JACKET is itself a child — pick a top-level parent' })).toBeNull()
    expect(commandConflict(422, { error: 'Unprocessable' })).toBeNull()
    expect(commandConflict(200, RUNNING_BODY)).toBeNull()
    expect(commandConflict(409, null)).toBeNull()
  })

  it('keeps the key only while the command may still be running or may have run unseen', () => {
    expect(keepsKey(409, RUNNING_BODY)).toBe(true)
    expect(keepsKey(502, null)).toBe(true)
    expect(keepsKey(503, null)).toBe(true)
    expect(keepsKey(504, null)).toBe(true)
    expect(keepsKey(200, {})).toBe(false)
    expect(keepsKey(201, {})).toBe(false)
    expect(keepsKey(422, REUSED_BODY)).toBe(false)
    expect(keepsKey(409, { error: 'Wizard is already submitted.' })).toBe(false)
    expect(keepsKey(400, { error: 'productId required' })).toBe(false)
    expect(keepsKey(500, { error: 'boom' })).toBe(false)
    expect(keepsKey(500, null)).toBe(true) // next start's proxy: plain-text 500, the API may have run it
  })

  it('tells the operator what happened and what the next press does', () => {
    expect(commandConflictMessage('running', 'attach request')).toBe(
      'Your earlier attach request is still running on the server. Wait a few seconds, then try again: repeating the same request will not run it twice.',
    )
    expect(commandConflictMessage('reused', 'publish request')).toBe(
      'This publish request was not applied: an earlier attempt with different values already reached the server and has finished or is still running. Check the current state first; trying again sends your current values as a new request.',
    )
  })
})

describe('CommandKey', () => {
  it('mints one key per intent and reuses it until a response settles it', () => {
    const slot = new CommandKey(counter())
    expect(slot.pending).toBeNull()
    expect(slot.take()).toBe('k1')
    expect(slot.take()).toBe('k1') // no response yet: a retry is the same intent
    slot.settle('k1', 200, {})
    expect(slot.pending).toBeNull()
    expect(slot.take()).toBe('k2') // the next deliberate press is a new command
  })

  it.each([
    ['a 409 while the first attempt runs', 409, RUNNING_BODY, 'k1'],
    ['a gateway timeout', 504, null, 'k1'],
    ['a 422 for a different request', 422, REUSED_BODY, 'k2'],
    ['a route’s own 409', 409, { error: 'Wizard is already submitted.' }, 'k2'],
    ['a validation 400', 400, { error: 'productIds required' }, 'k2'],
    ['a server error the API answered itself', 500, { error: 'boom' }, 'k2'],
  ])('after %s, keeps or drops the key accordingly', (_label, status, body, next) => {
    const slot = new CommandKey(counter())
    const key = slot.take()
    slot.settle(key, status, body)
    expect(slot.take()).toBe(next)
  })

  it('does not let an older attempt drop a newer key', () => {
    const slot = new CommandKey(counter())
    const first = slot.take()
    slot.settle(first, 200, {})
    const second = slot.take()
    slot.settle(first, 200, {}) // a late answer to the first intent
    expect(slot.pending).toBe(second)
  })

  it('mints UUIDs by default', () => {
    expect(new CommandKey().take()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('commandKeyFor', () => {
  it('gives the same verb on the same subject one slot, and anything else its own', () => {
    expect(commandKeyFor('pim-attach:parent-1')).toBe(commandKeyFor('pim-attach:parent-1'))
    expect(commandKeyFor('pim-attach:parent-1')).not.toBe(commandKeyFor('pim-attach:parent-2'))
    expect(commandKeyFor('pim-attach:p')).not.toBe(commandKeyFor('pim-promote:p'))
  })
})

describe('sendCommand', () => {
  function stubFetch(...answers: Array<Response | Error>) {
    const calls: Array<{ url: string; init: RequestInit; key: string | null }> = []
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init, key: new Headers(init.headers).get(IDEMPOTENCY_KEY_HEADER) })
      const answer = answers.shift()
      if (!answer) throw new Error('unexpected request')
      if (answer instanceof Error) throw answer
      return answer
    })
    vi.stubGlobal('fetch', fetcher)
    return calls
  }

  const init: RequestInit = { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' }

  it('sends the intent’s key with the caller’s own headers and options intact', async () => {
    const calls = stubFetch(json(200, { ok: true }))
    const sent = await sendCommand(new CommandKey(counter()), 'http://api.test/api/x', init)
    expect(sent.response.status).toBe(200)
    expect(sent.body).toEqual({ ok: true })
    expect(sent.conflict).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.key).toBe('k1')
    expect(new Headers(calls[0]!.init.headers).get('Content-Type')).toBe('application/json')
    expect(calls[0]!.init.credentials).toBe('include')
    expect(calls[0]!.init.body).toBe('{"a":1}')
  })

  it('retries a lost response with the same key, then starts a new command after it completes', async () => {
    const calls = stubFetch(new TypeError('Failed to fetch'), json(200, { replicated: 4 }), json(200, { replicated: 1 }))
    const slot = new CommandKey(counter())
    await expect(sendCommand(slot, 'http://api.test/api/x', init)).rejects.toThrow('Failed to fetch')
    expect(slot.pending).toBe('k1')
    await sendCommand(slot, 'http://api.test/api/x', init) // the retry: replayed or run once
    await sendCommand(slot, 'http://api.test/api/x', init) // a new deliberate press
    expect(calls.map((c) => c.key)).toEqual(['k1', 'k1', 'k2'])
  })

  it('keeps the key through a 409 “still running” and reports it', async () => {
    const calls = stubFetch(json(409, RUNNING_BODY), json(200, { success: true }))
    const slot = new CommandKey(counter())
    const first = await sendCommand(slot, 'http://api.test/api/x', init)
    expect(first.conflict).toBe('running')
    const second = await sendCommand(slot, 'http://api.test/api/x', init)
    expect(second.conflict).toBeNull()
    expect(calls.map((c) => c.key)).toEqual(['k1', 'k1'])
    expect(slot.pending).toBeNull()
  })

  it('drops the key after a 422, so the corrected request goes out as a new command', async () => {
    const calls = stubFetch(new TypeError('Failed to fetch'), json(422, REUSED_BODY), json(200, { success: true }))
    const slot = new CommandKey(counter())
    await expect(sendCommand(slot, 'http://api.test/api/x', init)).rejects.toThrow()
    const refused = await sendCommand(slot, 'http://api.test/api/x', { ...init, body: '{"a":2}' })
    expect(refused.conflict).toBe('reused')
    await sendCommand(slot, 'http://api.test/api/x', { ...init, body: '{"a":2}' })
    expect(calls.map((c) => c.key)).toEqual(['k1', 'k1', 'k2'])
  })

  it('hands back a null body when the answer is not JSON', async () => {
    stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }))
    const slot = new CommandKey(counter())
    const sent = await sendCommand(slot, 'http://api.test/api/x', init)
    expect(sent.body).toBeNull()
    expect(sent.conflict).toBeNull()
    expect(slot.pending).toBe('k1') // the proxy answered; the API may still be running it
  })

  // 2026-09-29 — on Railway, `next start` proxies /backend itself and answers an API reset, outage or proxy timeout
  // with a plain-text 500. Dropping the key there let a retry run the command twice.
  it('keeps the key after the web proxy’s own plain-text 500', async () => {
    stubFetch(new Response('Internal Server Error', { status: 500 }))
    const slot = new CommandKey(counter())
    const sent = await sendCommand(slot, 'http://api.test/api/x', init)
    expect(sent.body).toBeNull()
    expect(slot.pending).toBe('k1')
  })
})

/**
 * The code of a file without its comments: a route named in a doc comment is not a call. A `/*` counts only at a line's
 * start, after a space or after `{` (a JSX comment), a `//` only at a line's start or after a space, so `accept="image/*"` and `https://` inside a string never start one.
 */
function withoutComments(text: string): string {
  return text.replace(/(^|[\s{])\/\*[\s\S]*?\*\//gm, '$1').replace(/(^|\s)\/\/.*$/gm, '$1')
}

describe('withoutComments', () => {
  it('drops block and line comments, keeps code and URLs in strings', () => {
    expect(withoutComments("/** POST /api/x */\nfetch('/api/y') // POST /api/z\nconst u = 'https://a.test/api/w'")).toBe("\nfetch('/api/y') \nconst u = 'https://a.test/api/w'")
  })
  it('keeps code after a `/*` inside a string (accept="image/*")', () => {
    const code = '<input accept="image/*" />\nfetch(\'/api/y\', { method: \'POST\' })\n{/* note */}'
    expect(withoutComments(code)).toBe('<input accept="image/*" />\nfetch(\'/api/y\', { method: \'POST\' })\n{}')
  })
})

/**
 * The contract with the API, read from its source: the words `commandConflict` matches, and the
 * routes that honour a key. Every web caller of those routes must send one through `sendCommand`.
 */
describe('the API’s command receipts', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const api = readFileSync(path.join(root, 'apps/api/src/lib/command-idempotency.ts'), 'utf8')

  it('still answers with the words the web recognises', () => {
    expect(api).toContain(`'${RUNNING_ERROR_PREFIX}`)
    expect(api).toContain(`'${REUSED_ERROR}'`)
  })

  const scopes = api.match(/const COMMAND_SCOPES[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const routes = [...scopes.matchAll(/'(\/api\/[^']+)'\s*:/g)].map((m) => m[1]!)
  // PATCH / DELETE routes the API keys, as `METHOD url` (METHOD_COMMAND_SCOPES; POST stays in COMMAND_SCOPES).
  const methodScopes = api.match(/const METHOD_COMMAND_SCOPES[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const methodRoutes = [...methodScopes.matchAll(/'((?:PATCH|PUT|DELETE) \/api\/[^']+)'\s*:/g)].map((m) => m[1]!)

  it('honours a key on exactly the routes the web keys', () => {
    expect(routes.sort()).toEqual([
      // W2-B (CM-33) — every ads add: the campaign manager's Add modals (adsAdd), the SB/SD builder's Create, the older
      // console's adds (adsKeyedPost).
      '/api/advertising/adgroups/create',
      // W2-B (CC-24) — AI Goal: the goal and the building of its campaigns (builder and dashboard, sendLaunch).
      '/api/advertising/ai-goals',
      '/api/advertising/ai-goals/:id/materialize',
      // Ads brain page A5 — a keyword's goal (bidsApi saveGoalSetting), a campaign to Auto / Watch, the Brain's Stop / Start
      // again and a waiting brain request's decision (bid/rules/ruleApi.ts `send` with a slot).
      '/api/advertising/automation/brain/bid-brain/enrollment',
      '/api/advertising/automation/brain/control',
      '/api/advertising/automation/brain/kill',
      '/api/advertising/automation/brain/requests/:approvalId/decide',
      // R16 — an engine's switch in the Control Room lever drawer.
      '/api/advertising/automation/engine-switch/:key',
      // New campaign — the plan of the AI for the campaigns a maker built (create/super-wizard, sendLaunch).
      '/api/advertising/autopilot-plans',
      // Bid page R4 — Undo of approved asks (ruleApi undoAsks).
      '/api/advertising/bid-rules/:id/asks/undo',
      // W2-B (CC-24) — Replicate's run, and the launch of every builder (sendLaunch).
      '/api/advertising/blueprints/replicate',
      '/api/advertising/campaign-builder/single/launch',
      '/api/advertising/campaign-builder/sp-super-wizard/launch',
      '/api/advertising/campaigns/create',
      // Ads wave 4a — "Read this market's data" / "Stop reading" in Settings → Advertising.
      '/api/advertising/connection/set-active',
      // Keyword Harvest page — a harvest change set and its undo (keyword-harvest/_shared/harvestApi.ts `send` with a slot).
      '/api/advertising/harvest/apply',
      '/api/advertising/harvest/undo',
      // Ads Analytics › Our own ads — "Stop the second" (analytics/useClashActs.ts `send` with a name).
      '/api/advertising/insight/clashes/stop',
      '/api/advertising/keywords/create',
      // Started before — "Finish it": a start at Amazon that broke off goes on (create/_makers/useLaunch, sendLaunch).
      '/api/advertising/makers/starts/:id/finish',
      '/api/advertising/negative-keywords',
      '/api/advertising/negative-targets/create',
      '/api/advertising/product-ads/create',
      '/api/advertising/sb-creatives/create',
      '/api/advertising/targets/create',
      // Negative Targeting page — apply, skip, unskip and the waiting decisions (negative-targeting/waste/wasteApi.ts, sent by
      // _searches/requests.ts `send` with a name).
      '/api/advertising/waste/apply',
      '/api/advertising/waste/skip',
      '/api/advertising/waste/unskip',
      '/api/advertising/waste/waiting/decide',
      // MCP full control C6 — "Keep only these N steps" on a plan, in the approvals drawer (grid/PlanSteps.tsx).
      '/api/agent/fleet/approvals/:id/plan-amend',
      // Calendar — a new reminder or note (marketing/calendar/_parts/CalendarPage.tsx, through pricing/_lib/api.ts `command`).
      '/api/calendar/entries',
      // Add rows (R2) — the SKU typed into an empty product-sheet row creates a variation (also the studio's "Add child",
      // the list wizard's new variants and the legacy catalog editor).
      '/api/catalog/products/:parentId/children',
      '/api/categories/schema/download',
      // Settings › Change history — Undo: one key per press (channels/_parts/UndoAsk.tsx).
      '/api/change-history/:id/undo',
      // Channels — "Fix 9": the values and the sending again (channels/_problems/FixWindow.tsx).
      '/api/channel-desk/problems/fix',
      // C8 / C5 — Undo on Claude's activity page; Claude's Pause and Resume.
      '/api/claude/changes/:id/undo',
      '/api/claude/pause',
      '/api/claude/resume',
      // The order window — a note about the buyer (orders/_window/acts.ts `addBuyerNote`).
      '/api/customers/:id/notes',
      // Settings › Change history › Deleted — "Delete for good" (settings/_history/Deleted.tsx).
      '/api/deleted/for-good',
      // Started before — "Finish it" for a start at eBay (the same place).
      '/api/ebay-ads/builder/finish',
      // New campaign — an eBay campaign (create/ebay, sendLaunch) and a file of eBay (create/excel, sendLaunch).
      '/api/ebay-ads/builder/launch',
      '/api/ebay-ads/import',
      // Pricing › Sales — a new "Buy more, pay less": one offer in the list for one press (pricing/_sales/BuyMoreWindow.tsx `submit`).
      '/api/ebay/volume-promotions',
      // ISR v2 S (FW-29) — a box size added (Cartons, the Box select).
      '/api/fba/box-sizes',
      // ISR v2 F (FB-9) — a case pack marked as weighed.
      '/api/fba/case-packs/:productId/weighed',
      // ISR v2 F (FB-13) — a person's fix on an exception card or in its window (one call for both).
      '/api/fba/inbound/automation/exceptions/:id/decide',
      // Outbound visual pass B5c — the FBA home's automation views: a proposal's Approve → draft / Skip / Undo (Proposals),
      // a new rule and its Run now — watch only (Rules), all through sendCommand.
      '/api/fba/inbound/automation/proposals/:id/approve',
      '/api/fba/inbound/automation/proposals/:id/skip',
      '/api/fba/inbound/automation/proposals/:id/undo',
      '/api/fba/inbound/automation/rules',
      '/api/fba/inbound/automation/rules/:id/run',
      // Suggested sends (28 December 2026) — "Wake up now" of a snoozed SKU.
      '/api/fba/inbound/automation/snoozes/:id/wake',
      // ISR v2 F (FB-17) — Emergency stop (anyone) and Start again (Owner); "Book now" and "Void now" on a plan (below).
      '/api/fba/inbound/automation/start',
      '/api/fba/inbound/automation/stop',
      // ISR v2 F (FB-19) — a claim marked filed (the Seller Central case id) and its outcome (resolved / rejected).
      '/api/fba/inbound/claims/:id/file',
      '/api/fba/inbound/claims/:id/resolve',
      // Send to FBA (step 4) — "Add to draft" (sendToFba postDraftAdd), "Send to Amazon" (postSendDraft), and the plan
      // drawer's confirm, cancel, "Try again" and "Mark shipped" (FbaPlanDetail.tsx `send`, routes in plansDrawer.ts).
      '/api/fba/inbound/drafts',
      // Easy Send — "Send 36 units" (the need put in the draft). No web caller yet: the Today, SKUs and Supply buttons bring it.
      '/api/fba/inbound/drafts/from-need',
      '/api/fba/inbound/plans/:id/book',
      '/api/fba/inbound/plans/:id/cancel',
      '/api/fba/inbound/plans/:id/choice',
      // "Copy into a new draft" of a cancelled send (fulfillment/outbound/fba/FbaHomeClient.tsx).
      '/api/fba/inbound/plans/:id/copy',
      // ISR v2 F (FB-18) — "Get the pallet quote" and "Book the pallet" in the plan window (pallet gate on).
      '/api/fba/inbound/plans/:id/pallets',
      '/api/fba/inbound/plans/:id/pallets/book',
      '/api/fba/inbound/plans/:id/retry',
      '/api/fba/inbound/plans/:id/send',
      // Easy send — Shipped: one press for every shipment of the send.
      '/api/fba/inbound/plans/:id/shipped',
      // ISR v2 F (FB-22, FW-32) — "Stop the run for this plan": a person takes one plan back from Auto.
      '/api/fba/inbound/plans/:id/stop-run',
      '/api/fba/inbound/plans/:id/void',
      // ISR v2 F (FB-15) — the packing station: a box opened, and "Send the boxes to Amazon" (setPackingInformation).
      '/api/fba/inbound/plans/:planId/boxes',
      // ISR v2 S (FW-30) — one difference from the plan accepted (Pack & weigh, Review).
      '/api/fba/inbound/plans/:planId/boxes/:boxId/accept',
      // ISR v2 F (FB-16) — "Print all": one merged label PDF a press (item labels, box labels, Heavy).
      '/api/fba/inbound/plans/:planId/labels',
      '/api/fba/inbound/plans/:planId/packing/send',
      // ISR v2 F (FB-14) — a proof file kept for a plan (box photo, scale weight, label / BOL PDF, carrier or receipt proof).
      '/api/fba/inbound/plans/:planId/proof',
      // ISR v2 F (FB-19) — a shipment's claim drafted or refreshed.
      '/api/fba/inbound/shipments/:id/claim',
      '/api/fba/inbound/shipments/:id/shipped',
      // Outbound v2 Carriers — "Refresh carrier numbers" (fulfillment/outbound/carriers/_carriers/CarriersClient.tsx, through
      // sendCommand).
      // Outbound v2 Carriers — the window's Save account, an account's Test, Connect, Test, Disconnect, Sync services and
      // Save mapping (fulfillment/outbound/carriers/_carriers/CarrierWindow.tsx), through sendCommand; Book pickup and a
      // pickup's Cancel (_carriers/BookPickupForm.tsx, useCancelPickup.ts) through its `sendKeyed`, held to the key below.
      '/api/fulfillment/carriers/:code/accounts',
      '/api/fulfillment/carriers/:code/accounts/:id/test',
      '/api/fulfillment/carriers/:code/connect',
      '/api/fulfillment/carriers/:code/disconnect',
      '/api/fulfillment/carriers/:code/mappings',
      '/api/fulfillment/carriers/:code/pickups',
      '/api/fulfillment/carriers/:code/pickups/:id/cancel',
      '/api/fulfillment/carriers/:code/services/sync',
      '/api/fulfillment/carriers/:code/test',
      '/api/fulfillment/carriers/metrics/refresh',
      // Buying › Suppliers › a new product — "Send the pack": one mail to the factory (replenishment/_suppliers/ProjectWindow.tsx `Pack`).
      '/api/fulfillment/development/projects/:id/send-pack',
      // Outbound › Removals — "Expect it in Inbound" for a parcel Amazon sent back (removals/_removals/RemovalsScreen.tsx).
      '/api/fulfillment/fba/removals/parcels/:id/expect',
      // Outbound v2 FNSKU labels — "Save as template" under a new name (fulfillment/outbound/fba/labels/FnskuLabelsClient.tsx
      // `saveTemplate`, through sendCommand; a save over a template is a PUT and carries no key).
      '/api/fulfillment/fnsku/templates',
      // Orders › Needs you — the Undo of "Release" for ticked orders (orders/_window/acts.ts `putHoldsBack`).
      '/api/fulfillment/outbound/orders/release/undo',
      // Outbound T10 — Retry and "Send missing" on Tracking to channels (fulfillment/outbound/tracking/_tracking/TrackingClient.tsx
      // `confirmAsk`, through sendCommand).
      '/api/fulfillment/outbound/tracking-uploads/:id/carrier',
      '/api/fulfillment/outbound/tracking-uploads/retry',
      '/api/fulfillment/outbound/tracking-uploads/send-missing',
      // Outbound B1 — pick batches: create, Mark picked, take out, cancel. New batch and Batches by order shape send the
      // create, the batch's own view (BatchDetail) Mark picked, Remove from batch and Cancel batch, all through
      // sendCommand in _pick/batchApi.ts, the one file that names the routes.
      '/api/fulfillment/pick-batches',
      '/api/fulfillment/pick-batches/:id/cancel',
      '/api/fulfillment/pick-batches/:id/picked',
      '/api/fulfillment/pick-batches/:id/remove',
      // ISR v2 R (RP-1) — one-transaction Draft PO for one product.
      '/api/fulfillment/replenishment/:productId/draft-po',
      // ISR v2 R (RP-1) — Draft POs for many products, grouped by supplier.
      '/api/fulfillment/replenishment/bulk-draft-po',
      // ISR v2 R (RP-4a) — a custom event created.
      '/api/fulfillment/replenishment/events',
      // ISR v2 R — Undo and Bring back of a dismissed suggestion (the Suggestions page and the SKU window).
      '/api/fulfillment/replenishment/recommendations/restore',
      // ISR v2 R (RE-8) — the slow-movers actions on Replenishment › Insights (_insights/SlowMoversSection.tsx).
      '/api/fulfillment/replenishment/slow-movers/:id/flag-write-off',
      '/api/fulfillment/replenishment/slow-movers/:id/suggest-markdown',
      // Stock breach #2 — a return's Restock (Scan in puts the goods into stock through the same service).
      '/api/fulfillment/returns/:id/restock',
      // Outbound v2 Warehouse routing — Save of a NEW rule (fulfillment/outbound/routing/_routing/RoutingClient.tsx `save`,
      // one key per editor session, kept while the outcome is unknown).
      '/api/fulfillment/routing-rules',
      // Outbound v2 — Buy label (one press, one label), Split (one press, one parcel) and Void (one press, one void): the
      // Shipments sheet's Buy label and bulk Buy (shipments/_ship/ShipmentsScreen.tsx), the order window's parcels Buy label and
      // Void (_order/ParcelsTab.tsx), the pack station's Split (PackStation.tsx).
      '/api/fulfillment/shipments/:id/print-label',
      '/api/fulfillment/shipments/:id/split',
      // After an unknown void: "It was voided / It was not voided" (shipmentsApi voidChecked, ParcelsTab sendKeyed).
      '/api/fulfillment/shipments/:id/void-checked',
      '/api/fulfillment/shipments/:id/void-label',
      // Outbound v2 (B7) — the Shipments sheet's bulk "Mark shipped" (shipments/_ship/shipmentsApi.ts bulkMarkShipped,
      // sendCommand, one key per set of parcels).
      '/api/fulfillment/shipments/bulk-mark-shipped',
      '/api/fulfillment/shipments/rules-rerun',
      // Insights — a note on a day of the chart, and the mail to the accountant (insights/_overview/NotesWindow.tsx,
      // insights/_tax/SendWindow.tsx: one key per open window).
      '/api/insights/tabs/notes',
      '/api/insights/tabs/tax/export/send',
      // Item ID control (step I1) — Link and Clear on the product sheet's eBay Item ID cell.
      '/api/listings/:id/channel-id/link',
      '/api/listings/:id/channel-id/unlink',
      // Listings, many at once: Set price, Follow master, Stop following master and Undo (listingCommand), Push now, the drawer's Snap to master.
      '/api/listings/bulk-action',
      // Messages — Send and "Send again" in a chat (messages/_lib/useChatBox.ts, messages/_chats/Conversation.tsx: one key per
      // chat, one per message); an automatic draft sent from the Automatic page comes with that page.
      '/api/messages/automation/runs/:id/send',
      '/api/messages/messages/:id/again',
      '/api/messages/threads/:id/messages',
      // Outbound v2 — "Save draft" in Contact buyer (orders/[id]/_outbound/ContactBuyerModal.tsx, through sendCommand).
      '/api/orders/:id/buyer-messages/draft',
      // Orders, the order window — "Yes, it shipped" and its Undo (outbound/_order/CancelAnswer.tsx, orders/_window/acts.ts).
      '/api/orders/:id/cancel/answer',
      '/api/orders/:id/cancel/answer/undo',
      // Orders, the order window — another size is sent, and the way back (orders/_window/SizeWindow.tsx).
      '/api/orders/:id/change-size',
      '/api/orders/:id/change-size/:changeId/undo',
      // Orders — ask for a review, send to the tax office, make invoices, to the trash and back (orders/_window/acts.ts and
      // MoneyPart.tsx, through `send` of messages/_lib/api.ts, which calls sendCommand).
      '/api/orders/:id/fattura-pa/dispatch',
      // Add a note: the one order window (orders/_window/Notes.tsx).
      '/api/orders/:id/notes',
      '/api/orders/:id/request-review',
      '/api/orders/bulk-issue-invoices',
      '/api/orders/bulk-restore',
      '/api/orders/bulk-soft-delete',
      '/api/pim/attach-to-parent',
      '/api/pim/category-workspace/EBAY/site-assignments',
      '/api/pim/promote-to-parent',
      // Pricing — every press that changes what buyers see: a price, a sale, "End now", a price on a later day, a suggestion,
      // and the Undo of each (pricing/_lib/api.ts `command`: one key for each press; the windows of a sale and a rule hold their own).
      '/api/pricing/auto/rules',
      '/api/pricing/auto/suggestions/use',
      '/api/pricing/changes/:id/undo',
      '/api/pricing/planned',
      '/api/pricing/planned/end',
      '/api/pricing/planned/undo-end',
      '/api/pricing/prices',
      '/api/pricing/prices/send-again',
      '/api/pricing/sales',
      '/api/pricing/sales/:id/end',
      '/api/pricing/sales/:id/put-back',
      '/api/pricing/sales/:id/undo-end',
      '/api/pricing/sales/leftovers/end',
      // Products — "AI fills the facts" (products/_ai-facts/AiFacts.tsx, through copy-markets/pressOnce.ts): an answer that is paid for is never lost.
      '/api/products-tabs/ai-facts/:id/ask',
      '/api/products-tabs/ai-facts/:id/kind',
      '/api/products-tabs/ai-facts/:id/save',
      '/api/products-tabs/ai-facts/undo',
      // Products — "Copy to other markets" and its Undo, for one product and for many (_studio/copy-markets/pressOnce.ts: one key for
      // each product and press, asked again with the same key when no answer comes).
      '/api/products-tabs/copy/:id/do',
      '/api/products-tabs/copy/undo',
      // Products — "Take over" and Undo of "Read from the shop" (products/_live-many/useReadLive.ts, one key for each listing and press).
      '/api/products-tabs/read-live/take',
      '/api/products-tabs/read-live/undo',
      // Products — "Send by mail" of the print sheets (products/_print/PrintSheets.tsx `post`).
      '/api/products-tabs/sheets/mail',
      // Add rows (R3) — the SKU typed into an empty "Listing (alias)" row creates a listing alias.
      '/api/products/:id/aliases',
      // S10 — "Delete the old SKU again" in Publish history after a SKU move.
      '/api/products/:id/studio-publication/:reviewId/delete-old-sku',
      '/api/products/bulk-save',
      // Returns — every press that pays, answers, checks, swaps or makes a return (fulfillment/returns/_asks, _scan).
      '/api/returns/desk/:id/approve', '/api/returns/desk/:id/check', '/api/returns/desk/:id/compare/again', '/api/returns/desk/:id/decline', '/api/returns/desk/:id/paid', '/api/returns/desk/:id/pay', '/api/returns/desk/:id/swap',
      '/api/returns/desk/bulk/approve', '/api/returns/desk/bulk/decline', '/api/returns/desk/bulk/here', '/api/returns/desk/bulk/pay', '/api/returns/desk/from-order', '/api/returns/desk/parcel',
      // Reviews › Requests (PR C) — a test e-mail, a bulk change of the picked requests, Run now and a bulk change of the
      // picked rules, through reviewsSend with `idempotent`, which keys them with sendCommand.
      '/api/review-emails/test',
      '/api/review-queue/bulk',
      // Audit A11 (2026-10-27) — Pause and Resume, "Allow again", a new rule, "Duplicate as A/B", "Queue these N", a rules
      // import, "Seed defaults" and the timing / send-hour resets: the pages already sent a key through reviewsSend.
      '/api/review-queue/pause',
      '/api/review-queue/resume',
      '/api/review-queue/run',
      '/api/review-requests/:id/unsuppress',
      '/api/review-rules',
      '/api/review-rules/:id/duplicate',
      '/api/review-rules/:id/run',
      '/api/review-rules/bulk',
      '/api/review-rules/import',
      '/api/review-rules/seed-default',
      '/api/review-send-windows/seed',
      '/api/review-timing-defaults/seed',
      // Reviews › Requests timing tests and A/B splits (PR J) — a new test or split, Start, Stop, Apply winner and Keep,
      // through reviewsSend with `idempotent`.
      '/api/review-timing-tests',
      '/api/review-timing-tests/:id/apply',
      '/api/review-timing-tests/:id/keep',
      '/api/review-timing-tests/:id/start',
      '/api/review-timing-tests/:id/stop',
      '/api/review-timing-tests/ab',
      // Reviews Inbox (PR B) — Send reply, "Import N reviews" and a bulk change, through reviewsSend (_lib/reviewsFetch.ts),
      // which keys them with sendCommand.
      '/api/reviews/:id/reply/send',
      // Reviews › Insights (PR E) — Send for approval (one fix, or the ticked ones), Generate a brief and a bulk change of
      // the ticked alerts, through reviewsSend with `idempotent`.
      '/api/reviews/action-items/:id/propose',
      '/api/reviews/action-items/bulk',
      // Reviews › Amazon seller feedback (Phase 3) — "Fetch now".
      '/api/reviews/amazon/seller-feedback/fetch',
      // Reviews › eBay (PR G) — "Send for approval" in Leave feedback for buyers, through reviewsSend with `idempotent`.
      '/api/reviews/area/ebay/buyer-feedback/send',
      '/api/reviews/import/apply',
      '/api/reviews/inbox/bulk',
      '/api/reviews/spikes/bulk',
      '/api/reviews/spotlight/generate',
      // ISR v2 F (FB-7) — supply alerts: "Send a test".
      '/api/settings/notifications/supply-alerts/test',
      // Settings › Data and privacy — what a buyer asked to delete, once for what the person saw (privacy/BuyerRequests.tsx).
      '/api/settings/privacy/buyer/forget',
      // ISR v2 K (SK-1) — set one level (absolute + expected): Overview count cell, product window.
      '/api/stock/adjust-location',
      // ISR v2 K (SK-1) — set many levels: Overview bulk Adjust.
      '/api/stock/adjust-locations',
      // Stock › Locations — a move from one bin to another (_locations/locationsApi.ts `moveUnits`).
      '/api/stock/bins/move',
      // ISR v2 K (SK-1) — bulk move, a quantity per row, free units only.
      '/api/stock/bulk-transfer',
      // Stock W2-1 — place, release and write off a non-sellable hold. No web caller yet (the API route only); the walk below
      // holds the first one to sendCommand.
      '/api/stock/holds',
      '/api/stock/holds/:id/release',
      '/api/stock/holds/:id/write-off',
      // Stock › Valuation — cost layers put right for the ticked products, and taken back (_valuation/LayerCheck.tsx).
      '/api/stock/layer-check/match',
      '/api/stock/layer-check/undo',
      // Outbound v2 MCF orders — Cancel at Amazon, one key per order (fulfillment/outbound/mcf/_mcf/McfClient.tsx
      // `confirmCancel`, through sendCommand).
      '/api/stock/mcf/:id/cancel',
      // ISR v2 K (SK-1) — Pause selling (Overview More, old BulkActionBar).
      '/api/stock/pause',
      // ISR v2 K (SK-1) — Release a reservation (Reserved, product window).
      '/api/stock/release/:reservationId',
      // ISR v2 K (SK-1) — a new reservation.
      '/api/stock/reserve',
      // ISR v2 K (SK-1) — one move between own warehouses.
      '/api/stock/transfer',
      // Stock W2-3 — transfer orders (create, Ready, Ship, receive, close, cancel). No web caller yet: the Transfers page
      // (wave 3, PR 8) sends them through sendCommand.
      '/api/stock/transfer-orders',
      '/api/stock/transfer-orders/:id/cancel',
      '/api/stock/transfer-orders/:id/close',
      '/api/stock/transfer-orders/:id/ready',
      '/api/stock/transfer-orders/:id/receive',
      '/api/stock/transfer-orders/:id/ship',
      // Stock › Transfers — "Undo the last receipt" (_transfers/ReceiveDialogs.tsx `UndoReceiptDialog`).
      '/api/stock/transfer-orders/:id/undo-receipt',
      // Stock W2-4 — convert an old Inbound TRANSFER shipment. No web caller yet: the Transfers page will call it.
      '/api/stock/transfer-orders/inbound-cutover/:inboundId',
      // The studio, "Fill from a preset" and its Undo (_studio/presets/FillFromPreset.tsx, through copy-markets/pressOnce.ts).
      '/api/wizard-templates/:id/listing/do',
      // The studio, "Save as preset" and its Undo (_studio/presets/SaveAsPreset.tsx, through copy-markets/pressOnce.ts).
      '/api/wizard-templates/from-listing/do',
      '/api/wizard-templates/from-listing/undo',
      '/api/wizard-templates/listing/undo',
    ])
  })

  it('honours a PATCH / PUT / DELETE key on exactly the routes the web keys', () => {
    expect(methodRoutes.sort()).toEqual([
      // ISR v2 S (FW-29) — one of the business's box sizes deleted.
      'DELETE /api/fba/box-sizes/:id',
      // ISR v2 F (FB-14) — a proof file deleted (soft; refused while a claim holds it).
      'DELETE /api/fba/inbound/proof/:id',
      // The order window — a note's Delete and Pin / Unpin (orders/_window/acts.ts `changeNote`), a line's VAT rate
      // (MoneyPart.tsx `setVat`), all through sendCommand.
      // Outbound v2 FNSKU labels (PR 6) — Save over a template, Set as default, Rename, Delete (FnskuLabelsClient.tsx
      // `saveTemplate` / `manage`, through sendCommand).
      'DELETE /api/fulfillment/fnsku/templates/:id',
      // ISR v2 R (RP-4a) — a custom event deleted.
      'DELETE /api/fulfillment/replenishment/events/:id',
      // ISR v2 F (FB-6) — a supply alert snooze lifted.
      'DELETE /api/notifications/supply/snoozes/:productId',
      'DELETE /api/orders/:id/notes/:noteId',
      // ISR v2 F (FB-19) — a claim changed (reason, note, text for Amazon, amount, deadline).
      'PATCH /api/fba/inbound/claims/:id',
      // ISR v2 F (FB-15) — a box changed at the packing station (scan, size, weight, photo, close, reopen).
      'PATCH /api/fba/inbound/plans/:planId/boxes/:boxId',
      // ISR v2 R (RP-4a) — a custom event changed.
      'PATCH /api/fulfillment/replenishment/events/:id',
      // ISR v2 R (RP-4d) — a scenario changed.
      'PATCH /api/fulfillment/replenishment/scenarios/:id',
      'PATCH /api/orders/:id/items/:itemId/vat',
      'PATCH /api/orders/:id/notes/:noteId',
      // ISR v2 K (SK-1) — a stock level changed (reorder point).
      'PATCH /api/stock/:id',
      // ISR v2 S (FW-29) — a box size changed.
      'PUT /api/fba/box-sizes/:id',
      // ISR v2 F (FB-9) — a case-pack template saved.
      'PUT /api/fba/case-packs/:productId',
      // Outbound visual pass B5c — the FBA home's Rules view: the business level and the FBA settings' Save (sendCommand).
      'PUT /api/fba/inbound/automation/level',
      // ISR v2 F (FB-11) — the business Auto limits saved (Owner).
      'PUT /api/fba/inbound/automation/limits',
      'PUT /api/fba/inbound/settings',
      // ISR v2 F (FB-10) — one market's FBA settings saved.
      'PUT /api/fba/inbound/settings/markets/:marketplace',
      'PUT /api/fulfillment/fnsku/templates/:id',
      // ISR v2 F (FB-6) — a supply alert snoozed.
      'PUT /api/notifications/supply/snoozes/:productId',
      // ISR v2 F (FB-6) — supply alert settings saved.
      'PUT /api/settings/notifications/supply-alerts',
    ])
  })

  it('is called from the web only through sendCommand', () => {
    const src = path.join(root, 'apps/web/src')
    const PICKUPS = path.join('app', 'fulfillment', 'outbound', 'carriers', '_carriers', 'BookPickupForm.tsx')
    const files = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts') && !f.endsWith('.vitest.test.ts'))
    // A `:param` is any interpolated segment: `/api/listing-wizard/${wizardId}/submit`, `…/engine-switch/${engine.key}`.
    // A route followed by `/` is another route (`/api/advertising/ai-goals/${id}` is a read, not the goal create).
    const patterns = [...routes, ...methodRoutes.map((r) => r.slice(r.indexOf(' ') + 1))].map((r) => new RegExp(r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[a-zA-Z]+/g, '\\$\\{[^}]+\\}') + '(?![\\w/-])'))
    const callers = files.filter((f) => {
      // `fetch(url)` with nothing behind the address is a read (a GET has no key): the list of plans is read where plans are made.
      const text = withoutComments(readFileSync(path.join(src, f), 'utf8')).replace(/\bfetch\(`[^`]*`\)/g, 'fetch()')
      return patterns.some((p) => p.test(text))
    })
    // A positive control: the walk found the callers this change keys.
    expect(callers.length).toBeGreaterThanOrEqual(8)
    // Claude's brakes, its Undo and a plan's "Keep only these N steps" write the route in full, so the walk sees them too.
    expect(callers).toEqual(expect.arrayContaining([
      path.join('app', 'settings', 'ai', 'claude', 'claudeApi.ts'),
      path.join('app', 'fleet', 'approvals', 'grid', 'PlanSteps.tsx'),
      path.join('app', 'products', '[id]', 'edit', '_studio', 'sheet', 'channel', 'channelIdControl.tsx'),
      // Add rows: the family's add-child call and the listing-alias call.
      path.join('app', 'products', '[id]', 'edit', '_studio', 'sheet', 'master', 'familyOps.ts'),
      path.join('app', 'products', '[id]', 'edit', '_studio', 'sheet', 'channel', 'useChannelSheet.ts'),
      // Outbound v2 — Pick lists: New batch, Batches by order shape, and a batch's Mark picked / Remove / Cancel.
      path.join('app', 'fulfillment', 'outbound', '_pick', 'batchApi.ts'),
      // Outbound v2 — FNSKU labels: Save as template, and Manage templates.
      path.join('app', 'fulfillment', 'outbound', 'fba', 'labels', 'FnskuLabelsClient.tsx'),
    ]))
    // W2-B — the ads doors that key every call through sendCommand: a builder's launch (sendLaunch), an add (adsAdd,
    // adsKeyedPost). Each is held to sendCommand itself below. Outbound's `sendKeyed` (the carrier pickups' keyed POST in
    // BookPickupForm.tsx, the order popup's in ParcelsTab.tsx) is held to the key below too. The doer is read from the
    // code, never a comment: a doc comment that names sendCommand keys nothing.
    expect(callers).toContain(path.join('app', 'fulfillment', 'outbound', 'routing', '_routing', 'RoutingClient.tsx'))
    expect(callers).toContain(PICKUPS)
    // A route table names the write routes and sends nothing (no fetch): the files that send its write routes are held to
    // sendCommand instead (the FBA plan routes: the product studio's drawer and Outbound's FBA plan window).
    const ROUTE_TABLES: Record<string, RegExp> = {
      [path.join('app', 'products', '[id]', 'edit', '_studio', 'matrix', 'fba', 'plansDrawer.ts')]: /\bFBA_ROUTES\.(choice|cancel|retry|shipped)\(/,
    }
    for (const [table, use] of Object.entries(ROUTE_TABLES)) {
      expect(callers, table).toContain(table)
      expect(withoutComments(readFileSync(path.join(src, table), 'utf8')), table).not.toMatch(/\bfetch\(/)
      const senders = files.filter((f) => use.test(withoutComments(readFileSync(path.join(src, f), 'utf8'))))
      expect(senders.length, table).toBeGreaterThanOrEqual(2)
      for (const sender of senders) expect(withoutComments(readFileSync(path.join(src, sender), 'utf8')), sender).toMatch(/\bsendCommand(<[^>]*>)?\(/)
    }
    // The pages about searches send through `_searches/requests.ts`: `send(path, body, once)` keys a call by the name it is given.
    // Each call of a keyed route there gives one; a path that begins with a const of its file is read whole.
    const SEARCHES = path.join('app', 'marketing', 'ads', 'rules-automation', '_searches', 'requests.ts')
    expect(withoutComments(readFileSync(path.join(src, SEARCHES), 'utf8'))).toMatch(/once \? await sendCommand\(commandKeyFor\(once\), url, init\)/)
    const BY_SEND = /import\s*\{[^}]*\bsend\b[^}]*\}\s*from\s*'[^']*\/_searches\/requests'/
    const named = files.flatMap((file) => {
      const code = withoutComments(readFileSync(path.join(src, file), 'utf8'))
      if (!BY_SEND.test(code)) return []
      const bases = new Map([...code.matchAll(/const (\w+) = '(\/api[^']*)'/g)].map((m) => [m[1]!, m[2]!]))
      const calls = code.replace(/\$\{(\w+)\}/g, (all, name: string) => bases.get(name) ?? all).split('\n').filter((l) => /\bsend(<.*>)?\(/.test(l) && patterns.some((p) => p.test(l)))
      for (const call of calls) expect(call, file).toMatch(/\}, `[^`]+`(, '(POST|PATCH|DELETE)')?\)/)
      return calls
    })
    // Negative targeting: apply, skip, unskip, the way back of a skip and of a whole set.
    expect(named.length).toBeGreaterThanOrEqual(5)
    for (const file of callers) {
      if (file in ROUTE_TABLES) continue
      const code = withoutComments(readFileSync(path.join(src, file), 'utf8'))
      if (BY_SEND.test(code)) continue
      expect(code, file).toMatch(/\b(sendCommand|sendLaunch|adsAdd|adsKeyedPost|sendKeyed)\b/)
      // A caller keyed only by `sendKeyed` uses one of the two held below: its own, or one imported from them.
      if (!/\b(sendCommand|sendLaunch|adsAdd|adsKeyedPost)\b/.test(code)) {
        expect(file === PICKUPS || /import\s*\{[^}]*\bsendKeyed\b[^}]*\}\s*from\s*'[^']*\/(BookPickupForm|ParcelsTab)'/.test(code), file).toBe(true)
      }
    }
    // The carrier pickups' sendKeyed sets the Idempotency-Key from a CommandKey itself (it keeps the key on a pickup's
    // unknown 5xx, which sendCommand would drop); the order popup's goes through sendCommand.
    const keyedBody = (file: string) => {
      const code = withoutComments(readFileSync(path.join(src, file), 'utf8'))
      const at = code.indexOf('export async function sendKeyed')
      expect(at, file).toBeGreaterThanOrEqual(0)
      return code.slice(at, code.indexOf('\n}\n', at))
    }
    const pickups = keyedBody(PICKUPS)
    expect(pickups).toMatch(/\bslot: CommandKey\b/)
    expect(pickups).toMatch(/const key = slot\.take\(\)/)
    expect(pickups).toMatch(/headers\.set\(IDEMPOTENCY_KEY_HEADER, key\)/)
    expect(pickups).toMatch(/fetch\(url, \{ \.\.\.init, headers \}\)/)
    expect(keyedBody(path.join('app', 'fulfillment', 'outbound', '_order', 'ParcelsTab.tsx'))).toMatch(/\bsendCommand\(commandKeyFor\(/)
    // The presses of Orders go through one door, `send(…, { key })` of Messages, so the walk cannot see their paths: that door is
    // held to sendCommand by name (request-review, SDI, invoice, trash, restore, VAT, note, size).
    for (const door of [path.join('app', 'marketing', 'ads', 'create', '_makers', 'launch.ts'), path.join('app', 'marketing', 'ads', '_shared', 'adsWrite.ts'),
      path.join('app', 'messages', '_lib', 'api.ts')]) {
      expect(readFileSync(path.join(src, door), 'utf8'), door).toMatch(/\bsendCommand(<[^>]*>)?\(/)
    }
    // The start of a goal that was only written goes through that door, with one key for one goal.
    expect(readFileSync(path.join(src, 'app', 'marketing', 'ads', 'ai-advertising', 'goals', 'windows.tsx'), 'utf8')).toMatch(/\bsendLaunch(<[^(]*>)?\(commandKeyFor\(`ads-goal-materialize:\$\{g\.id\}`\)/)
    // And Orders writes through nothing else: no file of it has a bare fetch with a write method, and a press that must not run
    // twice hands over its key.
    const keyed = readFileSync(path.join(src, 'app', 'orders', '_window', 'acts.ts'), 'utf8')
    for (const press of ['/change-size`', '/undo`', 'takePieces })', 'bulk-issue-invoices', 'bulk-request-reviews', 'bulk-soft-delete', 'bulk-restore', '/notes`']) {
      expect(keyed.split('\n').filter((line) => line.includes(press) && !line.includes('commandKeyFor(')), press).toEqual([])
    }
    for (const door of readdirSync(path.join(src, 'app', 'orders'), { recursive: true }).map(String).filter((name) => /\.tsx?$/.test(name) && !name.includes('vitest'))) {
      const code = withoutComments(readFileSync(path.join(src, 'app', 'orders', door), 'utf8'))
      // Each fetch( call up to the next `;` or the next fetch( (a write's method follows its path).
      const bareWrites = code.split(/\bfetch\(/).slice(1).map((call) => call.split(';')[0]!)
        .filter((call) => /\/orders\b/.test(call) && /method:\s*['"](POST|PATCH|PUT|DELETE)['"]/.test(call))
      expect(bareWrites, door).toEqual([])
    }
  })
})
