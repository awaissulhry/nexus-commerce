import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type Request, type Response } from '@playwright/test'
import { watchJumps, type Jump } from './jumps'
import { messageKeys, words } from './words'

/**
 * The browser golden flow's world on the browser side (B-W1-06): the stack's control endpoint (stack.ts), the people
 * and their office contexts (one browser context per person, desktop size, signed in through the sign-in screen with
 * the password and the authenticator code), the link contexts (the customer and the supplier on a phone, opening the
 * link the FAKE mailbox holds), the floor contexts (one tablet each, 1024×768), what every context asked the API (for
 * the end checks), screenshots and traces outside the repository, and the flow's state (ids and numbers) that the
 * stages hand on. Every context speaks English (`factory_locale=en`, people and workers with locale en).
 */

type Json = Record<string, any>
export type ContextKind = 'office' | 'link' | 'floor'

/** The office people of the flow and their role templates (the API golden flow's nine). */
export const ROLES = {
  sales: 'sales',
  finance: 'finance',
  planner: 'planner',
  buyer: 'buyer',
  warehouse: 'warehouse',
  manager: 'production_manager',
  inspector: 'quality_inspector',
  supervisor: 'floor_supervisor',
  admin: 'admin',
} as const
/**
 * F-OP-129: people a later stage adds beside the nine (16-close walks the nine only): the Owner, who decides the yes the order page
 * asks of the Owner's role.
 */
// F-PT T.2: a Read-only person (the role template read_only) for th9's step 12 — not in ROLES (no stage makes every role).
// F-OF T.2 (order FILES tab): the Factory designer (template `designer`, tasks.manage since S3) — asked for a file in th9's step 16 when the
// stack holds the role (else the step asks the Planner and says so).
export const MORE_ROLES = { owner: 'owner', reader: 'read_only', designer: 'designer' } as const
export type PersonKey = keyof typeof ROLES | keyof typeof MORE_ROLES
const ROLE_OF: Record<PersonKey, string> = { ...ROLES, ...MORE_ROLES }
const NAMES: Record<PersonKey, string> = {
  sales: 'Sara Sales',
  finance: 'Franco Finance',
  planner: 'Paola Planner',
  buyer: 'Bruno Buyer',
  warehouse: 'Walter Warehouse',
  manager: 'Marta Manager',
  inspector: 'Ines Inspector',
  supervisor: 'Silvio Supervisor',
  admin: 'Ada Admin',
  owner: 'Olga Owner', // F-OP-129
  reader: 'Rita Reader', // F-PT T.2
  designer: 'Dina Designer', // F-OF T.2
}

export const TENANT = 'golden'
export const COMPANY = 'SCA'

/**
 * owr-b-74 (END RUN 10 row 9, stage 06b-deposit: `page.goto: net::ERR_ABORTED`): a window closed just before (its act, Done, ×,
 * Escape) takes its own history entry away a moment later — our own Back (lib/window-shell/back-closes.ts, owr-b-60/66). A page.goto
 * started before that Back lands is cancelled by it. Wait (at most 3 s) until a closed window's entry is gone; never while a window
 * is still open (its entry is then the page's on purpose). On the look copy: 6 of 6 loads right after a close aborted, 0 of 7 after
 * this wait.
 */
export async function closedWindowSettled(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () => {
        const state = history.state as Record<string, unknown> | null
        return !(state && typeof state === 'object' && 'fwWindow' in state) || document.querySelector('[role="dialog"]') !== null
      },
      undefined,
      { timeout: 3_000 },
    )
    .catch(() => undefined)
}

/**
 * owr-b-80 (END RUN 12, th8-dock: `page.reload: net::ERR_ABORTED`): the flow's ONE way to load or reload a page — after a closed window's
 * own Back has landed (closedWindowSettled, owr-b-74), so that Back never cancels it. Every stage and harness load goes through these two.
 */
