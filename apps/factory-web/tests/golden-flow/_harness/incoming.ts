import { expect } from '@playwright/test'
import { drained, quiet, scanUntil, signIn, tablet, tile, typePin, worker, WORKERS } from './floor'
import type { Flow } from './flow'
import { press } from './ui'
import { startsWith, words } from './words'

const I = words('floor-incoming')

/**
 * The incoming inspection of a lot of hides, which the factory opens by itself when the delivery is posted: hide by hide on the inspection bench's tablet (as many as the
 * plan's sample asks), the plan's required checks, the decision signed with the inspector's own PIN. Until then the lot is not released.
 */
export async function inspectHides(flow: Flow, lot: { readonly code: string; readonly hides: readonly string[] }): Promise<{ readonly sample: number }> {
  const device = await tablet(flow, 'QC')
  const { page } = device
  const part = (name: string) => page.getByRole('group', { name: I('sections.label'), exact: true }).getByRole('button', { name: startsWith(name) })
  await signIn(flow, device, await worker(flow, 'bench'))
  await tile(page, I('title'))
  await scanUntil(page, lot.code, page.getByRole('group', { name: I('sections.label'), exact: true }), { field: I('scan.lot.label') })
  await flow.shot(page, 'incoming-lot')
  const sample = Number(/(\d+) of \d+ hides/.exec(await page.getByText(/^\d+ of \d+ hides$/).first().innerText())![1])
  const done = Number(/(\d+) of \d+/.exec(await part(I('section.hides')).innerText())![1])
  for (const [at, code] of lot.hides.slice(0, sample).entries()) {
    if (at < done) continue
    const accept = page.getByRole('button', { name: I('hide.accept'), exact: true })
    await scanUntil(page, code, accept, { field: I('hides.scan') })
    if (at === done) await flow.shot(page, 'incoming-hide')
    await press(accept)
    await expect(part(I('section.hides'))).toContainText(I('sections.of', { done: at + 1, of: sample }))
  }
  await drained(page)
  await press(part(I('section.checks')))
  const required = page.getByText(new RegExp(`^${I('checks.left', { count: 1 })}$`)).first()
  await expect(required).toBeVisible()
  await flow.shot(page, 'incoming-checks')
  // The page scrolled, so the row stands where "Checks" was pressed a moment ago: the floor takes no second press there at once.
  await quiet(page, 1_200)
  await press(page.getByRole('button', { name: /^Shade against the swatch/ }).first())
  await quiet(page, 1_200)
  await press(page.getByRole('button', { name: '1', exact: true }).first())
  await flow.shot(page, 'incoming-check')
  await press(page.getByRole('button', { name: I('measure.pass'), exact: true }))
  await expect(required).toBeHidden()
  await drained(page)
  await press(page.getByRole('button', { name: I('decision.go'), exact: true }))
  await expect(page.getByText(I('decision.ready')).first()).toBeVisible()
  await flow.shot(page, 'incoming-decision')
  // "Sign" stands where "To the decision" was: held for three seconds on purpose.
  await quiet(page, 3_200)
  await press(page.getByRole('button', { name: I('decision.sign'), exact: true }))
  await expect(page.getByRole('heading', { name: I('sign.title') }).first()).toBeVisible()
  await typePin(page, WORKERS.bench.pin)
  await expect(page.getByText(I('done.next.RELEASE', { lot: lot.code })).first()).toBeVisible()
  await flow.shot(page, 'incoming-signed')
  return { sample }
}
