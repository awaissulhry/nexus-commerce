/**
 * Stock books for real: a count set with a reason, a transfer from draft to received, a count session applied, a hold made
 * and released. Each spec presses like a person, loads the page again, and then asks the server. How to run: ../_area/books.ts.
 * Adjust and transfer run at desktop and at phone width. It finds things by role and name only: the tables may change, the words are the boards'.
 */
import { books, freshGateSeed, holding, openRead, server, writesOf } from '../_area/books'
import type { Page } from '@playwright/test'
import { PHONE, expect, stock, test } from '../_area/test'

async function adjust(page: Page, phone: boolean) {
  const SKU = 'MOSS-PNT-BLK-M'
  const url = stock(`?product=${SKU}&tab=stock`)
  // The desktop table has the number as a button; the phone has one card per warehouse with its numbers and "Set count".
  const card = page.locator('div').filter({ has: page.getByText('IT-MAIN', { exact: true }) }).filter({ has: page.getByRole('button', { name: 'Set count' }) }).last()
  const setAt = (n: number) => phone ? card.filter({ has: page.getByText(String(n), { exact: true }) }).getByRole('button', { name: 'Set count' }) : page.getByRole('button', { name: `Set the count at IT-MAIN: ${n}`, exact: true })
  await page.goto(url)
  await expect(phone ? card : page.getByRole('table', { name: `Stock of ${SKU} by location` })).toBeVisible()
  const before = await holding(page, SKU)
  const was = before.at('IT-MAIN')
  const writes = writesOf(page)

  await setAt(was.onHand).click()
  const dialog = page.getByRole('dialog', { name: 'Set the count' })
  await dialog.getByRole('combobox', { name: 'Warehouse' }).selectOption({ label: `IT-MAIN · on hand ${was.onHand}` })
  await dialog.getByRole('textbox', { name: 'New count' }).fill(String(was.onHand + 3))
  await dialog.getByRole('combobox', { name: 'Reason' }).selectOption({ label: 'Found' })
  const answer = await books(page, 'POST', /\/api\/stock\/adjust-location$/, () => dialog.getByRole('button', { name: 'Save the count' }).click())
  expect(answer).toMatchObject({ ok: true, noop: false })
  await expect(page.getByText(`IT-MAIN · ${SKU} set to ${was.onHand + 3} (+3, Found)`).first()).toBeVisible()
  expect(writes, 'one press, one booking').toHaveLength(1)

  await page.goto(url)
  await expect(setAt(was.onHand + 3)).toBeVisible()
  const after = await holding(page, SKU)
  expect(after.at('IT-MAIN')).toEqual({ onHand: was.onHand + 3, reserved: was.reserved, available: was.available + 3 })
  expect(after.ownTotal).toBe(before.ownTotal + 3)
  expect(after.fba).toBe(before.fba)
}

