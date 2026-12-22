import { expect, test, type Locator, type Page } from '@playwright/test'
import { openRecordChat } from './_harness/ui' // owb-of-lm22 → owr-s1-4: the record's chat opens in the ONE chat panel
import { openBandChat, portalBox } from './_harness/portal-chat' // owb-po-f4b: the ONE helper for a portal record's band Chat
import { BRAND_ALPHA } from '../../src/lib/testing/two-brands'
import { reloadSettled, seen, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal } from './_harness/two-brands'
import { audienceChip, chooseFromMenu, customerChip, day, routerActivity } from './_harness/ui'
import { startsWith, words } from './_harness/words'
import { changesBar, gridCell, linesGrid, sizeRowId, typeInCell } from './_harness/lines-grid'

/**
 * owr-s1-4 (moved to the new truth, never loosened; the stage id kept): the order page's conversation lives in the ONE chat panel — the
 * frame portals its thread into the panel's record host: ONE card in the PANEL, its head the panel's ONE row (back · picture + title ·
 * the thread's tools · Open the order · close), the pick a "Chat of" group at the top of the head's ⋮; widths by the panel's edge —
 * 400 by default, ← ×20 stops at 760 (or where the page would go under 600 at 1440), → ×20 at 320, a double click 400; at 375 the panel
 * lies over the page, full width, and its back arrow goes to the list (no `?thread=open` view). Everything else as before.
 * F-OP-218 — UI golden flow TH-8: THE ORDER PAGE'S DOCK (order page plan N4; 11-dock §0–§7, §10; review RC1–RC5, D1–D11). Runs right
 * after 07-order (stages.ts AFTER_STAGES) or alone on a fresh stack (`--stages th8-dock`): it makes its own world once — the seeded P1
 * as Brand Alpha with its portal buyer (two-brands.ts), an order for A, A's message in its order's conversation (the portal's screens),
 * an office note in A's general thread (set-up: no screen writes it here). Then, as Sales at 1440 × 900:
 *   1  per scope (This order, <Customer> (general), All of <Customer>): ONE card in the dock — tw- T.3: the pick is the head's title, the head ONE row,
 *      the body that scrolls (the page does not), the foot or the box inside the viewport, at 40 % (Overview) and a third (Lines);
 *   2  the scope stays across tabs, the band's Change the lines (the dock stays put while the save bar shows; Discard on the bar)
 *      and a reload; an arrival from the orders list starts on This order;
 *   3  no loop: five picks over 10 s write the address with no router request (0 rsc), no document, at most 6 writes of the address
 *      (each with at most Next's one echo to the same address: routerActivity `writes`);
 *   4  Answer on A's line → This order with the box focused on a reply ("Replying to …"); on the general note → General, Office note;
 *   5  the keyboard walk of All of (J / K, Space), light and dark, the phone (375: the full-width view, ← Back);
 *   6  pt-t (S.6, ONE SHARED THREAD): customer A answers OUR message with a quote in its Chat panel (owb-po-f1f: the order page docks
 *      no conversation since owb-po6.4 — the band's Chat opens the panel) (the message's menu › Reply, the reply bar,
 *      the box, Send); the reply shows its quote there, and the office reads the reply with that quote in This order.
 * Not here, said in the report: a project's scope (nothing links a project to this order), a work order's notes (10-work-order checks
 * them on the W1 order once it has one), a file opened from the body while All of shows (the order of this world carries no file the
 * body opens through the dock: a proof of delivery comes with 14-ship; the ask is held by the unit tests of F-OP-212).
 */

const OD = words('orders')
const RT = words('record-thread')
const BOX = words('record-thread-composer')
const HEAD = words('record-thread-head')
const CARD = words('record-thread-card') // tw- T.3: a bubble's menu (Answer in its thread)
const RTP = words('record-thread-partner') // pt-w2 W2.4: the portal box's own words (the partner face's)
const CHAT = words('chat-panel') // owr-s1-4: the ONE chat panel's words (its head, its edge)
const LG = words('lines-grid') // session 2 (N2–N10): the lines grid's bar

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A catalogue sentence's words before its first placeholder (pass the key's raw text: `words(ns)(key)` keeps its placeholders). */
const lead = (text: string) => text.split(/\{[a-zA-Z]+\}/)[0]!.trim()

