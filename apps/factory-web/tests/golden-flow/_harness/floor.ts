import { existsSync, mkdirSync } from 'node:fs'
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { gotoSettled, type Flow } from './flow'
import { answerOf, dialog, press } from './ui'
import { startsWith, words } from './words'

/**
 * The floor of the browser golden flow (B-W1-06): the tablets (one browser context each, 1024×768, its own device
 * cookie and IndexedDB queue) enrolled through the office (Admin › Devices: the admin makes the set-up link, the tablet
 * opens it), the floor workers made in Admin › Users (badge and temporary PIN, a fresh code for the step-up), and the
 * worker's sign-in on the tablet: the badge scanned like a scanner (a fast burst + Enter), the PIN on the pad, a PIN of
 * their own the first time, then the worker notice read and acknowledged. Everything in English (the worker's language).
 *
 * The admin does the set-up: the floor_supervisor template holds neither companies.view, sites.view nor roles.view, so
 * Devices and Users hold "Enrol a device" and "Add floor worker" for it ("Add a site first") — a gap of the role, not of
 * the screens (noted in the stage reports).
 */

export interface TabletSpec {
  /** The station's code (CUT-01 …), or null for the site's warehouse tablet (no station). */
  readonly station: string | null
  readonly name: string
}
export interface WorkerSpec {
  readonly name: string
  /** Role cards to tick in "Add floor worker" (their names start with these words). */
  readonly roles: readonly string[]
  /** The PIN the worker chooses at the first sign-in. */
  readonly pin: string
}
export interface FloorWorker extends WorkerSpec {
  readonly key: string
  readonly id: string
  readonly badge: string
  /** Told by the office to who signs with the PIN; null: chosen at the tablet, after the badge. */
  readonly tempPin: string | null
}
export interface Tablet {
  readonly key: string
  readonly context: BrowserContext
  readonly page: Page
}

export const TABLETS = {
  WH: { station: null, name: 'Warehouse tablet A1' },
  CUT: { station: 'CUT-01', name: 'Tablet · Cutting table 1' },
  SEW: { station: 'SEW-01', name: 'Tablet · Sewing station 1' },
  SEW2: { station: 'SEW-02', name: 'Tablet · Sewing station 2' },
  QC: { station: 'QC-01', name: 'Tablet · Inspection bench 1' },
  PACK: { station: 'PACK-01', name: 'Tablet · Packing bench 1' },
} as const satisfies Record<string, TabletSpec>

export const WORKERS = {
  wh: { name: 'Walter Wh Golden', roles: ['Operator'], pin: '481537' },
  cutter: { name: 'Carla Cutter Golden', roles: ['Operator'], pin: '592648' },
  sewer: { name: 'Sergio Sewer Golden', roles: ['Operator'], pin: '603759' },
  sewer2: { name: 'Sonia Second Golden', roles: ['Operator'], pin: '258316' },
  qc: { name: 'Quinto Qc Golden', roles: ['Operator'], pin: '714860' },
  packer: { name: 'Pia Packer Golden', roles: ['Operator'], pin: '825971' },
  bench: { name: 'Ilaria Bench Golden', roles: ['Floor inspector', 'Team leader'], pin: '936182' },
  leader: { name: 'Lea Leader Golden', roles: ['Team leader'], pin: '147293' },
} as const satisfies Record<string, WorkerSpec>

const tablets = new Map<string, Tablet>()

function floorState(flow: Flow): { tablets: Record<string, { deviceId: string }>; workers: Record<string, FloorWorker>; signedOnce: string[] } {
  return (flow.state.floor ??= { tablets: {}, workers: {}, signedOnce: [] })
}

/** The tablet `key`, enrolled once through Admin › Devices; its cookies and queue kept for an --attach run. */
export async function tablet(flow: Flow, key: keyof typeof TABLETS): Promise<Tablet> {
  const known = tablets.get(key)
  if (known) return known
  const saved = `${flow.out}/tablets/${key}.json`
  const state = floorState(flow)
  const enrolled = state.tablets[key] && process.env.FACTORY_BGF_RESUME === '1' && existsSync(saved)
  const { context, page } = await flow.tabletContext(key, enrolled ? saved : undefined)
  const made: Tablet = { key, context, page }
  tablets.set(key, made)
  flow.onClose(async () => {
    mkdirSync(`${flow.out}/tablets`, { recursive: true })
    await context.storageState({ path: saved, indexedDB: true }).catch(() => {})
  })
  if (!enrolled) await enrol(flow, made, TABLETS[key])
  return made
}

