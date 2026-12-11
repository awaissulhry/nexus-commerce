/**
 * Outbound v2 — FBA automation home (ov2/fba-auto-home, plan U12 PR 1; boards F01FbaAutoHome, F01FbaAutoHomePhone,
 * F08FbaStates). Today half only: the numbers are live reads, every rule control is held "Coming later". Real clicks on
 * the local stack: the header's held buttons, the Status card (Level shown locked), the tiles that filter SKUs to send,
 * the tabs by click and by keys 1–3, an old saved address, the phone, dark, and the no-permission session.
 *
 * The page writes nothing: every test fails on any request to the API that is not a GET.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba-automation.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba/automation')

/** Every API request that is not a read, seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    const url = new URL(r.url())
    if (url.pathname.startsWith('/api/') && r.method() !== 'GET' && r.method() !== 'HEAD' && r.method() !== 'OPTIONS') seen.push(`${r.method()} ${url.pathname}`)
  })
  return seen
}

async function open(page: Page, query = '') {
  const skusRead = page.waitForResponse((r) => r.url().includes('/api/fulfillment/replenishment/fba') && !r.url().includes('restock'))
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FBA automation' }).first()).toBeVisible()
  await skusRead
}

const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name })

async function expectHeld(page: Page, name: string | RegExp, reason: RegExp = /^Coming later: /) {
  const button = page.getByRole('button', { name }).first()
  await expect(button).toHaveAttribute('aria-disabled', 'true')
  await expect(button).toHaveAttribute('aria-description', reason)
  expect(await button.getAttribute('disabled'), 'never plain disabled').toBeNull()
  return button
}

test.describe('FBA automation @outbound', () => {
  test('the board: Today banner, held header, Status with the Level locked, tiles, tabs, Rules empty; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await expect(page.getByText('Coming later: rules that make FBA drafts')).toBeVisible()
    await expect(page.getByText(/Today a person starts every send/)).toBeVisible()

    await expect(page.getByRole('link', { name: 'New rule' }).first()).toHaveAttribute('href', /\/fba\/automation\/rules\/new$/)
    for (const name of ['Run now (dry run)', 'Emergency stop']) {
      const held = await expectHeld(page, name)
      await held.click({ force: true }) // a real click on a held control: nothing opens, nothing is sent
    }
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await expect(page.getByText('Status', { exact: true })).toBeVisible()
    await expectHeld(page, 'Level: OFF', /AUTO stays locked/)
    await expect(page.getByRole('link', { name: 'FBA settings' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation\/settings$/)
    for (const words of ['Automation', 'FBA settings', 'From → FBA pool', 'Sending to Amazon', 'Restock report', 'FBA numbers read']) {
      await expect(page.getByText(words, { exact: true }).first()).toBeVisible()
    }

    for (const label of ['Critical', 'High', 'Reorder point', 'Drafts waiting', 'Last run']) {
      await expect(page.locator('.nds-metric').filter({ hasText: label }).first()).toBeVisible()
    }

    await expect(page.getByRole('tab')).toHaveText([/^Rules/, /^Drafts waiting/, /^SKUs to send/])
    await expect(tab(page, /^Rules/)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('No FBA rules')).toBeVisible()
    await expect(page.getByText('No rules yet · first match wins, top to bottom')).toBeVisible()
    expect(seen).toEqual([])
  })

  test('keys then clicks: 1–3 switch the tabs, a tile filters SKUs to send and a second press clears it', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await page.keyboard.press('2')
    await expect.poll(() => param(page, 'tab')).toBe('drafts')
    await expect(page.getByText(/drafts? in FBA shipments · not sent to Amazon|No drafts waiting/).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'All drafts in FBA shipments' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\?view=drafts$/)
    await page.keyboard.press('3')
    await expect.poll(() => param(page, 'tab')).toBe('skus')
    await expect(page.getByRole('link', { name: 'FBA stock at Amazon' })).toHaveAttribute('href', /\/fulfillment\/stock\/fba-pan-eu$/)
    await page.keyboard.press('1')
    await expect.poll(() => param(page, 'tab')).toBeNull()

    const critical = page.locator('button.nds-metric').filter({ hasText: 'Critical' })
    await critical.click()
    await expect.poll(() => param(page, 'band')).toBe('critical')
    await expect(tab(page, /^SKUs to send/)).toHaveAttribute('aria-selected', 'true')
    await expect(critical).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/SKUs? · Critical: cover|No SKU in Critical/).first()).toBeVisible()
    await critical.click()
    await expect.poll(() => param(page, 'band')).toBeNull()
    await expect(page.getByText(/at or under the reorder point/).first()).toBeVisible()

    await page.locator('button.nds-metric').filter({ hasText: 'Drafts waiting' }).click()
    await expect.poll(() => param(page, 'tab')).toBe('drafts')
    expect(seen).toEqual([])
  })

  test('SKUs to send: the board\'s columns with Explain held, or an honest state', async ({ page }) => {
    await open(page, '?tab=skus')
    const grid = page.getByRole('columnheader', { name: 'FBA cover', exact: true })
    const empty = page.getByText(/No SKU at or under the reorder point|No Amazon FBA stock location|No default warehouse|You cannot see FBA cover/)
    await expect(grid.or(empty).first()).toBeVisible()
    if (await grid.isVisible()) {
      for (const header of ['Product', 'FBA available', 'FBA in transit', 'Amazon says', 'Ours', 'Today’s run · rule', 'Action']) {
        await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
      }
      await expectHeld(page, /^Explain /)
    }
  })

  test('the old saved state: ?band=high&market=it opens SKUs to send on High; ?tab=drafts opens Drafts waiting', async ({ page }) => {
    await open(page, '?band=high&market=it')
    await expect(tab(page, /^SKUs to send/)).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('button.nds-metric').filter({ hasText: 'High' })).toHaveAttribute('aria-pressed', 'true')
    await open(page, '?tab=drafts')
    await expect(tab(page, /^Drafts waiting/)).toHaveAttribute('aria-selected', 'true')
    const review = page.getByRole('link', { name: 'Review', exact: true }).first()
    if (await review.count()) await expect(review).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation\/drafts\/[^/?]+$/)
    else await expect(page.getByText('No drafts waiting')).toBeVisible()
  })

  test('the menu: FBA automation is a live row under Amazon ships, the current page', async ({ page }) => {
    await open(page)
    await page.getByRole('button', { name: /^Expand .*navigation$/i }).click()
    const menu = page.getByRole('navigation', { name: 'Outbound navigation' })
    const row = menu.getByRole('link', { name: /^FBA automation/ })
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('aria-current', 'page')
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })

  test('dark: the page follows the theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await expect(page.getByText('No FBA rules')).toBeVisible()
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390: tiles, Status, drafts cards, Dry run and Stop all held; no tabs, no key hint, no sideways scroll', async ({ page }) => {
      const seen = writes(page)
      await open(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      await expect(page.getByRole('tab')).toHaveCount(0)
      await expect(page.locator('.nds-metric').filter({ hasText: 'Last run' })).toHaveCount(0)
      await expectHeld(page, 'Dry run')
      await expectHeld(page, 'Stop all')
      await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' })).toHaveCount(0)
      await expect(page.getByText(/^Drafts waiting · \d+$|No drafts waiting/).first()).toBeVisible()
      expect(seen).toEqual([])
    })
  })

  test('no permission: the page is refused (the route guard, as on every Outbound page)', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

/**
 * The pages under FBA automation (ov2/fba-auto-drafts-settings, plan U12 PR 3; boards F02FbaRuleEditor,
 * F05FbaDraftReview, F05FbaDraftReviewPhone, F06FbaRunLog, F07FbaSettings). Today half: New rule, Run log and FBA settings
 * write nothing; the draft review writes only through FBA shipments' own draft routes (save, delete, the keyed send).
 */
