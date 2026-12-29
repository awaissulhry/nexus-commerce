import { expect } from '@playwright/test'
import { quiet, signIn, tablet, tile, typePin, worker, WORKERS } from './floor'
import type { Flow } from './flow'
import { press } from './ui'
import { words } from './words'

const I = words('floor-inline')

/**
 * The first piece of a run, which the factory asks for by itself once the first basket is sewn: until it is approved no other basket of the run is worked at that
 * operation. The inspector finds it waiting on the inspection bench's tablet, answers the plan's checks and approves it with their own PIN.
 */
export async function approveFirstPiece(flow: Flow, run: { readonly workOrder: string; readonly bundle: string }): Promise<void> {
  const device = await tablet(flow, 'QC')
  const { page } = device
  await signIn(flow, device, await worker(flow, 'bench'))
  await tile(page, I('title'), { scans: false })
  await expect(page.getByRole('heading', { name: I('open.title') }).first()).toBeVisible()
  await flow.shot(page, 'first-piece-waits')
  await press(page.getByRole('button').filter({ hasText: `${run.workOrder} · ${run.bundle}` }).first())
  await expect(page.getByText(I('fp.holds')).first()).toBeVisible()
  const approve = page.getByRole('button', { name: I('fp.approve'), exact: true })
  // Not before every check that is asked for was answered.
  await expect(page.getByText(I('fp.held.left', { count: 1 })).first()).toBeVisible()
  await expect(approve).toBeDisabled()
  await flow.shot(page, 'first-piece-checks')
  await quiet(page, 1_200)
  await press(page.getByRole('button', { name: /\bPass$/ }).first())
  await expect(page.getByText(I('fp.held.left', { count: 1 }))).toHaveCount(0)
  // The PIN's keys stand where the press was: the floor holds that place for a moment.
  await quiet(page, 1_200)
  await press(approve)
  await expect(page.getByRole('heading', { name: I('sign.approveTitle') }).first()).toBeVisible()
  await typePin(page, WORKERS.bench.pin)
  await expect(page.getByText(I('fp.done.approved')).first()).toBeVisible()
  await flow.shot(page, 'first-piece-approved')
}