async function enrol(flow: Flow, tablet: Tablet, spec: TabletSpec): Promise<void> {
  const admin = await flow.desk('admin')
  const { page } = admin
  await admin.go('/admin/devices?enrol=1')
  const form = dialog(page)
  await form.getByRole('combobox', { name: 'Site', exact: true }).selectOption({ label: 'Seed plant A1' })
  if (spec.station) {
    const station = form.getByRole('combobox', { name: 'Station', exact: true })
    const label = (await station.locator('option').allInnerTexts()).find((text) => text.trim().startsWith(`${spec.station} · `))
    if (!label) throw new Error(`no station ${spec.station} in the enrolment dialog`)
    await station.selectOption({ label: label.trim() })
  }
  const name = form.getByRole('textbox', { name: 'Name', exact: true })
  await name.fill(spec.name)
  const answer = await answerOf(page, 'POST', /^\/auth\/floor\/devices$/, () => press(form.getByRole('button', { name: 'Create enrolment code' })))
  const url = new URL(answer.enrolment.url as string)
  floorState(flow).tablets[tablet.key] = { deviceId: answer.device.id as string }
  await gotoSettled(tablet.page, `/floor/enrol${url.hash}`)
  const f = words('floor')
  // The binding (step 2 of 5), the install (3 of 5), the kiosk lock (4 of 5: a tablet, never a person's phone), done.
  for (const n of [2, 3, 4]) {
    await expect(tablet.page.getByText(f('enrol.step', { n, total: 5 })).first()).toBeVisible()
    if (n === 4) await expect(tablet.page.getByRole('heading', { name: f('enrol.kiosk.title') })).toBeVisible()
    await press(tablet.page.getByRole('button', { name: f('enrol.continue'), exact: true }))
  }
  await expect(tablet.page.getByText(f('enrol.done.title'), { exact: true }).first()).toBeVisible()
  await press(tablet.page.getByRole('button', { name: 'Go to sign-in' }))
  await expect(form.getByText(/is ready$/).first()).toBeVisible({ timeout: 30_000 })
  await press(form.getByRole('button', { name: 'Done' }))
  await flow.shot(tablet.page, `enrolled-${tablet.key}`)
}

/** The floor worker `key`, made once in Admin › Users with a badge and a temporary PIN (the admin answers the step-up). */
export async function worker(flow: Flow, key: keyof typeof WORKERS): Promise<FloorWorker> {
  const state = floorState(flow)
  if (state.workers[key]) return state.workers[key]!
  const spec = WORKERS[key]
  const admin = await flow.desk('admin')
  const { page } = admin
  await admin.go('/admin/users?audience=floor&new=worker')
  const form = dialog(page)
  await form.getByRole('combobox', { name: 'Site', exact: true }).selectOption({ label: 'Seed plant A1' })
  const language = form.getByRole('combobox', { name: 'Language on the tablet', exact: true })
  await language.selectOption({ label: 'English' })
  for (const role of spec.roles) await form.getByRole('checkbox', { name: new RegExp(`^${role}\\b`) }).check()
  const name = form.getByRole('textbox', { name: 'Name', exact: true })
  await name.fill(spec.name)
  // What was typed and picked holds (the form keeps it when its site list arrives): English on the tablet, the name, the roles.
  await expect(language.locator('option:checked')).toHaveText('English')
  await expect(name).toHaveValue(spec.name)
  for (const role of spec.roles) await expect(form.getByRole('checkbox', { name: new RegExp(`^${role}\\b`) })).toBeChecked()
  // One press makes the worker and their badge. Who signs with the PIN (an inspector) hears a first one right after it; everybody else chooses theirs at the
  // tablet.
  const [made, badge] = await Promise.all([
    answerOf(page, 'POST', /^\/auth\/floor\/workers$/, async () => {
      await press(form.getByRole('button', { name: 'Add and make the badge' }))
      await flow.stepUp(page, admin.person, 6_000)
    }),
    answerOf(page, 'POST', /\/badges$/, async () => {}),
  ])
  const id = (made.worker?.id ?? made.id) as string
  await dialog(page).getByRole('checkbox', { name: 'I printed or saved the badge' }).check()
  await press(dialog(page).getByRole('button', { name: 'Done' }))
  if (badge.signs) {
    await dialog(page).getByRole('checkbox', { name: 'I gave the PIN to the worker' }).check()
    await press(dialog(page).getByRole('button', { name: 'Done' }))
  }
  await expect(page.getByRole('dialog'), 'the window closes with the last code').toHaveCount(0)
  const made_: FloorWorker = { key, ...spec, id, badge: badge.code as string, tempPin: badge.signs ? (badge.pin as string) : null }
  state.workers[key] = made_
  flow.save()
  return made_
}