export async function gotoSettled(page: Page, url: string): Promise<void> {
  await settledMove(page, () => page.goto(url))
}
export async function reloadSettled(page: Page): Promise<void> {
  await settledMove(page, () => page.reload())
}
/** A window that is still on the screen because its page reads slowly closes a moment later: its Back cancels the load once. Then the load goes again. */
async function settledMove(page: Page, move: () => Promise<unknown>): Promise<void> {
  await closedWindowSettled(page)
  await move().catch(async (error: Error) => {
    if (!error.message.includes('net::ERR_ABORTED')) throw error
    await closedWindowSettled(page)
    await move()
  })
}

export interface Person {
  readonly key: PersonKey
  readonly id: string
  readonly email: string
  readonly password: string
  readonly role: string
}

/** What one context asked the API through the web (`/api/…`), for the end checks. */
export interface Capture {
  readonly stage: string
  readonly kind: ContextKind
  readonly context: string
  readonly method: string
  readonly path: string
  readonly status: number
  readonly requestId: string | null
  /** The write's Idempotency-Key: a repeat with the same key answers from the first one's receipt (and its audit rows). */
  readonly idempotencyKey: string | null
  readonly body?: unknown
  /** What was asked, kept only where it says if the answer writes anything (the papers of a shipment, with or without its box labels; which messages stood on
   *  the reader's screen). */
  readonly asked?: unknown
}

export interface Desk {
  readonly person: Person
  readonly context: BrowserContext
  readonly page: Page
  /** Opens an office page of company A: `/w/SCA<path>`. */
  go(path: string): Promise<void>
}

export interface Visitor {
  readonly name: string
  readonly context: BrowserContext
  readonly page: Page
}

/** A FACTORY_BGF_ value the runner passes (scripts/factory/browser-golden-flow.mjs). */
const required = (name: string, value: string | undefined): string => {
  if (!value) throw new Error(`${name} is not set: run the flow with node scripts/factory/browser-golden-flow.mjs`)
  return value
}

interface OpenAsk {
  readonly context: string
  readonly line: string
  readonly since: number
}

export class Flow {
  readonly web = required('FACTORY_BGF_WEB', process.env.FACTORY_BGF_WEB)
  readonly controlUrl = required('FACTORY_BGF_CONTROL', process.env.FACTORY_BGF_CONTROL)
  readonly adminUrl = required('FACTORY_BGF_ADMIN_URL', process.env.FACTORY_BGF_ADMIN_URL)
  readonly out = required('FACTORY_BGF_OUT', process.env.FACTORY_BGF_OUT)
  /** What the stages made (ids, numbers, versions), handed from stage to stage. */
  readonly state: Json = {}
  readonly captures: Capture[] = []
  readonly problems: string[] = []
  readonly companyId: string
  /** When the flow began (kept across an --attach run: the end checks look at what the run made since). */
  readonly startedAt: Date
  stage = '00'
  private shots = 0
  private readonly people = new Map<PersonKey, Person>()
  private readonly desks = new Map<PersonKey, Desk>()
  private readonly visitors = new Map<string, Visitor>()
  private readonly contexts: { name: string; context: BrowserContext }[] = []
  private readonly closing: (() => Promise<void>)[] = []
  private readonly refused = new Set<string>()
  private readonly jumps = new Set<string>()
  private readonly open = new Map<Request, OpenAsk>()
  private readonly failed: (OpenAsk & { readonly why: string })[] = []

  private constructor(
    readonly browser: Browser,
    ready: Json,
  ) {
    this.companyId = ready.companies.A.id
    const open = browser.newContext.bind(browser)
    browser.newContext = async (options) => {
      const context = await open(options)
      context.on('response', (response) => void this.noteRefused(response))
      await context.exposeBinding('__jumped', (_source, jump: Jump) => this.noteJump(jump))
      await context.addInitScript(watchJumps)
      return context
    }
    const saved = process.env.FACTORY_BGF_RESUME === '1' && existsSync(`${this.out}/state.json`) ? (JSON.parse(readFileSync(`${this.out}/state.json`, 'utf8')) as Json) : null
    Object.assign(this.state, saved?.state ?? {})
    // An --attach run adds to what the earlier runs on this stack captured (the end checks read all of it).
    if (saved && existsSync(`${this.out}/captures.json`)) this.captures.push(...(JSON.parse(readFileSync(`${this.out}/captures.json`, 'utf8')) as Capture[]))
    this.startedAt = new Date(saved?.startedAt ?? Date.now())
    mkdirSync(`${this.out}/shots`, { recursive: true })
    mkdirSync(`${this.out}/traces`, { recursive: true })
  }

