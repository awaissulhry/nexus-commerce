/**
 * FBA home › Proposals — Skip with the ticks, for real: first one SKU of a proposal, then a whole proposal. Only what was
 * ticked is skipped, the reason is stored, and what is left of the first proposal can still be approved. Nothing is sent to
 * Amazon. Gate stack only: ../_area/books.ts.
 *
 *   zsh $GATE_STACK e2e --tree <worktree> --page stock -c smoke/supply/supply.config.ts fba-skip-real
 */
import type { Page } from '@playwright/test'
import { books, expectNoWorker, freshGateSeed, gateRows, type Json } from '../_area/books'
import { WORKSPACE } from '../_area/env'
import { expect, test } from '../_area/test'

const CHILD_REASON = 'Enough at Amazon'
const CARD_REASON = 'Product is ending'

const home = (proposal: string) => `/w/${WORKSPACE}/fulfillment/outbound/fba?view=proposals&proposal=${proposal}`
const cardsNow = async () => new Map((await gateRows(
  `SELECT id, market, status, units, skus, lines, "skipReason", "planId", "decidedBy" FROM "FbaAutomationProposal" WHERE "workspaceId" = $1`, [WORKSPACE],
)).map((r) => [r.id as string, r]))
const active = (card: Json): Json[] => (card.lines as Json[]).filter((l) => !l.skipped && l.units > 0)
/** Every part of a table row (a pinned column is a part of its own). */
const row = (page: Page, id: string) => page.locator(`.ag-row[row-id=${JSON.stringify(id)}]`)

test.describe('@supply FBA Proposals: Skip with the ticks, for real', () => {
  test.beforeEach(() => freshGateSeed('fba'))
  test.afterAll(() => freshGateSeed('fba'))

  test('@supply one ticked SKU, then one ticked proposal: only those are skipped, with the reason; the rest can still be approved', async ({ page, fences }) => {
    await expectNoWorker()
    const before = await cardsNow()
    const pending = [...before.values()].filter((c) => c.status === 'PENDING')
    const first = pending.find((c) => active(c).length >= 3)!
    const second = pending.find((c) => c.id !== first?.id && active(c).length >= 2)!
    expect(first && second, 'the seed has two pending proposals with several SKUs').toBeTruthy()
    const [gone, ...stay] = active(first)

    const sent: Json[] = []
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/fba\//.test(r.url())) sent.push(r.postDataJSON() as Json) })
    const skipOf = (id: string) => new RegExp(`/automation/proposals/${id}/skip$`)
    const restUntouched = async (changed: string[]) => {
      for (const [id, card] of await cardsNow()) if (!changed.includes(id)) expect(card, `${id} was not ticked`).toEqual(before.get(id))
    }

    // One SKU.
    await page.goto(home(first.id))
    await row(page, `${first.id}~${gone.productId}`).getByRole('checkbox').first().check()
    await page.getByRole('button', { name: 'Skip 1 SKU', exact: true }).click()
    await books(page, 'POST', skipOf(first.id), () => page.getByRole('menuitem', { name: CHILD_REASON, exact: true }).click())
    expect(sent).toEqual([{ reason: CHILD_REASON, productIds: [gone.productId] }])
    const one = (await cardsNow()).get(first.id)!
    expect(one.status, 'the proposal stays open').toBe('PENDING')
    expect((one.lines as Json[]).find((l) => l.productId === gone.productId)).toMatchObject({ skipped: true, skipReason: CHILD_REASON })
    expect(active(one), 'its other SKUs are as they were').toEqual(stay)
    expect([one.units, one.skus]).toEqual([stay.reduce((n, l) => n + Number(l.units), 0), stay.length])
    await restUntouched([first.id])
    await expect(page.getByText(/ ticked$/), 'the ticks are gone').toHaveCount(0)

    // A whole proposal.
    await row(page, second.id).getByRole('checkbox').first().check()
    await page.getByRole('button', { name: 'Skip 1 proposal', exact: true }).click()
    await books(page, 'POST', skipOf(second.id), () => page.getByRole('menuitem', { name: CARD_REASON, exact: true }).click())
    expect(sent.slice(1)).toEqual([{ reason: CARD_REASON }])
    const two = (await cardsNow()).get(second.id)!
    expect(two).toMatchObject({ status: 'SKIPPED', skipReason: CARD_REASON, planId: null })
    expect(two.decidedBy).toBeTruthy()
    await restUntouched([first.id, second.id])

    // What is left of the first proposal can still be approved: the button counts it and the server is asked. This stack has
    // no Amazon sign-in on purpose, so the server refuses here, the page says why, and nothing changes. What an approve puts
    // in the draft after a skipped SKU (the others only) is tested on the server: proposals.vitest.test.ts, "skip some lines".
    fences.allowConsoleError(/status of 400/)
    await page.goto(home(first.id))
    const approve = row(page, first.id).getByRole('button', { name: `Approve → draft · ${one.units}`, exact: true })
    const [answer] = await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(`/automation/proposals/${first.id}/approve`)), approve.click()])
    const refusal = `No Amazon account sells in ${first.market}`
    expect([answer.status(), (await answer.json()).error]).toEqual([400, refusal])
    await expect(page.getByText(refusal).first()).toBeVisible()
    expect((await cardsNow()).get(first.id)).toEqual(one)
    await restUntouched([first.id, second.id])
  })
})