/** Today's tile Home (a warehouse tablet; a person who does not scan). */
const tileHome = (page: Page): Locator => page.getByRole('group', { name: 'What you can do here' })
/** owr-s5-4 (R6 D8): a production station's tablet opens the basket home at /floor, in the phone's frame. */
const basketHome = (page: Page): Locator => page.locator('.fw-floor-phone')
/** The Home a tablet lands on: the tile Home, or (a production station's tablet) the basket home. */
const anyHome = (page: Page): Locator => tileHome(page).or(basketHome(page))

/**
 * The tablet's tiles, from wherever it is; a floor step starts here. owr-s5-4 (R6 D8): a production station's tablet opens the basket
 * home at /floor and keeps its station's tiles on Me (`/floor/me`, the group named "Me"); a warehouse tablet keeps its tile Home.
 * Gives the group that holds the tiles.
 */
export async function home(page: Page): Promise<Locator> {
  await gotoSettled(page, '/floor')
  await expect(anyHome(page).first()).toBeVisible({ timeout: 60_000 })
  if (await tileHome(page).isVisible()) return tileHome(page)
  await gotoSettled(page, '/floor/me')
  const jobs = page.getByRole('group', { name: words('floor-help2')('me.title'), exact: true })
  await expect(jobs).toBeVisible({ timeout: 60_000 })
  return jobs
}

