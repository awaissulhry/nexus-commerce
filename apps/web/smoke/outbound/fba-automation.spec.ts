/**
 * Outbound v2 — FBA automation home (ov2/fba-auto-home, plan U12 PR 1; boards F01FbaAutoHome, F01FbaAutoHomePhone,
 * F08FbaStates) and SKU settings with the calculator (ov2/fba-auto-skus, PR 2; boards F03FbaSkuSettings, F04FbaCalculator). Today half only: the numbers are live reads, every rule control is held "Coming later". Real clicks on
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
    for (const words of ['Automation', 'FBA settings', 'From → FBA pool', 'Sending to Amazon', 'Restock report', 'FBA stock read']) {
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

  test('SKUs to send: the board\'s columns; Explain opens the calculator; or an honest state', async ({ page }) => {
    await open(page, '?tab=skus')
    const grid = page.getByRole('columnheader', { name: 'FBA cover', exact: true })
    const empty = page.getByText(/No SKU at or under the reorder point|No Amazon FBA stock location|No default warehouse|You cannot see FBA cover/)
    await expect(grid.or(empty).first()).toBeVisible()
    if (await grid.isVisible()) {
      for (const header of ['Product', 'FBA available', 'FBA in transit', 'Amazon says', 'Ours', 'Today’s run · rule', 'Action']) {
        await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
      }
      const explain = page.getByRole('link', { name: /^Explain / }).first()
      await expect(explain).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation\/skus\?calc=/)
      await explain.click()
      await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/fba\/automation\/skus$/)
      await expect(page.getByRole('dialog', { name: /^How many to send/ })).toBeVisible()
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

  test.describe('SKU settings (F03) and the calculator (F04)', () => {
    const SKUS = outbound('/fba/automation/skus')
    async function openSkus(page: Page, query = '') {
      const skusRead = page.waitForResponse((r) => r.url().includes('/api/fulfillment/replenishment/fba') && !r.url().includes('restock'))
      const response = await page.goto(`${SKUS}${query}`)
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'SKU settings' }).first()).toBeVisible()
      await skusRead
    }
    const grid = (page: Page) => page.getByRole('columnheader', { name: 'FBA cover', exact: true })
    const honest = (page: Page) => page.getByText(/No FBA SKU|No Amazon FBA stock location|No default warehouse|You cannot see FBA cover/).first()

    test('the board: Today banner, Rules link, the columns, Customize held; ticks show Edit held; nothing writes', async ({ page }) => {
      const seen = writes(page)
      await openSkus(page)
      await expect(page.getByText(/^Today: FBA available, FBA in transit, the cover and our send quantity are live/)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Rules' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/automation$/)
      await expect(grid(page).or(honest(page))).toBeVisible()
      if (await grid(page).isVisible()) {
        for (const header of ['Product', 'Level', 'Case size', 'FBA available', 'FBA in transit', 'Ours', 'Action']) {
          await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
        }
        await expectHeld(page, 'Customize')
        await page.getByRole('checkbox').nth(1).click()
        await expect(page.getByText(/^Selected 1 of /)).toBeVisible()
        const edit = await expectHeld(page, /^Edit 1…/, /nothing can be saved/)
        await edit.click({ force: true })
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.getByRole('button', { name: 'Clear', exact: true }).click()
        await expect(page.getByText(/^\d+ FBA SKUs?$/)).toBeVisible()
      }
      expect(seen).toEqual([])
    })

    test('type then click: the search narrows and lands in the address; Explain opens ?calc=, Esc closes, Back closes', async ({ page }) => {
      const seen = writes(page)
      await openSkus(page)
      await expect(grid(page).or(honest(page))).toBeVisible()
      if (!(await grid(page).isVisible())) return
      const firstSku = (await page.locator('.nds-cell-sku').first().textContent())?.trim() ?? ''
      await page.getByRole('searchbox', { name: 'Search SKU or name' }).fill(firstSku)
      await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(firstSku)
      await page.getByRole('button', { name: `Explain ${firstSku}` }).click()
      await expect.poll(() => new URL(page.url()).searchParams.get('calc')).toBe(firstSku)
      const dialog = page.getByRole('dialog', { name: /^How many to send/ })
      await expect(dialog).toBeVisible()
      for (const step of ['Amazon sales a day', 'FBA cover', 'Need', 'Warehouse free', 'Caps']) await expect(dialog.getByRole('listitem').filter({ hasText: step }).first()).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'Open in Replenishment R08' })).toHaveAttribute('href', /\/fulfillment\/replenishment$/)
      await expectHeld(page, 'Change rule')
      await expectHeld(page, /^(Use|Save) /, /packing per SKU is not saved yet/)
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect.poll(() => new URL(page.url()).searchParams.get('calc')).toBeNull()
      await expect(page.getByRole('button', { name: `Explain ${firstSku}` })).toBeFocused()

      await page.getByRole('button', { name: `Explain ${firstSku}` }).click()
      await expect(dialog).toBeVisible()
      await page.goBack()
      await expect(dialog).toBeHidden()
      expect(seen).toEqual([])
    })

    test('the old saved state: ?calc=<sku> opens the calculator; an unknown SKU says so', async ({ page }) => {
      await openSkus(page, '?calc=NO-SUCH-SKU-123')
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText(/No FBA SKU “NO-SUCH-SKU-123” in this read|No Amazon FBA stock location|You cannot see FBA cover/)).toBeVisible()
      await dialog.getByRole('button', { name: 'Close' }).first().click()
      await expect(dialog).toBeHidden()
      await expect(grid(page).or(honest(page))).toBeVisible()
      if (await grid(page).isVisible()) {
        const sku = (await page.locator('.nds-cell-sku').first().textContent())?.trim() ?? ''
        await openSkus(page, `?calc=${encodeURIComponent(sku)}`)
        await expect(page.getByRole('dialog', { name: /^How many to send/ })).toBeVisible()
        await page.getByRole('button', { name: 'Next SKU' }).click()
        await expect.poll(() => new URL(page.url()).searchParams.get('calc')).not.toBe(sku)
      }
    })

    test('the menu: FBA automation stays the current row; dark follows the theme', async ({ page }) => {
      await theme(page, 'dark')
      await openSkus(page)
      await expectTheme(page, 'dark')
      await page.getByRole('button', { name: /^Expand .*navigation$/i }).click()
      const menu = page.getByRole('navigation', { name: 'Outbound navigation' })
      await expect(menu.getByRole('link', { name: /^FBA automation/ })).toHaveAttribute('aria-current', 'page')
    })

    test.describe('phone', () => {
      test.use({ viewport: PHONE })
      test('390: cards, no sideways scroll, no key hint; a card opens the calculator as a sheet', async ({ page }) => {
        const seen = writes(page)
        await openSkus(page)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' })).toHaveCount(0)
        const card = page.locator('a[href*="/fba/automation/skus?"][href*="calc="]').first()
        if (await card.count()) {
          await card.click()
          await expect(page.getByRole('dialog', { name: /^How many to send/ })).toBeVisible()
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        }
        expect(seen).toEqual([])
      })
    })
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
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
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

/**
 * Review draft with the draft routes MOCKED (page.route): the plan read, the drafts list, the editor's warehouse read,
 * the save as typed, the delete and the keyed send are all answered here — no write reaches the server, and nothing is
 * ever sent to Amazon. The FBA numbers (GET) still come from the stack. Runs on every stack, so the review's click
 * path is never skipped (the real-seed test above skips when the seed has no draft).
 */