async function transfer(page: Page, phone: boolean) {
  const SKU = 'AIREON-HLM-WHT-56'
  await page.goto(stock('/transfers?new=1'))
  const make = page.getByRole('dialog', { name: 'New transfer' })
  await expect(make).toBeVisible()
  const start = await holding(page, SKU)
  const from = start.at('IT-MAIN')
  const to = start.at('IT-OVF')
  expect(from.available, 'the seed has 2 free units to send').toBeGreaterThanOrEqual(2)

  await make.getByRole('combobox', { name: 'From' }).selectOption({ label: 'IT-MAIN · Main warehouse' })
  await make.getByRole('combobox', { name: 'To', exact: true }).selectOption({ label: 'IT-OVF · Overflow store' })
  const scan = make.getByRole('searchbox', { name: 'Scan or type a SKU or name' })
  await scan.fill(SKU)
  await scan.press('Enter')
  await make.getByRole('button', { name: `One more ${SKU}` }).click()
  const draft = await books(page, 'POST', /\/api\/stock\/transfer-orders$/, () => make.getByRole('button', { name: 'Save draft' }).click())
  const number = draft.transfer.number as string
  expect(number).toMatch(/^TR-/)

  // After each step the page is loaded again: the window shows the new status and the server the new numbers.
  const open = async (status: string) => {
    await page.goto(stock(`/transfers?transfer=${number}`))
    const win = page.getByRole('dialog', { name: new RegExp(number) })
    await expect(win.getByText(status, { exact: true }).first()).toBeVisible()
    return win
  }
  const check = async (step: string, want: { main: [number, number]; ovf: number; inTransit: number }) => {
    const now = await holding(page, SKU)
    expect(now.at('IT-MAIN'), `${step}: IT-MAIN`).toEqual({ onHand: want.main[0], reserved: want.main[1], available: want.main[0] - want.main[1] })
    expect(now.at('IT-OVF').onHand, `${step}: IT-OVF`).toBe(want.ovf)
    expect(now.inTransit, `${step}: in transit`).toBe(want.inTransit)
    expect(now.ownTotal, `${step}: the total never moves`).toBe(start.ownTotal)
  }

  let win = await open('Draft')
  await check('draft', { main: [from.onHand, from.reserved], ovf: to.onHand, inTransit: start.inTransit })
  await books(page, 'POST', /\/transfer-orders\/[^/]+\/ready$/, () => win.getByRole('button', { name: 'Mark ready' }).click())

  win = await open('Ready · reserved at source')
  await check('ready', { main: [from.onHand, from.reserved + 2], ovf: to.onHand, inTransit: start.inTransit })
  await books(page, 'POST', /\/transfer-orders\/[^/]+\/ship$/, () => win.getByRole('button', { name: 'Ship', exact: true }).click())

  win = await open('In transit')
  await check('shipped', { main: [from.onHand - 2, from.reserved], ovf: to.onHand, inTransit: start.inTransit + 2 })
  await win.getByRole('button', { name: 'Receive', exact: true }).click()
  const desk = page.getByRole('dialog', { name: new RegExp(`^Receive ${number} at `) })
  await books(page, 'POST', /\/transfer-orders\/[^/]+\/receive$/, () => desk.getByRole('button', { name: phone ? 'Receive 2' : 'Receive 2 units', exact: true }).click())

  await open('Received')
  await check('received', { main: [from.onHand - 2, from.reserved], ovf: to.onHand + 2, inTransit: start.inTransit })
  const { transfer } = await server(page, `/api/stock/transfer-orders/by-number/${number}`)
  expect(transfer.lines.map((l: Record<string, number>) => [l.quantity, l.quantityShipped, l.quantityReceived, l.quantityLost])).toEqual([[2, 2, 2, 0]])
}