/** Opens a tile by the start of its name (on the tile Home its name is its label and its hint; on Me its label), and lets the task settle. `scans: false`: the task opens without a scan field. */
export async function tile(page: Page, label: string, options: { readonly scans?: boolean } = {}): Promise<void> {
  const tiles = await home(page)
  const at = new URL(page.url()).pathname
  const wanted = tiles.getByRole('button', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first()
  // More than six tiles: the More tile opens the next page of them (B-W2b-73); a tile may sit on a later page.
  const more = tiles.getByRole('button', { name: startsWith(words('floor')('tile.more')) })
  // A move the server does not answer in time is taken back (FloorMoves: the frame says the page opens when the network is
  // back): the worker taps the tile again, as here.
  await expect(async () => {
    if (new URL(page.url()).pathname === at) {
      for (let turn = 0; turn < 5 && !(await wanted.isVisible()) && (await more.isVisible()); turn++) await more.click()
      await press(wanted, 5_000)
    }
    await page.waitForURL((url) => url.pathname !== at, { timeout: 15_000 })
  }).toPass({ timeout: 120_000 })
  if (options.scans !== false) await page.locator('input.nds-floor-scan-input:visible').first().waitFor()
  await quiet(page)
}

/** Waits until the page has asked the API nothing for a moment (a task reads its lists as it opens). */
export async function quiet(page: Page, ms = 700): Promise<void> {
  let inflight = 0
  let last = Date.now()
  const start = (request: import('@playwright/test').Request) => {
    if (request.url().includes('/api/')) (inflight += 1), (last = Date.now())
  }
  const end = (request: import('@playwright/test').Request) => {
    if (request.url().includes('/api/')) (inflight = Math.max(0, inflight - 1)), (last = Date.now())
  }
  page.on('request', start)
  page.on('requestfinished', end)
  page.on('requestfailed', end)
  try {
    const until = Date.now() + 20_000
    while ((inflight > 0 || Date.now() - last < ms) && Date.now() < until) await page.waitForTimeout(100)
  } finally {
    page.off('request', start)
    page.off('requestfinished', end)
    page.off('requestfailed', end)
  }
}

/**
 * A scan into the screen's scan field: the code lands at once and Enter follows, as a wedge scanner sends it (`burst`:
 * typed key by key, fast, for the badge field, which refuses a typed code).
 */
export async function scan(page: Page, code: string, options: { burst?: boolean; field?: string; orWedge?: boolean } = {}): Promise<void> {
  const field = options.field ? page.getByRole('textbox', { name: options.field, exact: true }) : page.locator('input.nds-floor-scan-input:visible').first()
  if (options.orWedge && !(await field.isVisible())) {
    // No scan field on screen (a card is open): the screen's wedge reader takes a scanner's burst anywhere.
    await page.keyboard.type(code, { delay: 5 })
    await page.keyboard.press('Enter')
    return
  }
  await field.waitFor({ state: 'visible' })
  await field.focus()
  if (options.burst) await page.keyboard.type(code, { delay: 5 })
  else await field.fill(code)
  await field.press('Enter')
}

/**
 * A scan that must take the screen somewhere (`until` shows): sent again while it does not, as a worker scans again when
 * a freshly opened screen was not listening yet.
 */
export async function scanUntil(page: Page, code: string, until: Locator, options: { burst?: boolean; field?: string; orWedge?: boolean } = {}): Promise<void> {
  let tries = 0
  await expect(async () => {
    // Not at the first try: what `until` names can still be of the card before. Later, a card that came late (a slow machine) stands open, and the
    // field of the scan is gone with it.
    if (tries++ > 0 && (await until.first().isVisible())) return
    await scan(page, code, options)
    await expect(until.first()).toBeVisible({ timeout: 4_000 })
  }).toPass({ timeout: 45_000 })
}

/** Digits on the pad, as a hand types them (fast keys would read as a scanner's burst). */
export async function typePin(page: Page, pin: string): Promise<void> {
  for (const digit of pin) {
    await page.keyboard.press(digit)
    await page.waitForTimeout(150)
  }
}

/** The worker signs in on the tablet; the first time with the temporary PIN, a PIN of their own, the notice read. */
export async function signIn(flow: Flow, tablet: Tablet, who: FloorWorker): Promise<void> {
  const { page } = tablet
  const state = floorState(flow)
  await gotoSettled(page, '/floor')
  const home = anyHome(page)
  const badgeStep = page.getByText('Scan your badge').first()
  await expect(home.or(badgeStep).first()).toBeVisible({ timeout: 60_000 })
  if ((await home.first().isVisible()) && !(await tileHome(page).isVisible())) {
    // owr-s5-4 (R6 D8): a production station's tablet — the basket home in the phone's frame; its head names the person, Me's
    // "Change person" signs out, and a notice that holds the scans says so in the scan field.
    const name = await page.locator('.fw-fhead-name').first().innerText().catch(() => '')
    if (name.includes(who.name)) {
      if ((await page.getByText(words('floor')('tile.held.notice')).count()) > 0) {
        await gotoSettled(page, '/floor/notice')
        await arriveHome(page)
      }
      return
    }
    await gotoSettled(page, '/floor/me')
    await press(page.getByRole('button', { name: words('floor-help2')('me.person'), exact: true }))
    await expect(badgeStep).toBeVisible()
  } else if (await home.first().isVisible()) {
    const chip = page.getByRole('button', { name: /: sign out, switch person or language$/ })
    if ((await chip.getAttribute('aria-label').catch(() => null))?.startsWith(who.name) || (await chip.innerText().catch(() => '')).includes(who.name)) {
      // Home, or the notice first when it is still to be read.
      await arriveHome(page)
      return
    }
    // Someone else is signed in: they sign out first (the operator chip's menu).
    await chip.click()
    await page.getByRole('menuitem', { name: 'Sign out' }).or(page.getByRole('button', { name: 'Sign out', exact: true })).first().click()
    await expect(badgeStep).toBeVisible()
  }
  // The badge field takes a scanner's burst only: on a slow machine a burst can come like a hand's, and the worker scans again. The words
  // exactly: the badge step itself says "Then type your PIN."
  const first = !state.signedOnce.includes(who.key)
  const chooses = first && who.tempPin === null
  await scanUntil(page, who.badge, page.getByText(chooses ? 'Type a new PIN' : 'Type your PIN', { exact: true }), { burst: true })
  if (!chooses) await typePin(page, first ? who.tempPin! : who.pin)
  if (first) {
    await expect(page.getByText('Type a new PIN').first()).toBeVisible()
    await typePin(page, who.pin)
    await expect(page.getByText('Type the new PIN again').first()).toBeVisible()
    await typePin(page, who.pin)
    state.signedOnce.push(who.key)
    flow.save()
  }
  await arriveHome(page)
}

/**
 * From a sign-in to Home: the worker notice when it is due, then sign-in's welcome cards (B-W2b-67: the line's handover note
 * read — "Seen"; a bundle paused at clock-out left for later — "Not now"; a refusal — "Go on"), then Home.
 */
async function arriveHome(page: Page): Promise<void> {
  const f = words('floor')
  const home = anyHome(page).first()
  const notice = page.getByRole('button', { name: 'I have read it' }).or(page.getByRole('button', { name: 'Next', exact: true }))
  const welcome = page.getByRole('button', { name: f('signIn.welcome.seen'), exact: true }).or(page.getByRole('button', { name: f('signIn.welcome.later'), exact: true })).or(page.getByRole('button', { name: f('signIn.welcome.onward'), exact: true }))
  for (let turn = 0; turn < 10; turn++) {
    await expect(home.or(notice).or(welcome).first()).toBeVisible({ timeout: 30_000 })
    if (await home.isVisible()) {
      // Home stands for a moment while the notice is still to be read (its tiles say so); then the notice opens by itself.
      await quiet(page)
      if ((await home.isVisible()) && (await page.getByText(f('tile.held.notice')).count()) === 0) return
      if (!(await notice.first().isVisible())) await gotoSettled(page, '/floor/notice')
      continue
    }
    if (await notice.first().isVisible()) await acknowledgeNotice(page)
    else await press(welcome.first())
  }
  await expect(home).toBeVisible()
}

/** The worker notice, page by page, then "I have read it" (the scans wait for it), then on. */
async function acknowledgeNotice(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'I have read it' }).or(page.getByRole('button', { name: 'Next', exact: true })).first()).toBeVisible()
  for (let turn = 0; turn < 30 && !(await page.getByRole('button', { name: 'I have read it' }).isVisible()); turn++) await press(page.getByRole('button', { name: 'Next', exact: true }))
  await answerOf(page, 'POST', /^\/privacy\/floor\/notice\/acknowledge$/, () => press(page.getByRole('button', { name: 'I have read it' })))
  await press(page.getByRole('button', { name: 'Go to Home' }))
}