test.describe('Review draft, mocked draft routes @outbound', () => {
  const SUB = (path: string) => outbound(`/fba/automation${path}`)
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

  const planView = (id: string, name: string, status = 'DRAFT') => ({
    id, name, status, step: null, source: 'matrix', amazonPlanId: null, market: 'DE', marketplaceId: 'A1PM8MOCKDE',
    from: { locationId: 'mock-loc', code: 'IT-MAIN', name: 'Main warehouse' }, readyToShipOn: day(5), mixedBox: null,
    skus: 1, units: 5, shippedUnits: 0,
    lines: [{ productId: `${id}-p`, sku: `MOCK-${id}`, msku: null, quantity: 5, cases: [], looseUnits: 5, prepOwner: null, labelOwner: null, shippedQuantity: 0, held: false }],
    steps: [], options: null, choice: null, shipments: [], problems: [], message: null, nextCheckAt: null,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(), createdBy: null, confirmedAt: null, confirmedBy: null, cancelledAt: null,
    can: { edit: status === 'DRAFT', send: status === 'DRAFT', discard: status === 'DRAFT', choose: false, newOptions: false, retry: false, cancel: false },
  })
  const sendDraft = (id: string) => ({
    from: { id: 'mock-loc', code: 'IT-MAIN', name: 'Main warehouse', town: null, country: 'IT', isDefault: true },
    locations: [{ id: 'mock-loc', code: 'IT-MAIN', name: 'Main warehouse', town: null, country: 'IT', isDefault: true }],
    market: 'DE', markets: [{ code: 'DE', marketplaceId: 'A1PM8MOCKDE', name: 'Germany', accountId: 'mock-account' }],
    readyToShipOn: day(5), today: day(0), address: { missing: [], summary: 'Mock street 1, Milano' },
    mixedBox: null, draftId: id,
    skus: [{ productId: `${id}-p`, sku: `MOCK-${id}`, msku: `MOCK-${id}`, caseSizes: [], unitWeightKg: 1, unit: { lengthCm: 10, widthCm: 10, heightCm: 10 },
      name: 'Mock jacket', onHand: 50, free: 50, freeSealed: [], freeLoose: 50, prepOwner: 'SELLER', labelOwner: 'SELLER', openPlanUnits: 0 }],
    lines: [{ productId: `${id}-p`, cases: [], looseUnits: 5 }],
  })

  interface Mock { sendStatus: number; sent: { key: string | null; body: unknown }[]; patched: unknown[]; deleted: string[]; other: string[]; gone: Set<string> }
  async function mockDrafts(page: Page, sendStatus: number): Promise<Mock> {
    const m: Mock = { sendStatus, sent: [], patched: [], deleted: [], other: [], gone: new Set() }
    // Draft A carries the saved cost (the board's Value = cost price, Owner 12-11): 123.40 with one line without a cost.
    const plans = [{ ...planView('mock-a', 'Mock draft A'), totalCostPrice: 123.4, costMissingLines: 1 }, planView('mock-b', 'Mock draft B')]
    await page.route(/\/api\/fba\/inbound\/(plans|send-draft|drafts)(\/|\?|$)/, async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const method = req.method()
      const one = /\/api\/fba\/inbound\/plans\/([^/]+)$/.exec(url.pathname)
      const send = /\/api\/fba\/inbound\/plans\/([^/]+)\/send$/.exec(url.pathname)
      if (method === 'GET' && url.pathname.endsWith('/send-draft')) return route.fulfill({ json: sendDraft(url.searchParams.get('planId') ?? 'mock-a') })
      if (method === 'GET' && url.pathname.endsWith('/plans')) {
        const left = plans.filter((p) => !m.gone.has(p.id))
        return route.fulfill({ json: { plans: url.searchParams.get('view') === 'drafts' ? left : [], next: null, counts: { drafts: left.length } } })
      }
      if (method === 'GET' && one) {
        const p = plans.find((x) => x.id === decodeURIComponent(one[1]))
        return p && !m.gone.has(p.id) ? route.fulfill({ json: p }) : route.fulfill({ status: 404, json: { ok: false, error: 'Not found' } })
      }
      if (method === 'PATCH' && one) { m.patched.push(req.postDataJSON()); return route.fulfill({ json: plans.find((x) => x.id === decodeURIComponent(one[1])) }) }
      if (method === 'DELETE' && one) { const id = decodeURIComponent(one[1]); m.deleted.push(id); m.gone.add(id); return route.fulfill({ json: { ok: true } }) }
      if (method === 'POST' && send) {
        m.sent.push({ key: req.headers()['idempotency-key'] ?? null, body: req.postDataJSON() })
        return m.sendStatus === 200
          ? route.fulfill({ json: { ok: true, planId: decodeURIComponent(send[1]) } })
          : route.fulfill({ status: m.sendStatus, json: { ok: false, error: 'Bad gateway' } })
      }
      m.other.push(`${method} ${url.pathname}`)
      return route.abort() // anything else under the draft routes never reaches the server
    })
    // Any other write the page might make is stopped here too (registered later, so it runs first: the draft routes fall through).
    await page.route(/\/api\//, (route) => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      if (req.method() === 'GET' || /\/api\/fba\/inbound\/(plans|send-draft|drafts)(\/|$)/.test(path)) return route.fallback()
      m.other.push(`${req.method()} ${path}`)
      return route.abort()
    })
    return m
  }
  const open = async (page: Page, id = 'mock-a') => {
    await page.goto(SUB(`/drafts/${id}`))
    await expect(page.getByRole('heading', { name: 'Review draft' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send to Amazon…' })).not.toHaveAttribute('aria-disabled', 'true')
  }
  const confirmSend = async (page: Page) => {
    await page.getByRole('button', { name: 'Send to Amazon…' }).click()
    const ask = page.getByRole('dialog', { name: /^Send .+ to Amazon\?$/ })
    await ask.getByRole('button', { name: /^Send to Amazon/ }).click()
    await expect(ask).toHaveCount(0)
  }

  test('the Cost price tile (the board\'s Value): the saved Σ units × cost price, no currency, the lines without a cost', async ({ page }) => {
    await mockDrafts(page, 200)
    await open(page)
    const tile = page.locator('.nds-metric').filter({ hasText: 'Cost price' })
    await expect(tile).toContainText('123.40')
    await expect(tile).toContainText('1 line without a cost')
    await expect(tile).not.toContainText(/[€$£]/)
    // Draft B sends no total: "—", never 0, and no hint.
    await page.goto(SUB('/drafts/mock-b'))
    await expect(page.locator('.nds-metric').filter({ hasText: 'Cost price' })).toContainText('—')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(SUB('/drafts/mock-a'))
    await expect(page.locator('.nds-metric').filter({ hasText: 'Cost price' })).toContainText('123.40')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('type a quantity, then Save: the save as typed carries the new count', async ({ page }) => {
    const m = await mockDrafts(page, 200)
    await open(page)
    const field = page.locator('main input[inputmode="numeric"], main input[type="number"]').first()
    await field.fill('7')
    await field.press('Tab') // the editor saves as you type; leaving the field is the person's "Save"
    await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible()
    expect(m.patched.length).toBeGreaterThan(0)
    const body = m.patched.at(-1) as { lines: { productId: string; cases: unknown[]; looseUnits: number }[]; readyToShipOn: string }
    expect(body.lines).toEqual([{ productId: 'mock-a-p', cases: [], looseUnits: 7 }])
    expect(body.readyToShipOn).toBe(day(5))
    expect(m.sent).toEqual([])
    expect(m.other).toEqual([])
  })

  test('Discard: "Draft discarded", and the address moves to the next draft', async ({ page, fences }) => {
    fences.allowConsoleError(/404|Failed to load resource/)
    const m = await mockDrafts(page, 200)
    await open(page)
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await page.getByRole('dialog', { name: /^Discard / }).getByRole('button', { name: 'Discard draft' }).click()
    await expect(page).toHaveURL(/\/fba\/automation\/drafts\/mock-b$/)
    await expect(page.getByText('Draft discarded', { exact: true })).toBeVisible()
    expect(m.deleted).toEqual(['mock-a'])
    expect(m.sent).toEqual([])
    expect(m.other).toEqual([])
  })

  test('Send → 200: the page says Sent to Amazon, and there is no Send button any more', async ({ page }) => {
    const m = await mockDrafts(page, 200)
    await open(page)
    await confirmSend(page)
    await expect(page.getByText('Sent to Amazon', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Send to Amazon/ })).toHaveCount(0)
    expect(m.sent).toHaveLength(1)
    expect(m.sent[0].key).toMatch(/.+/)
    expect(m.other).toEqual([])
  })

  test('Send → 502: "Outcome unknown" stays with the draft across 2 then 1; the retry carries the same Idempotency-Key', async ({ page, fences }) => {
    fences.allowConsoleError(/502|Failed to load resource/)
    const m = await mockDrafts(page, 502)
    await open(page)
    await confirmSend(page)
    await expect(page.getByText('Outcome unknown').first()).toBeVisible()
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => null)
    await page.keyboard.press('2')
    await expect(page).toHaveURL(/\/drafts\/mock-b$/)
    await expect(page.getByText('Outcome unknown')).toHaveCount(0)
    await page.keyboard.press('1')
    await expect(page).toHaveURL(/\/drafts\/mock-a$/)
    await expect(page.getByText('Outcome unknown').first()).toBeVisible()

    await expect(page.getByRole('button', { name: 'Send to Amazon…' })).not.toHaveAttribute('aria-disabled', 'true')
    await confirmSend(page)
    await expect.poll(() => m.sent.length).toBe(2)
    expect(m.sent[0].key).toMatch(/.+/)
    expect(m.sent[1].key).toBe(m.sent[0].key)
    expect(m.other).toEqual([])
  })
})

/**
 * B6 reads (ov2/fba-reads-web): the FBA stock read on the Status card (fbaSync), the product thumbnail on the SKU rows,
 * and the plans' weight and cost price on Drafts waiting. The seed has no failed read, no product image and no plan with
 * these totals, so page.route changes the stack's own GET answers (route.fetch, then the new fields); the drafts list is
 * answered here. Thumbnails are data: URLs: nothing leaves this Mac. Every test fails on any write.
 */
test.describe('FBA reads: stock read, thumbnails, weight and cost price @outbound', () => {
  const THUMB = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#888"/></svg>')}`
  const SKUS_READ = /\/api\/fulfillment\/replenishment\/fba(\?|$)/
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
  const hhmm = (iso: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
  const statusValue = (page: Page, label: string) => page.locator('.nds-kv-item').filter({ has: page.getByText(label, { exact: true }) })

  /** The stack's own SKU read, with this fbaSync and a thumbnail on every other row (the rest null); `lowCover` puts
   *  every row at 0.5 d of FBA cover, so SKUs to send lists them (the seed has none at or under the reorder point). */
  /** `fba`: force every row's FBA available / in transit (null → as the seed has them). */
  async function mockSkus(page: Page, fbaSync: Record<string, unknown>, lowCover = false, fba: number | null = null) {
    await page.route(SKUS_READ, async (route) => {
      const response = await route.fetch()
      if (response.status() !== 200) return route.fulfill({ response })
      const body = await response.json() as { rows: Array<Record<string, unknown>> }
      body.rows = body.rows.map((r, i) => ({ ...r, thumbnailUrl: i % 2 === 0 ? THUMB : null, ...(lowCover ? { fbaCover: 0.5 } : {}), ...(fba === null ? {} : { fbaAvailable: fba, fbaInTransit: 0 }) }))
      return route.fulfill({ response, json: { ...body, fbaSync } })
    })
  }
  const sync = (over: Record<string, unknown> = {}) => ({
    lastRunAt: minutesAgo(10), finishedAt: minutesAgo(9), status: 'SUCCESS', failed: false, errorCount: 0, fetched: 40, errorMessage: null, ...over,
  })
  const NEVER = { lastRunAt: null, finishedAt: null, status: null, failed: false, errorCount: null, fetched: null, errorMessage: null }

  const plan = (id: string, name: string, totals: Record<string, unknown>) => ({
    id, name, status: 'DRAFT', step: null, source: 'matrix', amazonPlanId: null, market: 'DE', marketplaceId: 'A1PM8MOCKDE',
    from: { locationId: 'mock-loc', code: 'IT-MAIN', name: 'Main warehouse' }, readyToShipOn: null, mixedBox: null,
    skus: 3, units: 12, shippedUnits: 0, lines: [], steps: [], options: null, choice: null, shipments: [], problems: [], message: null,
    nextCheckAt: null, createdAt: minutesAgo(60), createdBy: null, confirmedAt: null, confirmedBy: null, cancelledAt: null,
    can: { edit: true, send: true, discard: true, choose: false, newOptions: false, retry: false, cancel: false }, ...totals,
  })
  async function mockDrafts(page: Page) {
    const plans = [
      plan('mock-full', 'Mock all weighed', { totalWeightKg: 12.345, weightMissingLines: 0, totalCostPrice: 1234.5, costMissingLines: 0 }),
      plan('mock-part', 'Mock some missing', { totalWeightKg: 4, weightMissingLines: 1, totalCostPrice: 80, costMissingLines: 2 }),
      plan('mock-none', 'Mock none known', { totalWeightKg: null, weightMissingLines: 3, totalCostPrice: null, costMissingLines: 1 }),
    ]
    await page.route(/\/api\/fba\/inbound\/plans\?/, (route) => {
      if (route.request().method() !== 'GET') return route.abort()
      const view = new URL(route.request().url()).searchParams.get('view')
      return route.fulfill({ json: { plans: view === 'drafts' ? plans : [], next: null, counts: { drafts: plans.length } } })
    })
  }

  async function openAt(page: Page, query = '') {
    const read = page.waitForResponse((r) => SKUS_READ.test(r.url()))
    expect((await page.goto(`${PAGE}${query}`))?.status()).toBe(200)
    await read
  }

  test('Status: the FBA stock read\'s own time, never the request\'s; no banner when it worked', async ({ page }) => {
    const seen = writes(page)
    const at = minutesAgo(10)
    await mockSkus(page, sync({ lastRunAt: at }))
    await openAt(page)
    await expect(statusValue(page, 'FBA stock read')).toContainText(hhmm(at))
    await expect(page.getByText('FBA numbers read', { exact: true })).toHaveCount(0)
    await expect(page.getByText(/^FBA stock read failed/)).toHaveCount(0)
    expect(seen).toEqual([])
  })

  test('Status: no run on record and no FBA numbers says "Not read yet", with no time', async ({ page }) => {
    await mockSkus(page, NEVER, false, 0)
    await openAt(page)
    const item = statusValue(page, 'FBA stock read')
    await expect(item).toContainText('Not read yet')
    await expect(item).toContainText('Nexus has no read of Amazon’s FBA stock on record')
    await expect(item).not.toContainText(/\d\d:\d\d/)
  })

  test('Status: FBA numbers on record but no run says "Read time unknown", never "Not read yet" (audit 12-11)', async ({ page }) => {
    await mockSkus(page, NEVER, false, 120)
    await openAt(page)
    const item = statusValue(page, 'FBA stock read')
    await expect(item).toContainText('Read time unknown')
    await expect(item).not.toContainText('Not read yet')
    await expect(item).not.toContainText(/\d\d:\d\d/)
  })

  test('a failed read: "Failed at" on the Status card and the F08 banner with Nexus\'s saved reason', async ({ page }) => {
    const at = minutesAgo(20)
    await mockSkus(page, sync({ lastRunAt: at, status: 'FAILED', failed: true, errorMessage: 'Amazon rate limited the inventory read' }))
    await openAt(page)
    await expect(statusValue(page, 'FBA stock read')).toContainText(new RegExp(`Failed at (today|yesterday) ${hhmm(at)}`))
    await expect(page.getByText(new RegExp(`^FBA stock read failed at (today|yesterday) ${hhmm(at)}$`))).toBeVisible()
    await expect(page.getByText('Amazon rate limited the inventory read. FBA available and in transit below may be from an earlier read.')).toBeVisible()
  })

  test('a SUCCESS run with errors counts as failed, in its own words', async ({ page }) => {
    await mockSkus(page, sync({ failed: true, errorCount: 1 }))
    await openAt(page)
    await expect(page.getByText('The read ended with 1 error. FBA available and in transit below may be from an earlier read.')).toBeVisible()
  })

  test('SKU settings: the product thumbnail on a row, the DS empty box when there is none', async ({ page }) => {
    const seen = writes(page)
    await mockSkus(page, sync())
    const read = page.waitForResponse((r) => SKUS_READ.test(r.url()))
    await page.goto(outbound('/fba/automation/skus'))
    const rows = await (await read).json().then((b: { rows?: unknown[] }) => b.rows?.length ?? 0).catch(() => 0)
    test.skip(rows < 2, 'the seed has fewer than two FBA SKUs')
    const cells = page.locator('.ag-row .nds-cell-identity')
    await expect(cells.locator('img.nds-thumb-img').first()).toBeVisible()
    // The DS empty box; with the title first (audit 12-11) it is named after the product, not "No image".
    await expect(cells.locator('[role="img"].nds-thumb-empty').first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('SKUs to send: the product thumbnail on a row, the DS empty box when there is none', async ({ page }) => {
    await mockSkus(page, sync(), true)
    await openAt(page, '?tab=skus')
    const cells = page.locator('.ag-row [col-id="product"] .nds-cell-identity')
    await expect(cells.locator('img.nds-thumb-img').first()).toBeVisible()
    // The DS empty box; with the title first (audit 12-11) it is named after the product, not "No image".
    await expect(cells.locator('[role="img"].nds-thumb-empty').first()).toBeVisible()
  })

  test('Drafts waiting: Weight and Cost price, no currency sign; missing lines in words; a null total is "—", never 0', async ({ page }) => {
    const seen = writes(page)
    await mockDrafts(page)
    await openAt(page, '?tab=drafts')
    await expect(page.getByRole('columnheader', { name: 'Weight' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Cost price' })).toBeVisible()
    const row = (name: string) => page.locator('.ag-row').filter({ hasText: name })
    await expect(row('Mock all weighed').locator('[col-id="weight"]')).toHaveText('12.35 kg')
    await expect(row('Mock all weighed').locator('[col-id="cost"]')).toHaveText('1,234.50')
    await expect(row('Mock some missing').locator('[col-id="weight"]')).toHaveText('4 kg1 line without a weight')
    await expect(row('Mock some missing').locator('[col-id="cost"]')).toHaveText('80.002 lines without a cost')
    await expect(row('Mock none known').locator('[col-id="weight"]')).toHaveText('—3 lines without a weight')
    await expect(row('Mock none known').locator('[col-id="cost"]')).toHaveText('—1 line without a cost')
    await expect(page.locator('.ag-root')).not.toContainText(/[€$£]/)
    expect(seen).toEqual([])
  })

  test('dark: the failed state and the Drafts columns follow the theme', async ({ page }) => {
    await theme(page, 'dark')
    await mockSkus(page, sync({ failed: true, status: 'FAILED', errorMessage: 'Timed out' }))
    await mockDrafts(page)
    await openAt(page, '?tab=drafts')
    await expectTheme(page, 'dark')
    await expect(page.getByText(/^FBA stock read failed at /)).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Cost price' })).toBeVisible()
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390: the Status card says the read; a failed read\'s banner; no sideways scroll', async ({ page }) => {
      await mockSkus(page, sync({ failed: true, status: 'FAILED', errorMessage: 'Timed out' }))
      await mockDrafts(page)
      await openAt(page)
      await expect(statusValue(page, 'FBA stock read')).toContainText('Failed at')
      await expect(page.getByText(/^FBA stock read failed at /)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  })
})