test.describe('FBA automation pages @outbound', () => {
  const SUB = (path: string) => outbound(`/fba/automation${path}`)
  /** A write to the draft routes FBA shipments already uses: the only writes the draft review may make. */
  const draftWrite = (w: string) => /^(PATCH|DELETE) \/api\/fba\/inbound\/plans\/[^/]+$|^POST \/api\/fba\/inbound\/plans\/[^/]+\/send$/.test(w)

  /**
   * A draft to review: the seed's first (from the Drafts tab, the old saved address `?tab=drafts`), else one made here
   * with FBA shipments' New draft — `made` then names it, and the test deletes it at the end whatever happens. null: the
   * stack has no draft and no Amazon market with an account (New draft is held there).
   */
  async function aDraft(page: Page, make = true): Promise<{ id: string; made: { origin: string; id: string } | null } | null> {
    await open(page, '?tab=drafts')
    const review = page.getByRole('link', { name: 'Review', exact: true }).first()
    if (await review.count()) {
      await review.click()
      await expect(page).toHaveURL(/\/fba\/automation\/drafts\/[^/?]+$/)
      return { id: decodeURIComponent(new URL(page.url()).pathname.split('/').pop() ?? ''), made: null }
    }
    if (!make) return null
    const listRead = page.waitForResponse((r) => /\/api\/fba\/inbound\/plans/.test(r.url()))
    await page.goto(outbound('/fba'))
    const listUrl = (await listRead).url()
    const origin = listUrl.slice(0, listUrl.indexOf('/api/'))
    await page.getByRole('button', { name: 'New draft' }).click()
    const modal = page.getByRole('dialog', { name: 'New draft' })
    await modal.getByRole('searchbox', { name: 'Search a SKU or a name' }).fill('GALE-JKT')
    await modal.getByRole('checkbox').first().click()
    const add = modal.getByRole('button', { name: /^Add/ })
    await expect.poll(async () => ((await add.getAttribute('aria-disabled')) !== 'true' ? 'free'
      : /No Amazon account sells/.test((await add.getAttribute('aria-description')) ?? '') ? 'held' : 'waiting')).not.toBe('waiting')
    if ((await add.getAttribute('aria-disabled')) === 'true') return null
    await add.click()
    await expect.poll(() => param(page, 'plan')).not.toBeNull()
    const id = param(page, 'plan')!
    await page.goto(SUB(`/drafts/${encodeURIComponent(id)}`))
    return { id, made: { origin, id } }
  }
  const deleteMade = async (page: Page, made: { origin: string; id: string } | null) => {
    if (made) await page.evaluate(async (url) => { await fetch(url, { method: 'DELETE' }).catch(() => null) }, `${made.origin}/api/fba/inbound/plans/${encodeURIComponent(made.id)}`)
  }

  test('New rule: the five steps for reference, every control held; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await page.goto(SUB('/rules/new'))
    await expect(page.getByRole('heading', { name: 'New rule' }).first()).toBeVisible()
    await expect(page.getByText('Today: no FBA rules exist yet')).toBeVisible()
    for (const name of ['Choose products', 'Set the days', 'Choose warehouses', 'Choose packing', 'Level: OFF', 'Save']) {
      const held = await expectHeld(page, name)
      await held.click({ force: true })
    }
    await expectHeld(page, /Test on today/)
    await expectHeld(page, 'Run the test')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('link', { name: 'Cancel' }).click()
    await expect(page).toHaveURL(/\/fba\/automation$/)
    expect(seen).toEqual([])
  })

  test('Run log: the Today state, Export CSV held, links to FBA shipments and FBA stock; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await page.goto(SUB('/runs'))
    await expect(page.getByRole('heading', { name: 'Run log' }).first()).toBeVisible()
    await expect(page.getByText('Today: there are no FBA runs')).toBeVisible()
    await expect(page.getByText('No runs yet')).toBeVisible()
    await expectHeld(page, 'Export CSV')
    await expect(page.getByRole('link', { name: 'FBA stock' })).toHaveAttribute('href', /\/fulfillment\/stock\/fba-pan-eu$/)
    await page.getByRole('link', { name: 'Rules' }).click()
    await expect(page).toHaveURL(/\/fba\/automation$/)
    expect(seen).toEqual([])
  })

  test('FBA settings: live values read-only, every write held; reached from the Status card; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await page.getByRole('link', { name: 'FBA settings' }).click()
    await expect(page).toHaveURL(/\/fba\/automation\/settings$/)
    await expect(page.getByRole('heading', { name: 'FBA settings' }).first()).toBeVisible()
    for (const words of ['Business level', 'Days and cover', 'Warehouses that may feed FBA', 'Runs and limits', 'Owner switches']) {
      await expect(page.getByText(words).first()).toBeVisible()
    }
    await expect(page.getByText(/^Days to Amazon \d+(\.\d)? · reorder point = FBA cover/).or(page.getByText(/could not be read|cannot be shown|The From warehouse/)).first()).toBeVisible()
    for (const name of ['Level: OFF', 'Choose warehouses', 'Set the runs', 'Reset', 'Save']) await expectHeld(page, name)
    expect(seen).toEqual([])
  })

  test('Last run opens the run log', async ({ page }) => {
    await open(page)
    await page.locator('a.nds-metric').filter({ hasText: 'Last run' }).click()
    await expect(page).toHaveURL(/\/fba\/automation\/runs$/)
  })

  test('Review draft: the board\'s parts, Compare packing held; type then click saves through the draft route only; Discard deletes', async ({ page, fences }) => {
    fences.allowConsoleError(/404|Failed to load resource/) // the draft read again after it is discarded
    const seen = writes(page)
    const at = await aDraft(page)
    test.skip(!at, 'no draft in the seed and no Amazon market with an account')
    try {
      await expect(page.getByRole('heading', { name: 'Review draft' }).first()).toBeVisible()
      await expect(page.getByText('Today: drafts are made by a person')).toBeVisible()
      await expect(page.getByText(/^Made by (a person|Claude, for a person to send) · /)).toBeVisible()
      await expect(page.getByText(/@/)).toHaveCount(0) // never an e-mail as a name
      for (const label of ['Units', 'Boxes', 'Weight']) await expect(page.locator('.nds-metric').filter({ hasText: label }).first()).toBeVisible()
      await expectHeld(page, 'Compare packing')
      await expectHeld(page, 'See the placement step')
      await expect(page.getByText(/^Box plan · /)).toBeVisible()
      await expect(page.getByText('After Send to Amazon').first()).toBeVisible()
      await expect(page.getByRole('link', { name: 'FNSKU labels' }).first()).toHaveAttribute('href', /\/fba\/labels\?plan=/)

      // Type then click: a quantity field (the seed's value comes back after), then Send asks and is kept.
      const field = page.locator('main input[inputmode="numeric"], main input[type="number"]').first()
      if (await field.count()) {
        const was = await field.inputValue()
        try {
          await field.fill(was === '1' ? '0' : '1')
          await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible()
        } finally {
          await field.fill(was)
          await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible()
        }
      }
      const send = page.getByRole('button', { name: 'Send to Amazon…' })
      if ((await send.getAttribute('aria-disabled')) !== 'true') {
        await send.click()
        const ask = page.getByRole('dialog', { name: /^Send .+ to Amazon\?$/ })
        await expect(ask).toContainText('waits as Held')
        await ask.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(ask).toHaveCount(0)
      } else {
        await expect(send).toHaveAttribute('aria-description', /.+/)
      }

      await page.getByRole('button', { name: 'Discard', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: /^Discard / })
      await expect(dialog).toContainText('No stock was held')
      if (at!.made) {
        // The draft this test made: Discard deletes it through the draft route.
        await dialog.getByRole('button', { name: 'Discard draft' }).click()
        await expect(page.getByText('This draft is not there any more')).toBeVisible()
        expect(seen.some((w) => w.startsWith('DELETE '))).toBe(true)
      } else {
        await dialog.getByRole('button', { name: 'Keep draft' }).click()
        await expect(dialog).toHaveCount(0)
        expect(seen.filter((w) => w.startsWith('DELETE'))).toEqual([])
      }
      expect(seen.filter((w) => !draftWrite(w) && !w.startsWith('POST /api/fba/inbound/drafts'))).toEqual([])
      expect(seen.some((w) => /\/send$/.test(w))).toBe(false) // never sent to Amazon from a test
    } finally {
      await deleteMade(page, at?.made ?? null)
    }
  })

  test('Review draft: an old link to a draft that is gone says so, with a way back', async ({ page, fences }) => {
    fences.allowConsoleError(/404|Failed to load resource/)
    const seen = writes(page)
    await page.goto(SUB('/drafts/no-such-plan'))
    await expect(page.getByText('This draft is not there any more', { exact: true })).toBeVisible()
    await expect(page.getByText('It was discarded. No stock was held for a draft.', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to FBA automation' }).first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('dark: the pages follow the theme', async ({ page }) => {
    await theme(page, 'dark')
    await page.goto(SUB('/settings'))
    await expectTheme(page, 'dark')
    await expect(page.getByText('Owner switches')).toBeVisible()
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390: the review in one column, Discard and Send at thumb size; settings and run log reflow; no sideways scroll', async ({ page }) => {
      const seen = writes(page)
      for (const path of ['/settings', '/runs', '/rules/new']) {
        await page.goto(SUB(path))
        await expect(page.locator('h1').first()).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      }
      const at = await aDraft(page, false) // the seed's draft only: on a phone this test makes none
      try {
        if (at) {
          await expect(page.getByRole('button', { name: 'Discard', exact: true })).toBeVisible()
          await expect(page.getByRole('link', { name: 'FNSKU labels' }).last()).toBeVisible()
          await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' })).toHaveCount(0)
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        }
      } finally {
        await deleteMade(page, at?.made ?? null)
      }
      expect(seen.filter((w) => !w.startsWith('PATCH '))).toEqual([])
    })
  })

  test('no permission: every page under FBA automation is refused', async ({ noPermission }) => {
    for (const path of ['/rules/new', '/drafts/any', '/runs', '/settings']) {
      await noPermission.goto(SUB(path))
      await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
    }
  })
})