/** Every queued floor action of the tablet recorded by the office (the dev build's queue; the screen says the same). */
export async function drained(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const queue = (window as unknown as { __nexusFloorQueue?: { getSnapshot(): { ready: boolean; sending: boolean; items: { state: string }[] } } }).__nexusFloorQueue
      const snapshot = queue?.getSnapshot()
      return Boolean(snapshot?.ready && !snapshot.sending && snapshot.items.every((item) => item.state === 'recorded' || item.state === 'discarded'))
    },
    undefined,
    { timeout: 60_000 },
  )
}

/** How many actions wait in the tablet's queue. */
export async function waiting(page: Page): Promise<number> {
  return page.evaluate(() => {
    const queue = (window as unknown as { __nexusFloorQueue?: { getSnapshot(): { items: { state: string }[] } } }).__nexusFloorQueue
    return queue?.getSnapshot().items.filter((item) => item.state === 'waiting').length ?? -1
  })
}

/** A floor signing act: the PIN pad ("Your PIN", or the plan bench's "Sign with your PIN") opens when the 2-minute window of the last PIN has passed. */
export async function signWithPin(page: Page, pin: string): Promise<void> {
  const pad = page.getByRole('group', { name: 'Your PIN', exact: true }).or(page.getByRole('group', { name: 'Sign with your PIN', exact: true }))
  if (await pad.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) await typePin(page, pin)
}