/** The made-up words of this stage. */
const FROM_ALPHA = 'Made-up from Brand Alpha on its order: can the sleeves of the size 52 be two centimetres longer?'
const GENERAL_NOTE = 'Made-up office note on Brand Alpha: their new warehouse takes deliveries from December.'
// pt-t T.3 (S.6): our message in the order's portal conversation, and customer A's reply to it (no price, no other customer named).
const FROM_OFFICE = 'Made-up from the factory: yes, the sleeves can be longer; we send you a sample first.'
const REPLY_FROM_ALPHA = 'Made-up reply on its order: thank you, the sample is welcome.'
// op-fx4: the order's own reference, not Brand Alpha's fixture one: th1a-sheet (later in the run) calls P1 Brand Beta and scans its
// rows for Brand Alpha's markers, the fixture's reference among them.
const DOCK_REF = 'T-TH8-DOCK-PO-0001'

type Made = { id: string; number: string }

/** owr-s1-4: the ONE chat panel, the record host the frame portals the page's thread into, its ONE card and its bands. */
const dockOf = (page: Page): Locator => page.locator('aside.fw-cp')
const cardOf = (page: Page): Locator => dockOf(page).locator('.fw-cp-record section.fw-rt-column.is-docked')
/** owr-s1-4 (lead 68: the pick is a "Chat of" group at the top of the ⋮): the panel head's ⋮ holds the pick's rows. */
const pickOf = (page: Page): Locator => cardOf(page).locator('.fw-cp-head').getByRole('button', { name: HEAD('more.label'), exact: true })
/** The picked thread: its "Chat of" row is the checked one (the menu closes again with Esc). */
async function expectPicked(page: Page, long: string, timeout = 30_000): Promise<void> {
  await seen(pickOf(page), timeout)
  await pickOf(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: new RegExp(`^(?:✓\\s*)?${escape(long)}`), checked: true })).toBeVisible({ timeout })
  await page.keyboard.press('Escape')
}
/** A message of All of <Customer> (tw- W2.5: the thread's own bubble, read only). */
const allItem = (page: Page, words: string): Locator => cardOf(page).locator('article.fw-aoc-item').filter({ hasText: words })
/** A bubble's menu row (its arrow in the corner; the menu portals to the page). */
async function fromBubbleMenu(page: Page, bubble: Locator, row: string): Promise<void> {
  await bubble.hover()
  await chooseFromMenu(bubble.locator('button.fw-rt-msg-more').first(), page.getByRole('menuitem', { name: row, exact: true }))
}
/** The cursor is in the box and stays there: the answered message is lit after the panel opened, and its row takes the cursor for a moment. */
async function expectCursorStays(page: Page): Promise<void> {
  const box = cardOf(page).locator('.fw-rt-composer textarea').first()
  await expect(async () => {
    await expect(box, 'the box takes the cursor').toBeFocused({ timeout: 2_000 })
    await page.waitForTimeout(500)
    await expect(box, 'and keeps it').toBeFocused({ timeout: 100 })
  }).toPass({ timeout: 30_000 })
}
const feedHead = (page: Page): Locator => cardOf(page).locator('.fw-rth.fw-aoc-head')

async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox()
  expect(box, 'drawn on the screen').not.toBeNull()
  return box!
}

