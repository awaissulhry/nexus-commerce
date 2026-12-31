import { deflateSync } from 'node:zlib'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { AIM_MS, LOOK_MS, SAME_PLACE_PX } from '../../../src/lib/second-tap/second-tap'
import { words } from './words' // op-fx11

/**
 * Small helpers for the design system's parts the stages meet on every screen (B-W1-06): the open dialog, the date
 * field (typed, or a button with a calendar), a held button (aria-disabled with its reason), today's dates in the
 * plant's zone, and a made-up one-page PDF for every upload.
 */

/** The dialog on top (a Modal is role=dialog, named by its title). */
export const dialog = (page: Page): Locator => page.getByRole('dialog').filter({ visible: true }).last()

/** Today in Europe/Rome as YYYY-MM-DD, `days` later. */
export function day(days = 0): string {
  const at = new Date(Date.now() + days * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/**
 * Gives a date field the day `iso` (YYYY-MM-DD), by its label. Where a day can be typed (src/lib/date-field) it is typed, as a person does. The design system's own
 * field is a button: its calendar opens, "Previous month" / "Next month" lead to the month, and the day is pressed (named by its long en-GB date).
 */
export async function pickDate(scope: Page | Locator, label: string | RegExp | Locator, iso: string): Promise<void> {
  const page = 'page' in scope ? scope.page() : scope
  const name = typeof label === 'string' ? new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : label instanceof RegExp ? label : null
  const field = name ? scope.getByRole('textbox', { name }).or(scope.getByRole('button', { name })).first() : (label as Locator)
  if ((await field.evaluate((part) => part.tagName)) === 'INPUT') {
    const typed = iso.split('-').reverse().join('/')
    await field.fill(typed)
    await field.press('Tab')
    await expect(field, 'the day that was typed stands in its field').toHaveValue(typed)
    return
  }
  await field.click()
  // os-fx5: a DateField given an aria label names its calendar by it (DS DateField: `aria-label={ariaLabel ?? words.pickDate}`).
  await chooseDate(page, iso, typeof label === 'string' ? label : undefined)
}

/**
 * Picks `iso` in the open calendar ("Pick a date", or — os-fx5 — the field's own aria label `named` when it has one): to its month,
 * then its day.
 */
export async function chooseDate(page: Page, iso: string, named?: string): Promise<void> {
  const generic = page.getByRole('dialog', { name: /Pick a date|date/i })
  const pop = (named ? page.getByRole('dialog', { name: named, exact: true }).or(generic) : generic).last()
  await pop.waitFor({ state: 'visible' })
  const [year, month, date] = iso.split('-').map(Number)
  const name = await page.evaluate(([y, m, d]) => new Date(y!, m! - 1, d!).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), [year, month, date])
  const target = (year! * 12 + month! - 1) as number
  for (let turn = 0; turn < 80; turn++) {
    const button = pop.getByRole('button', { name: new RegExp(`^${name.replace(',', ',?')}$`) })
    if ((await button.count()) > 0) {
      await button.first().click()
      return
    }
    const header = (await pop.innerText()).toLowerCase()
    const shown = /([a-z]+) (\d{4})/.exec(header.split('\n').find((line) => MONTHS.some((m) => line.includes(m))) ?? '')
    const at = shown ? Number(shown[2]) * 12 + MONTHS.indexOf(shown[1]!) : target - 1
    await pop.getByRole('button', { name: at < target ? 'Next month' : 'Previous month' }).click()
  }
  throw new Error(`could not reach ${iso} in the date picker`)
}

/** A made-up one-page PDF that every viewer opens (the stores keep the bytes; nothing reads them as a document). */
export function pdf(title: string): { name: string; mimeType: string; buffer: Buffer } {
  const objects = ['%PDF-1.4', '1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj', '2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj', '3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 200 200]>> endobj', `% made-up document of the browser golden flow: ${title}`]
  let text = `${objects.join('\n')}\n`
  const xref = text.length
  text += `xref\n0 4\n0000000000 65535 f \ntrailer <</Size 4 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return { name: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(text) }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes: Buffer): number => {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}
/** A made-up picture: a real 1×1 RGB PNG of one colour, any reader decodes it (each photo its own colour, so each has its own bytes). */
export function png(name: string, rgb: readonly [number, number, number]): { name: string; mimeType: string; buffer: Buffer } {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const pixels = deflateSync(Buffer.from([0, ...rgb]))
  const buffer = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
  return { name, mimeType: 'image/png', buffer }
}

/** Where the last press of a page was, and when. */
const lastPress = new WeakMap<Page, { readonly x: number; readonly y: number; readonly at: number }>()

/**
 * The floor never lets two different acts answer one place, one right after the other (src/floor/frame/same-place.ts: "Next", then "I have
 * read it" where the finger still is). What stands there now is pale for up to three seconds and is there again by itself. A person waits for
 * it, and so does a stage; elsewhere on the page the first moment is enough.
 */
async function whenItAnswers(button: Locator): Promise<void> {
  const page = button.page()
  const last = lastPress.get(page)
  if (!last || !new URL(page.url()).pathname.startsWith('/floor')) return
  const box = await button.boundingBox()
  if (!box || last.x < box.x || last.x > box.x + box.width || last.y < box.y || last.y > box.y + box.height) return
  await page.waitForTimeout(Math.max(0, last.at + 800 - Date.now()))
  // The floor looks every tenth of a second what stands there now. A button that came just now is not pale yet: asked in that moment it seems to answer,
  // and the press on it is lost (2 of 40 in a trial). A person needs longer than that to see it.
  if (Date.now() - last.at < 3_300) await page.waitForTimeout(250)
  await expect(button, 'pale while it does not answer yet').not.toHaveAttribute('data-not-yet', 'true', { timeout: 10_000 })
}

/** So long a stage lets a new button stand before it presses it at the place of the press before: as long as reading takes, and the app's own looks. */
const READ_MS = AIM_MS + 150
/**
 * On every page a press at the place of the one before does not count on a button that only just came there: nobody read it
 * (src/lib/second-tap/second-tap.ts). A stage is quicker than any person, and by chance a window shows its button where the row was that opened it:
 * then the stage waits until the window stands still, and as long as reading takes. No longer: a page that holds a button back for more is a fault.
 */
async function whenItIsRead(button: Locator, timeout = 30_000): Promise<void> {
  const page = button.page()
  const last = lastPress.get(page)
  if (!last || Date.now() - last.at > LOOK_MS) return
  await button.click({ trial: true, timeout })
  const box = await button.boundingBox()
  if (box && Math.hypot(box.x + box.width / 2 - last.x, box.y + box.height / 2 - last.y) <= SAME_PLACE_PX + 8) await page.waitForTimeout(READ_MS)
}

/** Clicks a button once it is no longer held; a held one fails with the reason it gives (aria-description). */
export async function press(button: Locator, timeout = 30_000): Promise<void> {
  await button.waitFor({ state: 'visible', timeout })
  try {
    await expect(button).toBeEnabled({ timeout })
  } catch (error) {
    const reason = (await button.getAttribute('aria-description').catch(() => null)) ?? (await button.getAttribute('title').catch(() => null))
    throw new Error(`the button "${await button.innerText().catch(() => '?')}" stays held${reason ? `: ${reason}` : ''}`, { cause: error })
  }
  await whenItAnswers(button)
  await whenItIsRead(button)
  await clickHere(button)
}

/** The click itself; where and when is remembered for the next one. The click brings the button into sight first: so its place is asked after that. */
async function clickHere(button: Locator, options?: { readonly timeout: number }): Promise<void> {
  // As a click without the click: it scrolls, and asks for the button anew when a list is drawn again under it (scrollIntoViewIfNeeded gives up then).
  await button.click({ ...options, trial: true })
  const box = await button.boundingBox()
  await button.click(options)
  if (box) lastPress.set(button.page(), { x: box.x + box.width / 2, y: box.y + box.height / 2, at: Date.now() })
}

/**
 * Waits for the answer of the API call a screen action makes, and returns its JSON (the screen did the call). A 403 is
 * passed over: a write that needs a fresh step-up answers 403 first, the screen asks the code and sends it again.
 */
export async function answerOf(page: Page, method: string, path: RegExp, action: () => Promise<unknown>, status = /^2/): Promise<Record<string, any>> {
  const matches = (entry: import('@playwright/test').Response) => entry.request().method() === method && path.test(new URL(entry.url()).pathname.replace(/^\/api/, '')) && entry.status() !== 403
  const [response] = await Promise.all([page.waitForResponse(matches, { timeout: 60_000 }), action()])
  const body = await response.json().catch(() => ({}))
  expect(String(response.status()), `${method} ${response.url()}: ${JSON.stringify(body).slice(0, 400)}`).toMatch(status)
  return body as Record<string, any>
}

/**
 * Opens a DS Menu by its trigger and picks an item. A grid that draws its rows again (a save, a live update) closes a menu
 * opened on one of its rows, so the menu is opened again until the item is picked.
 *
 * `opens`: what the item opens, where the new page has no such item any more. On a slow machine a press may open its page and
 * still be told "too late"; so before every further try this is looked for: it stands there = the press is done.
 */
export async function chooseFromMenu(trigger: Locator, item: Locator, opens?: Locator): Promise<void> {
  let pressed = false
  await expect(async () => {
    if (pressed && opens && (await opens.isVisible())) {
      // A try that came too early may have opened the new page's own menu: it is closed again.
      if ((await trigger.getAttribute('aria-expanded')) === 'true') await trigger.press('Escape')
      return
    }
    if (!(await item.isVisible())) await clickHere(trigger)
    pressed = true
    await item.waitFor({ state: 'visible', timeout: 3_000 })
    await whenItIsRead(item, 3_000)
    await clickHere(item, { timeout: 3_000 })
  }).toPass({ timeout: 45_000 })
}

// ---- op-fx11 (F-OP-302, end check run 7's 07-order): a pill of the record band, read where a person reads it ----------------------------
const FRAME = words('record-frame')
const escapeText = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The band's "+N", named "N more details: show the details" (one or several). */
const FOLD_NAME = new RegExp(`^(?:${[1, 2].map((count) => escapeText(FRAME('details.more', { count })).replace(String(count), '\\d+')).join('|')})$`)

/**
 * The record band (RecordFrame) folds the pills that do not fit its track behind "+N": a folded pill stays in the track only to be
 * measured again (hidden, inert, aria-hidden), and a text locator still finds it there. So the pill is read where it is drawn: in the
 * band when it fits, else in Details, which "+N" opens (the count must be there). Details is closed again; returns where it was read.
 */
export async function expectBandPill(page: Page, text: string | RegExp, timeout = 30_000): Promise<'band' | 'details'> {
  const band = page.locator('.fw-rcf-meta, .fw-rcf-dchips') // owb-of-lm20: the design band (order page, Draft/Sent page) draws its chips whole, no fold
  const details = page.getByRole('dialog', { name: FRAME('details.title'), exact: true })
  let where = 'band' as 'band' | 'details' // set inside the retried read
  await expect(async () => {
    if (!(await details.isVisible())) {
      if ((await band.getByText(text).filter({ visible: true }).count()) > 0) {
        where = 'band'
        return
      }
      await band.getByRole('button', { name: FOLD_NAME }).first().click({ timeout: 2_000 })
    }
    await expect(details.getByText(text).first()).toBeVisible({ timeout: 2_000 })
    where = 'details'
  }).toPass({ timeout })
  if (where === 'details') {
    await page.keyboard.press('Escape')
    await expect(details).toHaveCount(0)
  }
  return where
}
// ---- end op-fx11

/** Marks a part of a stage the screens do not do yet (done through the API instead), in the report. */
export function byApi(what: string): void {
  test.info().annotations.push({ type: 'by API', description: what })
}

/**
 * fx-12 (the customer page that reloaded itself, 2026-11-19): what a page asks over `ms` after `action` (its arrival) — the main
 * frame's navigations, the documents it loads and the Next router's own requests (`rsc: 1`: navigations, prefetches, refreshes,
 * connectivity checks). A page at rest asks a handful; a loop asks hundreds.
 * op-fx4 (F-OP-218): `writes` = the navigations to another address than the one before (the page's own history writes). Next 16's
 * app router echoes each `history.replaceState` / `pushState` of a page with one of its own to the SAME address (its HistoryUpdater
 * stores the router's tree in the entry's state, node_modules/next/dist/client/components/app-router.js): one pick of the dock's
 * scope is one write and two navigations.
 * `ahead` = what the router brings before anybody asks: the page behind each link in sight, once (`next-router-prefetch`). It comes when the browser
 * finds time, on a slow machine long after the arrival, so it is no read of the page itself; `mostOneAddress` counts it too.
 */
export async function routerActivity(page: Page, ms: number, action: () => Promise<unknown>): Promise<{ navigations: number; writes: number; documents: number; router: number; ahead: number; mostOneAddress: number; lines: string[] }> {
  // fx-13: `mostOneAddress` = the most times ONE address (method + path + query) was asked by the router. A loop asks the same
  // address again and again; a production build (`next start`) prefetches each visible link once, so the total alone is no sign.
  const seen = { navigations: 0, writes: 0, documents: 0, router: 0, ahead: 0, mostOneAddress: 0, lines: [] as string[] }
  const perAddress = new Map<string, number>()
  const started = Date.now()
  let address = page.mainFrame().url()
  const note = (what: string) => seen.lines.length < 40 && seen.lines.push(`${((Date.now() - started) / 1000).toFixed(2)} ${what}`)
  const onNavigated = (frame: import('@playwright/test').Frame) => {
    if (frame !== page.mainFrame()) return
    seen.navigations += 1
    const now = frame.url()
    if (now !== address) seen.writes += 1
    note(`navigated ${new URL(now).search}${now === address ? ' (same address)' : ''}`)
    address = now
  }
  const onRequest = (request: import('@playwright/test').Request) => {
    if (request.resourceType() === 'document') {
      seen.documents += 1
      note(`document ${new URL(request.url()).pathname}`)
    } else if (request.headers()['rsc'] === '1') {
      const ahead = request.headers()['next-router-prefetch'] !== undefined
      seen[ahead ? 'ahead' : 'router'] += 1
      const url = new URL(request.url())
      const search = url.search.replace(/[&?]_rsc=[^&]*/, '')
      const key = `${request.method()} ${url.pathname}${search}`
      const count = (perAddress.get(key) ?? 0) + 1
      perAddress.set(key, count)
      seen.mostOneAddress = Math.max(seen.mostOneAddress, count)
      note(`${ahead ? 'ahead' : 'router'} ${request.method()} ${url.pathname}${search}`)
    }
  }
  page.on('framenavigated', onNavigated)
  page.on('request', onRequest)
  try {
    await action()
    await page.waitForTimeout(Math.max(0, ms - (Date.now() - started)))
  } finally {
    page.off('framenavigated', onNavigated)
    page.off('request', onRequest)
  }
  return seen
}

// ---- The writing box of every chat: who reads it are the TABS that stand on it (the pressed one and the box are one coloured shape): the
// customer by its name ("<name> · by email" when it goes by mail and the portal is offered too), "Office only", "Floor". The customer's two ways (in the
// portal · by email) are rows of the box's "+", the one in use ticked. The box says the way it is in (`data-mode` note | portal |
// reply) and who reads it (`data-reader` office | customer | floor | bridge).
const COMPOSER = words('record-thread-composer')
const PLUS = [COMPOSER('plus.label'), words('record-thread-attach')('clip.label')]
const readerTabs = (scope: Page | Locator): Locator => scope.getByRole('group', { name: COMPOSER('modeLabel'), exact: true })
/** "Office only" (a press) — kept under its old name for the stages that call it (th5-projects, th6-records, th8-dock). */
export const audienceChip = (scope: Page | Locator): Locator => readerTabs(scope).getByRole('button', { name: new RegExp(`^${escapeText(COMPOSER('aud.office'))}`) })
/** The customer's tab, by whatever name: the one that is neither the office's nor the floor's. */
export const customerChip = (scope: Page | Locator): Locator => readerTabs(scope).getByRole('button', { name: new RegExp(`^(?!${escapeText(COMPOSER('aud.office'))}|${escapeText(COMPOSER('aud.floor'))})`) })
/** The box's "+": a file, a photo, a saved reply, and the customer's two ways when both are offered. */
export const plusOf = (scope: Page | Locator): Locator => scope.locator('.fw-rt-composer').getByRole('button', { name: new RegExp(`^(?:${PLUS.map(escapeText).join('|')})$`) }).first()
/**
 * A row of the "+": `reply` (by email) or `portal`, whatever the party's name. tw- fx1: the DS draws the row in use with
 * a "✓" before its words (part of its accessible name) — the row may start with it.
 */
const TICK = '(?:✓\\s*)?'
export const audienceRow = (way: 'reply' | 'portal'): RegExp => new RegExp(`^${TICK}${escapeText(COMPOSER(way === 'reply' ? 'modeMenu.reply' : 'modeMenu.portal', { party: '@@' })).replace('@@', '.+')}$`)
export async function chooseAudience(page: Page, scope: Page | Locator, way: 'note' | 'reply' | 'portal'): Promise<void> {
  const tab = (way === 'note' ? audienceChip(scope) : customerChip(scope)).first()
  if ((await tab.getAttribute('aria-pressed')) !== 'true') await tab.click()
  await expect(tab).toHaveAttribute('aria-pressed', 'true')
  const box = scope.locator('.fw-rt-composer').first()
  if ((await box.getAttribute('data-mode')) !== way) await chooseFromMenu(plusOf(scope), page.getByRole('menuitemcheckbox', { name: audienceRow(way as 'reply' | 'portal') }))
  await expect(box).toHaveAttribute('data-mode', way)
  // Who reads it is held every time a stage is about to write: a note for the office never goes to the customer.
  await expect(box, 'who reads what is written now').toHaveAttribute('data-reader', way === 'note' ? 'office' : 'customer')
}
// ---- end tw- T.3

// ---- owb-of-lm22 (after owb-of-lm16, #2185) → owr-s1-4: every record page's chat is closed on arrival and lives in the ONE chat panel --
/** The record's conversation in the chat panel: the frame portals the page's thread into the panel's record host (ONE card). */
export const recordChatCard = (page: Page): Locator => page.locator('aside.fw-cp .fw-cp-record section.fw-rt-column.is-docked')

/**
 * Opens the record page's chat in the ONE chat panel when it is closed — the band's Chat ("Chat", "Chat · n new") where the band draws it,
 * else the top bar's Chat (it opens at the page's record) — as a person opens it, and returns the panel's card. An open one stays.
 * The office record frame with the panel is `.fw-rcf.is-panel` (no dock beside the page).
 */
export async function openRecordChat(page: Page): Promise<Locator> {
  const frame = page.locator('.fw-rcf.is-panel').first()
  await expect(frame).toBeVisible({ timeout: 60_000 })
  const card = recordChatCard(page)
  // An address that names a conversation opens the chat by itself, a moment after the page stands: a press in that moment would close it again.
  if (new URL(page.url()).searchParams.has('thread')) await card.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
  if ((await card.count()) > 0) return card
  const band = page.locator('.fw-rcf-hdr, .fw-rcf-dband').getByRole('button', { name: new RegExp(`^${escapeText(FRAME('thread.button'))}`) }).first()
  if ((await band.count()) > 0) await band.click()
  else await page.locator('header[role="banner"] .fw-topbar-chat').click()
  await expect(card).toBeVisible({ timeout: 60_000 })
  return card
}

/**
 * Types into a cell of a table as a person does: a double click opens its field. When the table draws itself anew in that very moment (it is read
 * again after the save of the cell before), the click is lost or the field closes, and the person clicks again: so does this.
 */
export async function typeIntoCell(cell: Locator, field: Locator, value: string): Promise<void> {
  await expect(async () => {
    if (!(await field.isVisible())) await cell.dblclick({ timeout: 5_000 })
    await field.fill(value, { timeout: 3_000 })
    await expect(field).toHaveValue(value, { timeout: 1_000 })
  }).toPass({ timeout: 45_000 })
}
