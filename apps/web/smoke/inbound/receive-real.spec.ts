/**
 * Receive, for real: one unit is booked on the local stack and the receive list ("This session") shows it with the
 * product's photo, name and SKU. The server then holds one unit more, also after a reload.
 * It WRITES one receipt. Reseed first, and reseed again after the run:
 *
 *   zsh scripts/isr2/stack.sh reseed inbound
 *   ISR2_BASE_URL=http://localhost:<port> zsh scripts/isr2/stack.sh e2e --tree <worktree> --page inbound \
 *     -c smoke/inbound.config.ts receive-real
 */
import { expect, inbound, test } from '../_area/test'

interface Line { id: string; sku: string; quantityExpected: number; quantityReceived: number; product?: { name?: string | null; thumbnailUrl?: string | null } | null }
interface Shipment { id: string; items?: Line[] }

const SHIPMENT = 'isr2_in_ship_po_2026_0412'

test.describe('@inbound Receive books for real', () => {
  test('@inbound one good unit: booked once, listed with photo, name and SKU, kept after a reload', async ({ page }) => {
    const readShipment = () => page.waitForResponse((r) => r.request().method() === 'GET' && r.ok() && new URL(r.url()).pathname.endsWith(`/fulfillment/inbound/${SHIPMENT}`))
    const posts: string[] = []
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith(`/${SHIPMENT}/receive`)) posts.push(r.url()) })

    const first = readShipment()
    await page.goto(inbound(`/receive?shipment=${SHIPMENT}`))
    const before: Shipment = await (await first).json()
    const line = before.items?.find((l) => l.quantityReceived < l.quantityExpected && l.product?.thumbnailUrl)
    expect(line, 'the seed has a line with units to come and a photo').toBeTruthy()
    const { id, sku, quantityReceived: had, quantityExpected: want } = line!

    await page.goto(inbound(`/receive?shipment=${SHIPMENT}&line=${id}`))
    const main = page.locator('main')
    await expect(main.getByText(`Received ${had} of ${want}`)).toBeVisible()
    await expect(main.getByText('Nothing received yet')).toBeVisible()

    await main.getByRole('button', { name: 'Count plus 1', exact: true }).click()
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(`/${SHIPMENT}/receive`))
    await main.getByRole('button', { name: 'Save · 1 good' }).click()
    expect((await saved).ok()).toBe(true)

    const row = main.getByRole('table', { name: 'This session' }).getByRole('row').filter({ hasText: sku })
    await expect(row).toHaveCount(1)
    await expect(row.getByText('Good', { exact: true })).toBeVisible()
    await expect(row).toContainText('Stock +1')
    await expect(row.getByRole('cell', { name: '+1', exact: true })).toBeVisible()
    if (line!.product?.name) await expect(row).toContainText(line!.product.name)
    const photo = row.locator('img').first()
    await expect(photo).toBeVisible()
    await expect.poll(() => photo.evaluate((e) => (e as HTMLImageElement).naturalWidth), { message: 'the photo really loaded' }).toBeGreaterThan(0)
    expect(posts, 'one press, one booking').toHaveLength(1)

    const again = readShipment()
    await page.goto(inbound(`/receive?shipment=${SHIPMENT}&line=${id}`))
    const after: Shipment = await (await again).json()
    expect(after.items?.find((l) => l.id === id)?.quantityReceived).toBe(had + 1)
    await expect(main.getByText(`Received ${had + 1} of ${want}`)).toBeVisible()
  })
})