test.describe('@stock books for real', () => {
  test.beforeEach(() => freshGateSeed('stock'))
  test.afterAll(() => freshGateSeed('stock'))

  test('@stock adjust: the count is set with a reason, once, and stays after a reload', ({ page }) => adjust(page, false))
  test('@stock transfer: draft, ready, shipped, received; no unit is made or lost on the way', ({ page }) => transfer(page, false))

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE })
    test('@stock adjust at 390: the same booking from the warehouse card', ({ page }) => adjust(page, true))
    test('@stock transfer at 390: the same four steps', ({ page }) => transfer(page, true))
  })

  test('@stock count: a difference is applied to the shelf, the other lines are ignored, the count is complete', async ({ page }) => {
    const SKU = 'MOSS-VEST-GRN-M'
    const COUNT = 'isr2_st_count_draft'
    const url = stock(`/counts/${COUNT}`)
    const read = async () => (await server(page, `/api/fulfillment/cycle-counts/${COUNT}`)).count
    await page.goto(url)
    const start = page.getByRole('button', { name: 'Start', exact: true })
    await expect(start).toBeVisible()
    const before = await holding(page, SKU)
    const was = before.at('IT-RICCIONE').onHand
    const lines = (await read()).items.length as number

    await books(page, 'POST', /\/cycle-counts\/[^/]+\/start$/, () => start.click())
    const counted = page.getByRole('textbox', { name: `Counted ${SKU}`, exact: true })
    await counted.fill(String(was + 2))
    await books(page, 'PATCH', /\/cycle-counts\/[^/]+\/items\/[^/]+$/, () => counted.press('Enter'))
    expect((await holding(page, SKU)).at('IT-RICCIONE').onHand, 'a counted line books nothing yet').toBe(was)

    await page.getByRole('button', { name: `Apply ${SKU}`, exact: true }).click()
    const apply = page.getByRole('dialog', { name: 'Apply 1 counted line?' })
    await books(page, 'POST', /\/items\/[^/]+\/reconcile$/, () => apply.getByRole('button', { name: 'Apply 1 line' }).click())
    await expect(page.getByText(`${SKU} applied: the shelf is ${was + 2}`).first()).toBeVisible()

    for (let left = lines - 1; left > 0; left -= 1) {
      await page.getByRole('button', { name: /^Ignore [A-Z]+-/ }).first().click()
      const ignore = page.getByRole('dialog', { name: /^Ignore / })
      await ignore.getByRole('textbox', { name: 'Why (kept in the count)' }).fill('Not counted in this test')
      await books(page, 'POST', /\/items\/[^/]+\/ignore$/, () => ignore.getByRole('button', { name: /^Ignore (the line|1 line)$/ }).click())
      await expect(ignore).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'Complete', exact: true }).click()
    const done = page.getByRole('dialog', { name: 'Complete this count?' })
    await books(page, 'POST', /\/cycle-counts\/[^/]+\/complete$/, () => done.getByRole('button', { name: 'Complete', exact: true }).click())

    await openRead(page, url, /\/cycle-counts\/[^/]+$/)
    await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Complete', exact: true })).toHaveCount(0)
    const count = await read()
    expect(count.status).toBe('COMPLETED')
    expect(count.bookedNet).toBe(2)
    expect(count.items.map((i: { status: string }) => i.status).sort()).toEqual([...Array(lines - 1).fill('IGNORED'), 'RECONCILED'])
    const after = await holding(page, SKU)
    expect(after.at('IT-RICCIONE').onHand).toBe(was + 2)
    expect(after.ownTotal).toBe(before.ownTotal + 2)
  })

  test('@stock hold and release: the units are kept back, then free again; on hand never moves', async ({ page }) => {
    const SKU = 'XAVIA-GLV-BLK-S'
    const url = stock(`/reserved?q=${SKU}`)
    const release = page.getByRole('button', { name: `Release 2 of ${SKU}` })
    await page.goto(url)
    await expect(page.getByRole('button', { name: 'New reservation' })).toBeVisible()
    const start = (await holding(page, SKU)).at('IT-MAIN')
    expect(start.available, 'the seed has 2 free units to hold').toBeGreaterThanOrEqual(2)

    await page.getByRole('button', { name: 'New reservation' }).click()
    const dialog = page.getByRole('dialog', { name: 'New reservation' })
    await dialog.getByRole('textbox', { name: 'SKU' }).fill(SKU)
    await dialog.getByRole('combobox', { name: 'Warehouse' }).selectOption({ label: 'IT-MAIN' })
    await dialog.getByRole('textbox', { name: 'Units to reserve' }).fill('2')
    const held = await books(page, 'POST', /\/api\/stock\/holds$/, () => dialog.getByRole('button', { name: 'Reserve', exact: true }).click())
    const id = held.reservation.id as string

    await page.goto(url)
    await expect(release).toBeVisible()
    expect((await holding(page, SKU)).at('IT-MAIN')).toEqual({ onHand: start.onHand, reserved: start.reserved + 2, available: start.available - 2 })
    const active = (await server(page, '/api/stock/reservations?status=active&limit=200')).reservations as { id: string; quantity: number }[]
    expect(active.find((r) => r.id === id)?.quantity).toBe(2)

    await release.click()
    const sure = page.getByRole('dialog', { name: 'Release 2 units?' })
    await books(page, 'POST', /\/api\/stock\/holds\/[^/]+\/release$/, () => sure.getByRole('button', { name: 'Release', exact: true }).click())

    await openRead(page, url, /\/api\/stock\/reservations$/)
    await expect(page.getByRole('button', { name: 'New reservation' })).toBeVisible()
    await expect(release).toHaveCount(0)
    const released = (await server(page, '/api/stock/reservations?status=released&limit=200')).reservations as { id: string }[]
    expect(released.some((r) => r.id === id)).toBe(true)
    expect((await holding(page, SKU)).at('IT-MAIN')).toEqual(start)
  })
})