  static async open(browser: Browser): Promise<Flow> {
    const answer = await fetch(`${required('FACTORY_BGF_CONTROL', process.env.FACTORY_BGF_CONTROL)}/ready`)
    if (!answer.ok) throw new Error(`the stack's control endpoint answers ${answer.status}`)
    return new Flow(browser, (await answer.json()) as Json)
  }

  // ---- the stack ---------------------------------------------------------------------------------------------------------

  async control<T = Json>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const answer = await fetch(`${this.controlUrl}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
    const parsed = (await answer.json()) as Json
    if (!answer.ok) throw new Error(`control ${method} ${path}: ${parsed.error ?? answer.status}`)
    return parsed as T
  }

  /** A seed row's id (seedUuid of the `golden` namespace), e.g. `site:A1`, `party:P2`. */
  async seedId(key: string): Promise<string> {
    return (await this.control<{ id: string }>('GET', `/id?key=${encodeURIComponent(key)}`)).id
  }

  /** Waits until the worker has handled everything the screens set off; a handler that failed its last try fails the stage. */
  async settle(): Promise<void> {
    const { failures } = await this.control<{ failures: string[] }>('POST', '/settle', {})
    expect(failures, 'the worker’s handlers that failed their last try').toEqual([])
  }

  /** The link the FAKE mailbox holds for an address (the newest after `after` mails to it); `beside`: the further ones in the same mail. */
  async linkSentTo(to: string, after = 0): Promise<{ url: string; beside: string[]; token: string; templateKey: string; index: number }> {
    return this.control('GET', `/link?to=${encodeURIComponent(to)}&after=${after}`)
  }

  async mailsTo(to: string): Promise<number> {
    return (await this.control<{ mails: unknown[] }>('GET', `/mails?to=${encodeURIComponent(to)}`)).mails.length
  }

  // ---- people ------------------------------------------------------------------------------------------------------------

  async person(key: PersonKey): Promise<Person> {
    let found = this.people.get(key)
    if (!found) {
      found = await this.control<Person>('POST', '/people', { key, role: ROLE_OF[key], displayName: NAMES[key] }) // F-OP-129: ROLE_OF
      this.people.set(key, found)
    }
    return found
  }

  /** The person's next authenticator code (the stack computes it from the secret it set up; never stored here). */
  async code(person: Person): Promise<string> {
    return (await this.control<{ code: string }>('POST', '/totp', { email: person.email })).code
  }

  /** The person's office context, signed in through the sign-in screen (password, then the authenticator code). */
  async desk(key: PersonKey): Promise<Desk> {
    const known = this.desks.get(key)
    if (known) return known
    const person = await this.person(key)
    const context = await this.newContext(`office-${key}`, 'office', { viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const desk: Desk = {
      person,
      context,
      page,
      go: async (path) => {
        await gotoSettled(page, `/w/${COMPANY}${path}`)
      },
    }
    await this.signIn(desk)
    this.desks.set(key, desk)
    return desk
  }

  async signIn(desk: Desk): Promise<void> {
    const t = words('auth')
    const { page, person } = desk
    await gotoSettled(page, '/sign-in')
    await page.getByLabel(t('signIn.company'), { exact: true }).fill(TENANT)
    await page.getByLabel(t('signIn.email'), { exact: true }).fill(person.email)
    await page.getByLabel(t('signIn.password'), { exact: true }).fill(person.password)
    await page.getByRole('button', { name: t('signIn.submit'), exact: true }).click()
    const code = page.getByLabel(t('code.app'), { exact: true })
    await code.waitFor({ state: 'visible' })
    await code.fill(await this.code(person))
    // ds-controls PR-B (#3315): the code is the DS CodeInput — the sixth digit sends it, and the button is HELD (aria-disabled,
    // "Working…") while the page checks it, then the page leaves. Press the button only when the page still waits after that.
    const signedIn = page.waitForURL(/\/w\/[^/]+/, { timeout: 60_000 })
    const left = await Promise.race([signedIn.then(() => true, () => false), page.waitForTimeout(3_000).then(() => false)])
    if (!left) {
      const submit = page.getByRole('button', { name: t('code.submit'), exact: true })
      if ((await submit.isVisible().catch(() => false)) && (await submit.getAttribute('aria-disabled').catch(() => 'true')) !== 'true') await submit.click()
    }
    await signedIn
  }

  /**
   * Answers the office step-up (the design system's StepUpModal: "Two-factor code") with the person's next code, when it
   * opens within `waitMs`. Returns whether it was asked.
   */
  async stepUp(page: Page, person: Person, waitMs = 8_000): Promise<boolean> {
    const field = page.getByLabel('Two-factor code')
    try {
      await field.waitFor({ state: 'visible', timeout: waitMs })
    } catch {
      return false
    }
    await field.fill(await this.code(person))
    await this.sendIfStillOpen(field)
    return true
  }

  /**
   * gh-lead-th4-stepup (12-08): waits until `closes` (a dialog whose save was just clicked) is hidden, and answers the office
   * step-up whenever it opens on the way — not only within a few seconds of the click. On a slow runner the save's step-up
   * opened after stepUp's 4 s wait, nobody answered it, and the dialog stayed open for the full 60 s (th4-sheet failed 2 end
   * runs of 4 that way). When the dialog does not close, the error names what it says (a refusal, a field's message).
   */
  async stepUpUntilHidden(page: Page, person: Person, closes: Locator, timeoutMs = 60_000): Promise<void> {
    const field = page.getByLabel('Two-factor code')
    const end = Date.now() + timeoutMs
    for (;;) {
      const left = end - Date.now()
      if (left <= 0) break
      const next = await Promise.race([
        closes.waitFor({ state: 'hidden', timeout: left }).then(() => 'closed' as const),
        field.waitFor({ state: 'visible', timeout: left }).then(() => 'step-up' as const),
      ]).catch(() => 'timeout' as const)
      if (next === 'closed') return
      if (next === 'timeout') break
      await field.fill(await this.code(person))
      await this.sendIfStillOpen(field)
    }
    if (!(await closes.isVisible())) return
    const says = (await closes.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600)
    throw new Error(`the dialog did not close within ${timeoutMs} ms; it says: ${says}`)
  }

  /**
   * ds-controls PR-A (#3317): the step-up's code is the DS CodeInput — the sixth digit sends it and the window closes. Enter is
   * pressed only when the window still waits a moment later (a slow runner), never on a field that is already gone.
   */
  private async sendIfStillOpen(field: Locator): Promise<void> {
    const closed = await field.waitFor({ state: 'hidden', timeout: 3_000 }).then(() => true, () => false)
    if (!closed) {
      await field.press('Enter').catch(() => undefined)
      await field.waitFor({ state: 'hidden', timeout: 30_000 })
    }
  }

  // ---- links and tablets ---------------------------------------------------------------------------------------------------

  /** A link's visitor (the customer, the supplier): a phone-sized context of its own that opens the mailed link. */
  async visitor(name: string, url: string): Promise<Visitor> {
    const context = await this.newContext(`link-${name}-${this.visitors.size + 1}`, 'link', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    await gotoSettled(page, url.replace(/^https?:\/\/[^/]+/, this.web))
    const visitor = { name, context, page }
    this.visitors.set(`${name}-${this.visitors.size + 1}`, visitor)
    return visitor
  }

  /** A tablet's context (its own cookies: its own device token), 1024×768, with its IndexedDB queue. */
  async tabletContext(name: string, storageState?: string): Promise<{ context: BrowserContext; page: Page }> {
    const context = await this.newContext(`floor-${name}`, 'floor', { viewport: { width: 1024, height: 768 }, hasTouch: true, ...(storageState ? { storageState } : {}) })
    return { context, page: await context.newPage() }
  }

  /** Work for the end of the run, before the contexts close (a tablet keeps its state for an --attach run). */
  onClose(work: () => Promise<void>): void {
    this.closing.push(work)
  }

  /**
   * Every answer 400, 404 or 5xx that a PAGE got, whichever window of the run it stands in: one line for each address of a stage in `refused.jsonl`. The page
   * may go on (an empty part, a window that never opens), so no stage is red of it: people read the list. What a stage asks itself is not in it.
   */
  private async noteRefused(response: Response): Promise<void> {
    const status = response.status()
    if (status !== 400 && status !== 404 && status < 500) return
    const { stage } = this
    const plain = (address: string): string => address.replace(/^https?:\/\/[^/]+/, '').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'ID').replace(/token=[^&]+/, 'token=…')
    const request = response.request()
    const page = plain(request.headers().referer ?? '')
    const line = [stage, status, request.method(), plain(response.url()), page].join(' ')
    if (this.refused.has(line)) return
    this.refused.add(line)
    const says = (await response.text().catch(() => '')).slice(0, 300)
    appendFileSync(`${this.out}/refused.jsonl`, `${JSON.stringify({ stage, status, method: request.method(), address: plain(response.url()), page, says })}\n`)
  }

  /** What moved under a finger (./jumps.ts): one line for each press of a page that moved its neighbours, in `jumps.jsonl`. */
  private noteJump(jump: Jump): void {
    const line = JSON.stringify({ stage: this.stage, ...jump, page: jump.page.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID') })
    if (this.jumps.has(line)) return
    this.jumps.add(line)
    appendFileSync(`${this.out}/jumps.jsonl`, `${line}\n`)
  }

  private async newContext(name: string, kind: ContextKind, options: Parameters<Browser['newContext']>[0]): Promise<BrowserContext> {
    const context = await this.browser.newContext({ baseURL: this.web, locale: 'en-GB', timezoneId: 'Europe/Rome', colorScheme: 'light', ...options })
    await context.addCookies([{ name: 'factory_locale', value: 'en', url: this.web }])
    await context.tracing.start({ screenshots: true, snapshots: true, title: name })
    this.contexts.push({ name, context })
    // What was asked and has no answer yet, or got none: a press that went out and one that never did look the same without it.
    context.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.startsWith('/api/')) this.open.set(request, { context: name, line: `${request.method()} ${url.pathname.slice(4)}`, since: Date.now() })
    })
    context.on('requestfinished', (request) => void this.open.delete(request))
    context.on('requestfailed', (request) => {
      const was = this.open.get(request)
      this.open.delete(request)
      if (was) this.failed.push({ ...was, why: request.failure()?.errorText ?? '?' })
    })
    context.on('response', (response) => {
      const url = new URL(response.url())
      if (!url.pathname.startsWith('/api/')) return
      const method = response.request().method()
      const type = response.headers()['content-type'] ?? ''
      const status = response.status()
      const path = `${url.pathname.slice(4)}${url.search}`
      const asked = /^\/api\/(shipping\/packing\/[^/]+\/papers|threads\/[^/]+\/[^/]+\/read)$/.test(url.pathname) ? (response.request().postDataJSON() as unknown) : undefined
      const record = (body?: unknown) =>
        this.captures.push({ stage: this.stage, kind, context: name, method, path, status, requestId: response.headers()['x-request-id'] ?? null, idempotencyKey: response.request().headers()['idempotency-key'] ?? null, ...(body === undefined ? {} : { body }), ...(asked === undefined ? {} : { asked }) })
      // Floor and link answers are kept whole: the end checks look for cost, margin and price fields in them. Of the office
      // answers only the sign-in's (its first step, the password, writes nothing and asks for the code), and — end check
      // (fix-browser-1) — a bulk or cell edit's and a mail fill's (their answer says whether anything was written).
      const officeKept = url.pathname === '/api/auth/office/sign-in' || url.pathname === '/api/views/bulk/apply' || /^\/api\/templates\/mail\/events\/[^/]+\/fill$/.test(url.pathname)
      if ((kind !== 'office' || officeKept) && type.includes('application/json')) {
        response.json().then(record, () => record())
      } else record()
    })
    context.on('page', (page) => this.watch(name, page))
    return context
  }

  private watch(name: string, page: Page): void {
    page.on('pageerror', (error) => this.problems.push(`${this.stage} ${name}: page error: ${error.message}`))
    // A word list read before it came (lib/i18n/word-lists.browser.ts): a person would see a key.
    page.on('console', (message) => message.text().startsWith('words: ') && this.problems.push(`${this.stage} ${name}: ${message.text()}`))
  }

  // ---- calls, shots, state -----------------------------------------------------------------------------------------------

  /** A read through the web's API proxy with the context's own session (assertions only; the screens do the work). */
  async read(page: Page, path: string, headers: Record<string, string> = {}): Promise<Json> {
    const answer = await page.request.get(`/api${path}`, { headers: { 'x-factory-company': COMPANY, ...headers } })
    expect(answer.status(), `GET ${path}: ${await answer.text()}`).toBe(200)
    return (await answer.json()) as Json
  }

  /** A write through the proxy (only where a stage says no screen does it), with the CSRF header and an Idempotency-Key. */
  async write(page: Page, method: 'POST' | 'PUT' | 'PATCH', path: string, body: unknown, status = 200): Promise<Json> {
    const csrf = (await page.context().cookies(this.web)).find((cookie) => cookie.name === '__Host-factory_csrf')?.value ?? ''
    const answer = await page.request.fetch(`/api${path}`, { method, data: body, headers: { 'x-factory-company': COMPANY, 'x-csrf-token': csrf, 'idempotency-key': `bgf-${randomUUID()}` } })
    expect(answer.status(), `${method} ${path}: ${await answer.text()}`).toBe(status)
    return (await answer.json()) as Json
  }

  /** A screenshot of the page, named after the stage, kept outside the repository. */
  async shot(page: Page, name: string): Promise<void> {
    this.shots += 1
    // Wherever the flow takes a picture, no key stands in the place of words (a part whose words the page did not load).
    const shown = await page.evaluate(() => {
      const found: string[] = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        // A part whose words are still on their way is made out of sight (record-panels/i18n.tsx): nobody reads it there.
        if (!node.parentElement?.checkVisibility()) continue
        const text = (node.textContent ?? '').trim()
        if (/^[A-Za-z][\w-]*(\.[\w-]+)+$/.test(text)) found.push(text)
      }
      return found
    }).catch(() => [] as string[])
    const known = messageKeys()
    expect(shown.filter((text) => known.has(text)), `${name}: keys in the place of words`).toEqual([])
    await page.screenshot({ path: `${this.out}/shots/${this.stage}-${String(this.shots).padStart(3, '0')}-${name}.png`, fullPage: true }).catch(() => {})
  }

  /**
   * One named step of a stage (Playwright's report shows it; a failing step leaves a screenshot of every open page). Its
   * result is kept in the state: an --attach run (FACTORY_BGF_RESUME) skips the steps that passed and hands back what
   * they returned, so work on a later step does not walk the earlier ones again.
   */
  async step<T>(title: string, work: () => Promise<T>): Promise<T> {
    const key = `${this.stage} / ${title}`
    const done = (this.state.steps ??= {}) as Record<string, { value: unknown }>
    if (process.env.FACTORY_BGF_RESUME === '1' && key in done) return done[key]!.value as T
    return test.step(title, async () => {
      try {
        const value = await work()
        done[key] = { value: value ?? null }
        this.save()
        return value
      } catch (error) {
        for (const { name, context } of this.contexts) {
          for (const [index, page] of context.pages().entries()) {
            await page.screenshot({ path: `${this.out}/shots/${this.stage}-FAILED-${name}-${index}.png`, fullPage: true }).catch(() => {})
          }
        }
        await this.sayLast()
        throw error
      }
    })
  }

  /**
   * What the pages did last, in the log of the run: its files can lie where the reader cannot open them. `age`: seconds since this document was built; when it is
   * younger than the step's own opening, the page was built anew after it. A press that was lost names the part that went from under the finger (./jumps.ts).
   */
  private async sayLast(): Promise<void> {
    const plain = (text: string): string => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID')
    // Everything that was written in this stage, and the last answers of each desk: a busy desk beside it must not push them out.
    const mine = this.captures.filter((one) => one.stage === this.stage && !one.path.startsWith('/local-files'))
    const latest = new Set(this.contexts.flatMap(({ name }) => mine.filter((one) => one.context === name).slice(-14)))
    const lines = mine.filter((one) => one.method !== 'GET' || latest.has(one)).slice(-90).map((one) => `asked  ${one.context} ${one.method} ${plain(one.path)} ${one.status}`)
    for (const { name, context } of this.contexts)
      for (const page of context.pages()) {
        const now = await page
          .evaluate(() => {
            const words = (one: Element): string => ((one as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 160)
            const seenOf = (css: string, most = 4): string[] => [...document.querySelectorAll(css)].filter((one) => one.checkVisibility()).map(words).slice(0, most)
            return { address: location.pathname + location.search, age: Math.round(performance.now() / 1000), windows: seenOf('[role="dialog"]'), buttons: seenOf('main button', 40).map((one) => one.slice(0, 40)), bar: [...document.querySelectorAll('.nds-floor-actionbar button')].map((one) => `${words(one)}${one.getAttribute('aria-disabled') === 'true' ? ` HELD: ${one.getAttribute('aria-description') ?? '?'}` : ''}`), said: seenOf('[role="alert"], [role="status"]').filter(Boolean), at: document.activeElement ? `${document.activeElement.tagName} ${words(document.activeElement).slice(0, 60)}` : null }
          })
          .catch((error: Error) => ({ gone: error.message.slice(0, 120) }))
        lines.push(`page   ${name} ${plain(JSON.stringify(now))}`)
      }
    const now = Date.now()
    lines.push(
      ...[...this.open.values()].filter((ask) => now - ask.since > 1_000).slice(-12).map((ask) => `waits  ${ask.context} ${plain(ask.line)} for ${Math.round((now - ask.since) / 1000)} s`),
      ...this.failed.filter((ask) => now - ask.since < 120_000).slice(-6).map((ask) => `failed ${ask.context} ${plain(ask.line)} ${ask.why}`),
    )
    const own = [...this.jumps].filter((line) => line.includes(`"stage":"${this.stage}"`))
    lines.push(...own.filter((line) => line.includes('"lost":true')).slice(-6).map((line) => `lost   ${line}`), ...own.slice(-3).map((line) => `moved  ${line}`))
    console.log([`---- ${this.stage}: what its pages did last`, ...lines, '----'].join('\n'))
  }

  save(): void {
    writeFileSync(`${this.out}/state.json`, JSON.stringify({ stage: this.stage, startedAt: this.startedAt.toISOString(), state: this.state, problems: this.problems }, null, 2))
  }

  async close(): Promise<void> {
    for (const work of this.closing) await work().catch(() => {})
    this.save()
    writeFileSync(`${this.out}/captures.json`, JSON.stringify(this.captures))
    for (const { name, context } of this.contexts) {
      await context.tracing.stop({ path: `${this.out}/traces/${name}.zip` }).catch(() => {})
      await context.close().catch(() => {})
    }
  }
}

/** Waits for a locator to be visible and returns it (a short form for the stages). */
export async function seen(locator: Locator, timeout = 30_000): Promise<Locator> {
  await locator.first().waitFor({ state: 'visible', timeout })
  return locator.first()
}