/** The card: ONE head row (the panel's: back · title · tools · close; the pick in its ⋮), no band above it, its foot (or box) inside the viewport. */
async function expectCard(page: Page, where: string, kind: 'thread' | 'all'): Promise<void> {
  const card = cardOf(page)
  await expect(card, where).toHaveCount(1)
  await expect(card.locator('.fw-rt-top'), `${where}: no pick band (tw- W2.1)`).toHaveCount(0)
  await expect(page.locator('aside.fw-rcf-dock'), `${where}: no dock beside the page (owr-s1-4)`).toHaveCount(0)
  const head = card.locator('.fw-cp-head').first()
  await seen(head)
  await seen(head.getByRole('button', { name: CHAT('office.back'), exact: true }))
  await seen(head.getByRole('button', { name: CHAT('office.close'), exact: true }))
  const height = Math.round((await boxOf(head)).height)
  expect(height, `${where}: the Head is ONE row of two lines (56 px, P0-B1)`).toBeGreaterThanOrEqual(44)
  expect(height, `${where}: the Head is ONE row of two lines (56 px, P0-B1)`).toBeLessThanOrEqual(72)
  const headBox = await boxOf(head)
  const cardBox = await boxOf(card)
  expect(headBox.y - cardBox.y, `${where}: the head is the card's first band`).toBeLessThanOrEqual(2)
  // owr-s1-26: every head control inside the card (All of's head was 549 px in a 399 px card: its ⋮ and × off the screen).
  expect(headBox.x + headBox.width, `${where}: the head (its ⋮ and ×) inside the card`).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1)
  const foot = kind === 'all' ? card.locator('.fw-rt-foot') : card.locator('.fw-rt-composer').first()
  await seen(foot)
  const viewport = page.viewportSize()!
  const at = await boxOf(foot)
  expect(at.y + at.height, `${where}: the foot is inside the viewport`).toBeLessThanOrEqual(viewport.height + 1)
}

/** The body scrolls on its own: its overflow is the card's (auto, contained) and a wheel over it never moves the page. */
/**
 * owr-s1-4: the panel's width by its edge (a separator in the Tab order): 400 by default; ← ×20 stops at 760 or where the page would go
 * under 600; → ×20 at 320; a double click gives 400. The page beside it keeps at least 600 px at 1440.
 */
async function expectWidths(page: Page, where: string): Promise<void> {
  const panel = dockOf(page)
  const edge = panel.getByRole('separator', { name: CHAT('office.edge'), exact: true })
  const pageBox = () => boxOf(page.locator('.fw-office-page'))
  expect(Math.round((await boxOf(panel)).width), `${where}: 400 by default`).toBe(400)
  await edge.focus()
  for (let step = 0; step < 20; step += 1) await page.keyboard.press('ArrowLeft')
  const wide = Math.round((await boxOf(panel)).width)
  expect(wide, `${where}: ← stops at 760 or where the page keeps 600`).toBeLessThanOrEqual(760)
  expect(Math.round((await pageBox()).width), `${where}: the page keeps 600`).toBeGreaterThanOrEqual(600)
  await expect(edge).toHaveAttribute('aria-valuenow', String(wide))
  for (let step = 0; step < 20; step += 1) await page.keyboard.press('ArrowRight')
  expect(Math.round((await boxOf(panel)).width), `${where}: → stops at 320`).toBe(320)
  await edge.dblclick()
  expect(Math.round((await boxOf(panel)).width), `${where}: a double click gives 400`).toBe(400)
}

async function expectBodyScrolls(page: Page, where: string, kind: 'thread' | 'all'): Promise<void> {
  // op-fx11: F-OP-304 (#1753, walk #12) renamed the dock card's scroller .fw-rt-body → .fw-rt-scroll (.fw-rt-body is a message's words).
  const body = kind === 'all' ? cardOf(page).locator('.fw-rt-scroll') : cardOf(page).locator('.fw-rt-feed')
  await seen(body)
  const style = await body.evaluate((element) => ({ overflowY: getComputedStyle(element).overflowY, overscroll: getComputedStyle(element).overscrollBehaviorY }))
  expect(style.overflowY, `${where}: the body scrolls`).toMatch(/auto|scroll/)
  const pageTop = () =>
    page.evaluate(() => {
      for (let node: HTMLElement | null = document.querySelector<HTMLElement>('.fw-rcf')?.parentElement ?? null; node; node = node.parentElement) { // the page's own scroller (the panel scrolls apart)
        if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node.scrollTop
      }
      return document.scrollingElement?.scrollTop ?? 0
    })
  const before = await pageTop()
  await body.hover()
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(300)
  expect(await pageTop(), `${where}: the page did not move under the wheel`).toBe(before)
}

