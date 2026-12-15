/**
 * Outbound v2 — the FBA automation, now views of the FBA home (visual pass ov2v/w3-fba-auto; boards F01–F07, spec P2
 * §A1, B2–B6): Proposals, SKUs (+ the SKU window), Rules (+ the rule window and FBA settings), Run log. Real clicks on the
 * local stack with the visual seed (4 rules, 9 runs, 5 proposals).
 *
 * Nothing here approves, skips, saves or runs: every test checks that opening and reading writes nothing. The old
 * automation addresses redirect into the home. Every test fails on a console error and on any request off this Mac.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fba-automation.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, outbound, test } from './_fixtures/test'

const HOME = outbound('/fba')

async function view(page: Page, query: string) {
  const response = await page.goto(`${HOME}?${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FBA', exact: true }).first()).toBeVisible()
}
const views = (page: Page) => page.getByRole('navigation', { name: 'FBA views' })
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
/** Every write to the FBA routes seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && /\/api\/fba\//.test(new URL(r.url()).pathname)) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  return seen
}

test.describe('FBA automation views @outbound', () => {
  test('the old automation addresses open their view in the home', async ({ page }) => {
    for (const [from, want] of [
      ['/fba/automation', 'proposals'], ['/fba/automation/skus', 'skus'], ['/fba/automation/runs', 'runs'],
      ['/fba/automation/settings', 'rules'], ['/fba/automation/rules/new', 'rules'],
    ] as const) {
      await page.goto(outbound(from))
      await expect.poll(() => param(page, 'view')).toBe(want)
      await expect(views(page).getByRole('link', { name: new RegExp(`^${{ proposals: 'Proposals', skus: 'SKUs', rules: 'Rules', runs: 'Run log' }[want]}`) })).toHaveAttribute('aria-current', 'page')
    }
    await page.goto(outbound('/fba/automation/settings'))
    await expect.poll(() => param(page, 'rule')).toBe('settings')
  })

  test('the menu has one FBA row; the automation has no row of its own', async ({ page }) => {
    await view(page, 'view=proposals')
    const menu = page.getByRole('navigation', { name: /Outbound/ }).first()
    await expect(menu.getByRole('link', { name: /^FBA automation/ })).toHaveCount(0)
  })

  // Key 1 = Today, the landing view: its address carries no view= key.
  test('keys 1–6 switch the views (Today first)', async ({ page }) => {
    await view(page, 'view=proposals')
    await page.locator('body').click({ position: { x: 5, y: 400 } })
    for (const [key, want] of [['4', 'skus'], ['5', 'rules'], ['6', 'runs'], ['3', 'proposals'], ['1', null]] as const) {
      await page.keyboard.press(key)
      await expect.poll(() => param(page, 'view')).toBe(want)
    }
  })

  test('Proposals: the run line, the cover strip and a card with Approve → draft; reading writes nothing', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=proposals')
    await expect(page.getByText(/^Run \d+ \w+ \d\d:\d\d/).first()).toBeVisible()
    await expect(page.getByText('Cover at Amazon, every SKU in a rule')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Approve → draft/ }).first()).toBeVisible()
    await expect(page.getByText(/Nothing goes to Amazon until a person presses Send there/).first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('Proposals: one table; a line opens its Why under itself; ticks are for Skip only, parent, child or both', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=proposals')
    const grid = page.getByRole('grid', { name: 'Proposals' })
    const card = grid.getByRole('row').filter({ has: page.locator('[data-current]') })
    const line = grid.getByRole('row').filter({ has: page.getByRole('button', { name: /^Show why / }) }).first()
    await line.getByRole('checkbox').check()
    await expect(page.getByText(/^1 SKU ticked$/)).toBeVisible()
    await card.getByRole('checkbox').check()
    await expect(page.getByText(/^1 proposal ticked$/)).toBeVisible()
    await line.getByRole('checkbox').uncheck()
    await expect(page.getByText(/^1 proposal ticked$/)).toBeVisible()
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page.getByText(/ ticked$/)).toHaveCount(0)
    await line.getByRole('button', { name: /^Show why / }).click()
    await expect(grid.getByRole('button', { name: /^Hide why / })).toHaveCount(1)
    await expect(grid.getByText('Why', { exact: false }).first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('SKUs: the list, and a row opens the SKU window (Esc closes it); reading writes nothing', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=skus')
    await expect(page.getByText(/^Supply status at Amazon/)).toBeVisible()
    await page.goto(`${HOME}?view=skus&sku=AIREON-VEST-YEL-L`)
    const window = page.getByRole('dialog').first()
    await expect(window).toBeVisible()
    await expect(window.getByText(/^Why (\d+ units|nothing to send)/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(window).toBeHidden()
    await expect.poll(() => param(page, 'sku')).toBeNull()
    expect(seen).toEqual([])
  })

  test('FW-12 / FW-25 (X11, F39): the SKU list v3 — the supply ladder, the v3 columns, the S cell; reading writes nothing', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=skus')
    await expect(page.getByText('Supply status at Amazon, every SKU in a rule')).toBeVisible()
    for (const name of ['Supply', 'Send line · forecast', 'Case pack · u, cm, kg', 'Min – max', 'Ours', 'Amazon restock advice', 'Last night']) {
      await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('columnheader', { name: 'Flag', exact: true })).toHaveCount(0)
    await expect(page.getByText(/ SKUs? in a rule$/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Views: / })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Columns', exact: true })).toBeVisible()
    // The cell's pipeline dots are an image with words; a judged SKU has them once its status is read.
    await expect(page.locator('.nds-supply-s').first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('FW-25 (F40): the SKU window v3 — five tabs, the forecast send line, the case pack, its tab in the address; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await page.goto(`${HOME}?view=skus&sku=AIREON-VEST-YEL-L`)
    const window = page.getByRole('dialog').first()
    for (const name of ['Overview', 'Forecast', 'Case pack', 'Supply story', /^Runs/]) await expect(window.getByRole('tab', { name })).toBeVisible()
    await expect(window.getByRole('heading', { name: / · forecast send line/ })).toBeVisible()
    await expect(window.getByRole('heading', { name: 'Case pack' })).toBeVisible()
    await expect(window.getByRole('link', { name: 'Edit on the product' })).toBeVisible()
    await window.getByRole('tab', { name: 'Runs' }).click()
    await expect.poll(() => param(page, 'tab')).toBe('runs')
    await expect(window.getByText('Last runs (stored numbers)')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect.poll(() => param(page, 'sku')).toBeNull()
    expect(seen).toEqual([])
  })

  test('FW-14 (X13): the SKU window starts with the Supply status card; its last tab is the Supply story (&tab=supply)', async ({ page }) => {
    const seen = writes(page)
    await page.goto(`${HOME}?view=skus&sku=AIREON-VEST-YEL-L`)
    const window = page.getByRole('dialog').first()
    await expect(window.getByRole('region', { name: 'Supply status' })).toBeVisible()
    await expect(window.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await window.getByRole('tab', { name: 'Supply story' }).click()
    await expect.poll(() => param(page, 'tab')).toBe('supply')
    await expect(window.getByText(/^Supply story · AIREON-VEST-YEL-L$/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect.poll(() => param(page, 'tab')).toBeNull()
    expect(seen).toEqual([])
  })

  test('FW-13 (X12): a capped card says which SKU waits for own stock, links its Supply story', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=proposals')
    // The closed row says it; open, the amber line names the SKU.
    const rows = page.getByRole('grid', { name: 'Proposals' }).getByRole('row')
    const card = rows.filter({ hasText: /\d+ SKUs? waits? for own stock/ }).first()
    // Only the ISR seed (seed-fba.mts) has such a card. The rows come first, so that a slow read never looks like "no card".
    await expect(rows.getByRole('button', { name: /^Show / }).first()).toBeVisible()
    const capped = await card.waitFor({ timeout: 3_000 }).then(() => true, () => false)
    test.skip(!capped, 'this seed has no card with a SKU waiting for own stock (seed-fba.mts has one)')
    await card.getByRole('button', { name: /^Show / }).first().click()
    await expect(page.getByText(/ waits for own stock\.$/).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Supply story' }).first()).toHaveAttribute('href', /view=skus&sku=[^&]+.*&tab=supply/)
    await expect(page.getByText('Capped · own stock 0').first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('Rules: the ladder of four steps, the limits and the do / never list; the rule window, limits and FBA settings open; nothing writes', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=rules')
    await expect(page.getByText('Autonomy · this business')).toBeVisible()
    await expect(page.getByRole('radiogroup', { name: 'Automation level' }).getByRole('radio')).toHaveCount(4)
    await expect(page.getByText('Limits Auto keeps · all must hold')).toBeVisible()
    await expect(page.getByText('What Auto will do · never do')).toBeVisible()
    await expect(page.getByText('Business defaults')).toBeVisible()
    await page.goto(`${HOME}?view=rules&rule=new`)
    await expect(page.getByRole('dialog').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect.poll(() => param(page, 'rule')).toBeNull()
    await page.goto(`${HOME}?view=rules&rule=settings`)
    await expect(page.getByRole('dialog').first()).toBeVisible()
    expect(seen.filter((w) => !w.endsWith('/limits/replay'))).toEqual([])
  })

  test('FW-26 (F41): FBA settings v3 — capacity, terms, run and data, notifications; Cancel writes nothing', async ({ page }) => {
    const seen = writes(page)
    await page.goto(`${HOME}?view=rules&rule=settings`)
    const window = page.getByRole('dialog').first()
    await expect(window.getByRole('heading', { name: 'Capacity limits · m³ per month and storage type' })).toBeVisible()
    await expect(window.getByRole('heading', { name: /^Partnered-carrier terms/ })).toBeVisible()
    await expect(window.getByRole('heading', { name: 'Run and data' })).toBeVisible()
    await expect(window.getByText(/^Supply levels from the same days/)).toBeVisible()
    await expect(window.getByRole('table', { name: 'Notifications' })).toBeVisible()
    for (const name of ['Exception card (stopped by a limit) in-app', 'Supply Out or Critical e-mail', 'Supply back to OK webhook']) {
      await expect(window.getByRole('switch', { name })).toBeVisible()
    }
    // The level is the header pill's now: no level control in this window.
    await expect(window.getByRole('radiogroup')).toHaveCount(0)
    await window.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect.poll(() => param(page, 'rule')).toBeNull()
    expect(seen).toEqual([])
  })

  test('Run log: the 30 nights and the runs; nothing writes (more in fba-runlog.spec.ts)', async ({ page }) => {
    const seen = writes(page)
    await view(page, 'view=runs')
    await expect(page.getByRole('heading', { name: 'Last 30 nights' })).toBeVisible()
    await expect(page.getByText('Runs · nightly, on low stock, by hand')).toBeVisible()
    expect(seen).toEqual([])
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('every view fits 390 with no sideways scroll', async ({ page }) => {
      for (const v of ['proposals', 'skus', 'rules', 'runs']) {
        await view(page, `view=${v}`)
        await page.waitForTimeout(500)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), v).toBeLessThanOrEqual(0)
      }
    })
  })
})
