/**
 * FBA home › Proposals — Skip with the ticks, for real: first one SKU of a proposal, then a whole proposal. Only what was
 * ticked is skipped, the reason is stored, and what is left of the first proposal is still approved into a draft (a draft
 * stays in Nexus: nothing is sent to Amazon, and nothing here presses Send). Gate stack only: ../_area/books.ts.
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
  `SELECT id, status, units, skus, lines, "skipReason", "planId", "decidedBy" FROM "FbaAutomationProposal" WHERE "workspaceId" = $1`, [WORKSPACE],
)).map((r) => [r.id as string, r]))
const active = (card: Json): Json[] => (card.lines as Json[]).filter((l) => !l.skipped && l.units > 0)
/** Every part of a table row (a pinned column is a part of its own). */
const row = (page: Page, id: string) => page.locator(`.ag-row[row-id=${JSON.stringify(id)}]`)

test.describe('@supply FBA Proposals: Skip with the ticks, for real', () => {
  test.beforeEach(() => freshGateSeed('fba'))
  test.afterAll(() => freshGateSeed('fba'))

  test('@supply one ticked SKU, then one ticked proposal: only those are skipped, with the reason; the rest is approved', async ({ page }) => {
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

    // What is left of the first proposal is approved: its draft holds the other SKUs, not the skipped one.
    await page.goto(home(first.id))
    const answer = await books(page, 'POST', new RegExp(`/automation/proposals/${first.id}/approve$`), () => row(page, first.id).getByRole('button', { name: /^Approve → draft/ }).click())
    expect([...answer.added].sort()).toEqual(stay.map((l) => l.productId).sort())
    expect(answer.refused).toEqual([])
    expect((await cardsNow()).get(first.id)).toMatchObject({ status: 'APPROVED', planId: answer.planId })
    const draft = await gateRows(`SELECT p.status, l."productId", l.quantity FROM "FbaInboundPlanV2" p JOIN "FbaInboundPlanLine" l ON l."planRowId" = p.id WHERE p.id = $1`, [answer.planId])
    expect([...new Set(draft.map((l) => l.status))], 'a draft in Nexus, not sent').toEqual(['DRAFT'])
    expect(draft.some((l) => l.productId === gone.productId), 'the skipped SKU is not in the draft').toBe(false)
    for (const line of stay) expect(draft.find((l) => l.productId === line.productId)?.quantity, line.sku).toBe(line.units)
    await restUntouched([first.id, second.id])
  })
})