async function pick(page: Page, long: string): Promise<void> {
  // tw- fx1: the row in use starts with the DS's "✓" (part of its name).
  await chooseFromMenu(pickOf(page), page.getByRole('menuitemcheckbox', { name: new RegExp(`^(?:✓\\s*)?${escape(long)}`) }))
  await expectPicked(page, long)
}

export default defineStage({
  proves:
    'the order page’s dock: every scope (This order, General, All of) in ONE card — the pick in the one-row Head, a body that scrolls alone, the foot in view at 40 %, a third and 375 px; the scope kept across tabs, Amend and a reload, This order on an arrival; five picks write the address with no router request; Answer opens the line’s thread with the box focused (Reply on the customer’s line, Office note on a note); the keyboard walk; light and dark',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const { page } = sales
    const alphaId = await flow.seedId('party:P1')
    const customer = BRAND_ALPHA.tradeName // owr-s1-26: the order's partyName is the short name (the band's "Brand Alpha", S2 #2485)

    const order = await flow.step('set-up: P1 as Brand Alpha with its portal buyer, an order for A, an office note in A’s general thread', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      const made = await flow.write(
        page,
        'POST',
        '/sales/orders/manual',
        {
          companyId: flow.companyId,
          partyId: alphaId,
          customerRef: DOCK_REF,
          promiseDate: day(45),
          depositPct: null,
          lines: [{ styleId: await flow.seedId('product:style:JKT-01'), colourwayId: await flow.seedId('product:colourway:JKT-01:BLK'), sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 2 }] }],
        },
        201,
      )
      await flow.write(page, 'POST', `/threads/Party/${alphaId}/notes`, { body: GENERAL_NOTE, mentions: [], attachments: [] }, 201)
      return { id: made.order.id as string, number: made.order.number as string } satisfies Made
    })

    await flow.step('customer A writes in its order’s conversation (the band’s Chat → the Chat panel)', async () => {
      const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      await alpha.go(`/orders/${order.id}`)
      const dock = await openBandChat(alpha.page) // owb-po-f1f / f4b: the band's Chat → the top bar's Chat panel at the order
      await portalBox(dock, 'mention').fill(FROM_ALPHA) // owr-s1-26: an order's chat in the panel — the @ box
      await dock.getByRole('button', { name: RTP('send'), exact: true }).click()
      await seen(dock.getByText(FROM_ALPHA), 60_000)
      await flow.settle()
    })

    // owb-of-lm22 → owr-s1-4: every arrival has the chat closed; the person opens it with the band's Chat — the panel, at every width.
    const go = async (search = '') => {
      await sales.go(`/sales/orders/${order.id}${search}`)
      await openRecordChat(page)
    }

    await flow.step('1 · every scope in ONE card in the panel: the pick in the head’s ⋮, the body that scrolls alone, the foot in view (400, 320 – 760 by the edge)', async () => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await go('?tab=overview')
      await seen(pickOf(page), 60_000)
      await expectCard(page, 'This order · 400', 'thread')
      await expectWidths(page, 'This order · 1440')
      await expectBodyScrolls(page, 'This order', 'thread')
      await pick(page, OD('record.dock.general', { customer }))
      await expectCard(page, 'General · 400', 'thread')
      await seen(cardOf(page).getByText(GENERAL_NOTE))
      await pick(page, OD('record.dock.all', { customer }))
      await expectCard(page, 'All of · 400', 'all')
      await expect(feedHead(page).locator('.fw-cp-hsub')).toContainText(lead(HEAD('allOf.line_other'))) // "Read only · N threads" (the panel head's sub line)
      await expect(cardOf(page).locator('.fw-rt-foot')).toContainText(`${OD('record.dock.readOnly')}. ${OD('record.dock.writeIn')}`)
      await seen(allItem(page, FROM_ALPHA), 60_000)
      await expectBodyScrolls(page, 'All of', 'all')
      await flow.shot(page, 'dock-all-forty')
      // Lines: the same panel and width beside the grid tab (no per-tab width any more); the page keeps 600.
      await go('?tab=lines&thread=all')
      await expectCard(page, 'All of · Lines', 'all')
      await pick(page, OD('record.dock.order'))
      await expectCard(page, 'This order · Lines', 'thread')
      expect(Math.round((await boxOf(page.locator('.fw-office-page'))).width), 'Lines keeps 600 beside the panel').toBeGreaterThanOrEqual(600)
      await flow.shot(page, 'dock-order-third')
    })

    await flow.step('2 · the scope stays across tabs, Change the lines and a reload; an arrival from the orders list starts on This order', async () => {
      await go('?tab=overview')
      await pick(page, OD('record.dock.all', { customer }))
      await page.waitForURL(/[?&]thread=all/)
      const tabs = page.getByRole('navigation', { name: OD('record.tabsLabel'), exact: true })
      for (const tab of ['tab.lines', 'tab.production', 'tab.money']) {
        await tabs.getByRole('link', { name: startsWith(OD(tab)) }).click()
        await page.waitForURL(new RegExp(`[?&]tab=${tab.slice(4)}`))
        await expect(page, `${OD(tab)} keeps All of`).toHaveURL(/[?&]thread=all/)
        await seen(feedHead(page))
      }
      // F-OL-05: Change the lines (the band's ⋯) lands on Lines — no edit mode, the table changes in place — the scope kept.
      await tabs.getByRole('link', { name: startsWith(OD('tab.overview')) }).click()
      await page.waitForURL(/[?&]tab=overview/)
      const more = page.getByRole('button', { name: OD('record.more'), exact: true }).first()
      const change = page.getByRole('menuitem', { name: startsWith(OD('lineMenu.changeLines')) })
      await more.click()
      if ((await change.count()) > 0 && (await change.first().isEnabled())) {
        await change.first().click()
        await page.waitForURL(/[?&]tab=lines/)
        await expect(page, 'Change the lines keeps All of').toHaveURL(/[?&]thread=all/)
        await seen(feedHead(page))
        // F-OL-06 (Order LINES lane): one size typed in the table shows the save bar at the bottom; the dock does not move for it.
        // Session 2 (N2–N10, #3257 / #3269): THE lines grid — ONE row per size; the pieces of size 50 typed in its cell show the bar at
        // the foot ("1 change not saved · Undo · Discard · Review and save…"). Earlier: one Sizes cell per line, a press for the boxes.
        const before = await boxOf(cardOf(page))
        const grid = linesGrid(page)
        const line = ((await flow.read(page, `/sales/orders/${order.id}`)).order.lines as { id: string; sizes: { size: string }[] }[]).find((entry) => entry.sizes.some((size) => size.size === '50'))!
        const size50 = gridCell(grid, sizeRowId(line.id, '50'), 'pieces')
        await expect(size50).toHaveText('2', { timeout: 60_000 })
        await typeInCell(grid, sizeRowId(line.id, '50'), 'pieces', '3')
        const bar = changesBar(page, 1)
        await seen(bar)
        await expect(size50).toContainText('3')
        const after = await boxOf(cardOf(page))
        for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(after[side] - before[side]), `the dock's ${side} while the bar shows`).toBeLessThanOrEqual(1)
        await flow.shot(page, 'dock-with-save-bar')
        // Discard on the bar empties it: the typed pieces go, the cell says the line's own again. The design's bar (design 4: Undo ·
        // Discard · Review and save…) asks nothing first — Undo is beside it; the old bar asked "Discard 1 change?".
        await bar.getByRole('button', { name: LG('changes.discard'), exact: true }).click()
        await expect(bar).toHaveCount(0)
        await expect(size50).toHaveText('2')
        await expect(page, 'Discard keeps All of').toHaveURL(/[?&]thread=all/)
      } else {
        await page.keyboard.press('Escape')
        test.info().annotations.push({ type: 'not here', description: 'Changing the lines is held on this order (its state): the scope across the door is held by the unit tests of F-OP-210' })
      }
      await reloadSettled(page)
      await openRecordChat(page) // owb-of-lm22 → owr-s1-4: a reload arrives with the panel closed too
      await seen(feedHead(page), 60_000)
      await expectPicked(page, OD('record.dock.all', { customer }))
      // An arrival from outside (the list) has no scope: This order.
      await sales.go(`/sales/orders?q=${encodeURIComponent(DOCK_REF)}`)
      // owb-of-f1d: the office orders sheet (lib/orders-sheet, owb-of3) opens an order from its number, a button (its door), not a link.
      await page.getByRole('button', { name: order.number, exact: true }).first().click()
      await page.waitForURL(new RegExp(`/sales/orders/${order.id}`))
      await expect(page).not.toHaveURL(/[?&]thread=/)
      await openRecordChat(page) // owb-of-lm22 → owr-s1-4
      await expectPicked(page, OD('record.dock.order'), 60_000)
    })

    await flow.step('3 · no loop: five picks over 10 s — no router request, no document, at most 6 writes of the address', async () => {
      await go('?tab=overview')
      await seen(pickOf(page), 60_000)
      await page.waitForTimeout(3_000) // the page's own first reads and a build's prefetches are done before the window opens
      const seenNow = await routerActivity(page, 10_000, async () => {
        await pick(page, OD('record.dock.general', { customer }))
        await pick(page, OD('record.dock.all', { customer }))
        await pick(page, OD('record.dock.order'))
        await pick(page, OD('record.dock.all', { customer }))
        await pick(page, OD('record.dock.general', { customer }))
      })
      const said = seenNow.lines.join('\n')
      // F-OP-209: a pick is the frame's ONE history write — the server is never asked for the page again.
      expect(seenNow.router, said).toBe(0)
      expect(seenNow.documents, said).toBe(0)
      // op-fx4: a pick is ONE write of the address; Next 16 echoes each write once to the same address (routerActivity `writes`).
      expect(seenNow.writes, said).toBeLessThanOrEqual(6)
      expect(seenNow.navigations, said).toBeLessThanOrEqual(2 * seenNow.writes)
      await expect(page).toHaveURL(/[?&]thread=general/)
    })

    await flow.step('4 · Answer: A’s line → This order with the box focused on a reply; the general note → General, Office note', async () => {
      await go('?tab=overview&thread=all')
      // tw- T.3 (W2.5): Answer is the bubble's menu row "Answer in its thread".
      const line = allItem(page, FROM_ALPHA)
      await seen(line, 60_000)
      await fromBubbleMenu(page, line, CARD('menu.answerThere'))
      // The answer is in place once the box names its message. Before that the panel, which just opened, has the cursor in the box already.
      const replying = cardOf(page).getByRole('group', { name: startsWith(lead(BOX('link.replying'))) })
      await seen(replying, 60_000)
      // owr-s1-26: the focus first — expectPicked opens the head's ⋮ (the pick lives there since owr-s1-4) and Esc gives the focus to it.
      await expectCursorStays(page)
      await expectPicked(page, OD('record.dock.order'))
      // W2.3: the audience chip (its name "Who reads what you write: …") and the box's data-mode say it is a reply, not an office note.
      await expect(cardOf(page).locator('.fw-rt-composer').first(), 'a reply, not an office note').not.toHaveAttribute('data-mode', 'note')
      await expect(cardOf(page).locator('.fw-rt-composer').first(), 'the customer reads it').toHaveAttribute('data-reader', 'customer')
      // The tabs on the box (pressed = in use): the customer's, not "Office only".
      await expect(customerChip(cardOf(page)).first(), 'the customer’s tab in use').toHaveAttribute('aria-pressed', 'true')
      await expect(audienceChip(cardOf(page)).first(), '"Office only" not in use').not.toHaveAttribute('aria-pressed', 'true')
      await seen(replying)
      await flow.shot(page, 'answer-reply')

      await go('?tab=overview&thread=all')
      const note = allItem(page, GENERAL_NOTE)
      await seen(note, 60_000)
      await fromBubbleMenu(page, note, CARD('menu.answerThere'))
      await expect(cardOf(page).locator('.fw-rt-composer').first(), 'an office note').toHaveAttribute('data-mode', 'note', { timeout: 60_000 })
      await expectCursorStays(page) // owr-s1-26: before the ⋮
      await expectPicked(page, OD('record.dock.general', { customer }))
      await expect(cardOf(page).locator('.fw-rt-composer').first()).toHaveAttribute('data-mode', 'note')
      await expect(cardOf(page).locator('.fw-rt-composer').first(), 'the office alone reads it').toHaveAttribute('data-reader', 'office')
      await expect(audienceChip(cardOf(page)).first(), '"Office only" in use').toHaveAttribute('aria-pressed', 'true')
      // Leave the box empty: nothing is written by this check.
      await page.keyboard.press('Escape')
    })

    await flow.step('5 · the keyboard walk of All of; light and dark; the phone (375: the panel over the page, back to the list)', async () => {
      await go('?tab=overview&thread=all')
      // tw- T.3 (W2.5): the messages are the thread's bubbles (oldest at the top); J / K walk them, one tab stop.
      const lines = cardOf(page).locator('article.fw-aoc-item')
      await seen(lines.first(), 60_000)
      expect(await lines.count(), 'two messages at least to walk').toBeGreaterThanOrEqual(2)
      await lines.first().focus()
      await page.keyboard.press('j')
      await expect(lines.nth(1)).toBeFocused()
      await page.keyboard.press('k')
      await expect(lines.first()).toBeFocused()
      // The keys are said in the foot's ONE info icon.
      await expect(cardOf(page).locator('.fw-rt-foot .info')).toHaveAttribute('aria-label', RT('allOfCustomer.keysTip'))

      await page.emulateMedia({ colorScheme: 'dark' })
      await expectCard(page, 'All of · dark', 'all')
      await flow.shot(page, 'dock-all-dark')
      await page.emulateMedia({ colorScheme: 'light' })

      // owr-s1-4 — the phone: the panel lies over the page, the full width (no edge), the same card; its back arrow goes to the list
      // (no full-width `?thread=open` view any more); the order's row opens the same card again, on the scope the page kept.
      await page.setViewportSize({ width: 375, height: 812 })
      await seen(page.locator('aside.fw-cp.is-phone'), 30_000)
      // owr-s1-26: the drag edge by its name — the feed's "N unread messages" line is a separator too.
      await expect(dockOf(page).getByRole('separator', { name: CHAT('office.edge'), exact: true })).toHaveCount(0)
      expect(Math.round((await boxOf(dockOf(page))).width), 'the panel is the full width at 375').toBe(375)
      await expect(page.locator('.fw-rcf[data-view="thread"]')).toHaveCount(0)
      await expectCard(page, 'All of · 375', 'all')
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll at 375').toBeLessThanOrEqual(375)
      await flow.shot(page, 'dock-all-phone')
      await cardOf(page).getByRole('button', { name: CHAT('office.back'), exact: true }).click()
      await seen(dockOf(page).getByRole('tablist', { name: CHAT('list.show'), exact: true }), 30_000)
      await dockOf(page).locator(`button.fw-cp-row[data-chat="SalesOrder:${order.id}"]`).click()
      await seen(feedHead(page), 30_000)
      await expect(page).toHaveURL(/[?&]thread=all/)
      await page.setViewportSize({ width: 1440, height: 900 })
      // The ⋮ never folds away on All of (D6); in the panel it has no Width rows (the edge is the width) — the pick's rows lead it.
      await go('?tab=overview&thread=all')
      await expect(feedHead(page).getByRole('button', { name: HEAD('width.label'), exact: true })).toHaveCount(0)
      await feedHead(page).getByRole('button', { name: HEAD('more.label'), exact: true }).click()
      await expect(page.getByRole('menuitem', { name: startsWith(HEAD('width.reset')) })).toHaveCount(0)
      await seen(page.getByRole('menuitemcheckbox', { name: new RegExp(`^(?:✓\\s*)?${escape(OD('record.dock.all', { customer }))}`), checked: true }))
      await page.keyboard.press('Escape')
    })

    await flow.step('6 · pt-t (S.6): customer A answers our message in its Chat panel with a quote; the office reads the reply with that quote', async () => {
      // set-up (no screen writes it here): ONE message of ours in the order's portal conversation.
      await flow.write(page, 'POST', `/threads/SalesOrder/${order.id}/replies`, { body: FROM_OFFICE, attachments: [] }, 201)
      const alpha = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      await alpha.page.setViewportSize({ width: 1440, height: 900 })
      await alpha.go(`/orders/${order.id}`)
      const dock = await openBandChat(alpha.page) // owb-po-f1f / f4b: the band's Chat → the top bar's Chat panel at the order
      // Our message, its ONE menu (the arrow on hover) › Reply: the reply bar names it, the box takes the focus.
      const ours = dock.locator('article.fw-rt-msg').filter({ hasText: FROM_OFFICE })
      await seen(ours, 60_000)
      await fromBubbleMenu(alpha.page, ours, CARD('menu.reply'))
      await seen(dock.getByRole('group', { name: startsWith(lead(BOX('link.replying'))) }))
      const box = portalBox(dock, 'mention')
      await expect(box, 'Reply puts the focus in the box').toBeFocused({ timeout: 30_000 })
      await box.fill(REPLY_FROM_ALPHA)
      await dock.getByRole('button', { name: RTP('send'), exact: true }).click()
      // The posted reply shows the quote of what it answers (from its own link), a button that goes to it.
      const reply = dock.locator('article.fw-rt-msg').filter({ hasText: REPLY_FROM_ALPHA })
      await seen(reply, 60_000)
      const quote = reply.locator('button.fw-rt-quote')
      await expect(quote).toHaveAttribute('aria-label', startsWith(lead(CARD('quote.label'))))
      await expect(quote.locator('.fw-rt-quote-text')).toContainText(FROM_OFFICE)
      await expect(dock.getByRole('group', { name: startsWith(lead(BOX('link.replying'))) }), 'the bar goes once the reply went').toHaveCount(0)
      await flow.shot(alpha.page, 'portal-reply-quoted')
      await flow.settle()

      // The office reads the reply with that quote in This order.
      await go('?tab=overview')
      await seen(pickOf(page), 60_000)
      await pick(page, OD('record.dock.order'))
      await expectPicked(page, OD('record.dock.order'))
      const row = cardOf(page).locator('article.fw-rt-msg').filter({ hasText: REPLY_FROM_ALPHA })
      await seen(row, 60_000)
      await expect(row.locator('button.fw-rt-quote .fw-rt-quote-text')).toContainText(FROM_OFFICE)
      await flow.shot(page, 'office-reply-quoted')
    })

    test.info().annotations.push(
      { type: 'not here', description: 'a project’s scope: no project links the order of this world' },
      { type: 'not here', description: 'a work order’s notes in the dock: 10-work-order checks them on the W1 order once it has one' },
      { type: 'not here', description: 'a file opened from the body while All of shows: no body file of this order opens through the dock before 14-ship (a proof of delivery); the ask is held by the unit tests of F-OP-212' },
    )
  },
})
