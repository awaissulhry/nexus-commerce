import { expect, type Locator } from '@playwright/test'
import { seen, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { byApi, chooseFromMenu, dialog, press } from './_harness/ui'
import { startsWith, words } from './_harness/words'

/**
 * THE SHOP'S PRODUCTS COME IN, GO AGAIN, AND COME IN RIGHT. The production manager brings in a small file of the shop. A barcode with a wrong
 * last digit is refused with its row, and its product stays out. The right rows come in as products, with a list of sizes that nobody had.
 * One of them gets a price; then the import is taken back: what nobody uses goes, with its list of sizes; the product with a price stays, and
 * the page says why before the press. The corrected file with the same codes comes in like new. The first import cannot come back any more,
 * for another product has its code: said by name. The server is asked at each point. At the end the second import is taken back too.
 *
 * TWO IMPORTS ON ONE PRODUCT: the first makes it in one colour, the second adds a colour. The first cannot take the product while the second
 * added to it, and says so. Taken back one after the other and brought back in the other order, the product is there again with every SKU it had.
 */
type Json = Record<string, any>

const IMPORT = words('admin-import')
const PRODUCTS = words('products')
const COMMON = words('admin')
const HEADERS = 'sku,version,parentSku,name,productType,color,size,ean'

/** A barcode of thirteen digits with its right last digit. */
const barcode = (twelve: string): string => `${twelve}${(10 - ([...twelve].reduce((sum, digit, at) => sum + Number(digit) * (at % 2 === 0 ? 1 : 3), 0) % 10)) % 10}`
const GOES = { code: 'TB-ONE', name: 'Calze Uno Demo', size: '27-30', ean: barcode('200900100010') } as const
const STAYS = { code: 'TB-KEEP', name: 'Calze Due Demo', size: '35-38', ean: barcode('200900100011') } as const
const TWICE = { code: 'TB-TWO', name: 'Calze Tre Demo', size: '39-42' } as const
const NERO = barcode('200900100012')
const VERDE = barcode('200900100013')
const twice = (colours: readonly (readonly [string, string, string])[]): string[] => [
  `${TWICE.code},1,,${TWICE.name},socks,,,`,
  ...colours.map(([letter, colour, ean]) => `${TWICE.code}-${letter}-39,1,${TWICE.code},${TWICE.name},,${colour},${TWICE.size},${ean}`),
]
const listOf = (size: string): string => `Socks ${size}`
const wrong = (ean: string): string => `${ean.slice(0, -1)}${(Number(ean.at(-1)) + 1) % 10}`

const rowsOf = (product: { readonly code: string; readonly name: string; readonly size: string; readonly ean: string }): string[] => [
  `${product.code},1,,${product.name},socks,,,`,
  `${product.code}-N-${product.size.slice(0, 2)},1,${product.code},${product.name},,Nero,${product.size},${product.ean}`,
]
const csv = (name: string, rows: readonly string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from([HEADERS, ...rows].join('\n')) })
const sheet = (name: string, products: readonly Parameters<typeof rowsOf>[0][]) => csv(name, products.flatMap(rowsOf))

export default defineStage({
  proves: 'the shop’s products come in, a wrong barcode is refused by name; two imports on one product are taken back and brought back in the right order; the import is taken back: what nobody uses goes with its list of sizes, a product with a price stays with the reason said before the press; the corrected file with the same codes comes in like new, and the first import cannot come back',
  async run(flow: Flow) {
    const manager = await flow.desk('manager')
    const { page } = manager
    const window = (): Locator => dialog(page)
    /** Our own products by their code, as the server lists the open ones. */
    const product = async (code: string): Promise<Json | null> => ((await flow.read(page, `/product/styles?status=OPEN&q=${encodeURIComponent(code)}`)).styles as Json[]).find((style) => style.code === code) ?? null
    const hasList = async (size: string): Promise<boolean> => ((await flow.read(page, '/product/size-scales?status=ACTIVE&limit=200')).scales as Json[]).some((list) => list.name === listOf(size))
    const openWindow = async () => {
      await manager.go('/products/styles')
      const door = page.getByRole('menuitem', { name: PRODUCTS('list.shop.press'), exact: true })
      await chooseFromMenu(page.getByRole('button', { name: PRODUCTS('list.shop.more'), exact: true }).first(), door, window())
    }
    /** The file goes up and is checked by the server's worker; gives the import. */
    const check = async (file: ReturnType<typeof sheet>): Promise<string> => {
      const win = window()
      await win.locator('input[type="file"]').first().setInputFiles(file)
      const [answer] = await Promise.all([page.waitForResponse((entry) => entry.request().method() === 'POST' && /\/api\/imports$/.test(new URL(entry.url()).pathname) && entry.ok(), { timeout: 60_000 }), press(win.getByRole('button', { name: IMPORT('imp.wizard.start'), exact: true }))])
      const id = ((await answer.json()) as { job: { id: string } }).job.id
      await seen(win.getByText(IMPORT('imp.checked.nothingYet')).first(), 90_000)
      return id
    }
    const apply = async (rows: number, products: number) => {
      const win = window()
      await press(win.getByRole('button', { name: IMPORT('imp.wizard.apply', { count: rows }), exact: true }), 30_000)
      await seen(win.getByText(IMPORT('imp.result.products', { count: products }), { exact: true }).first(), 90_000)
    }

    await flow.step('a barcode with a wrong last digit: the row is refused, and its product stays out; nothing was written', async () => {
      await openWindow()
      const id = await check(sheet('made-up-shop-wrong.csv', [{ ...GOES, ean: wrong(GOES.ean) }]))
      const { job } = (await flow.read(page, `/imports/${id}`)) as Json
      expect(job.errorCount, 'the server refuses it').toBeGreaterThan(0)
      const refused = window().getByRole('region', { name: IMPORT('imp.checked.refused'), exact: true })
      await seen(refused)
      await expect(refused, 'the refused row says which').toContainText(GOES.code)
      await flow.shot(page, 'shop-import-refused')
      await press(window().getByRole('button', { name: IMPORT('imp.wizard.cancelImport'), exact: true }))
      await press(dialog(page).getByRole('button', { name: startsWith(IMPORT('imp.wizard.cancelImport')) }).last())
      await expect.poll(async () => ((await flow.read(page, `/imports/${id}`)) as Json).job.status, { timeout: 30_000 }).toBe('CANCELLED')
      expect(await product(GOES.code)).toBeNull()
    })

    const first = await flow.step('the right rows come in: two products, each with a list of sizes nobody had', async () => {
      expect([await hasList(GOES.size), await hasList(STAYS.size)], 'no such list of sizes yet').toEqual([false, false])
      await openWindow()
      const id = await check(sheet('made-up-shop.csv', [GOES, STAYS]))
      const { job } = (await flow.read(page, `/imports/${id}`)) as Json
      expect(job.errorCount, 'nothing is refused').toBe(0)
      await apply(job.createCount as number, 2)
      const goes = await product(GOES.code)
      const stays = await product(STAYS.code)
      expect([goes?.name, stays?.name]).toEqual([GOES.name, STAYS.name])
      expect([await hasList(GOES.size), await hasList(STAYS.size)]).toEqual([true, true])
      await flow.shot(page, 'shop-import-in')
      return { id, goes: goes!.id as string, stays: stays!.id as string }
    })

    await flow.step('one of them gets a price; then the import is taken back: the page says before the press what goes and what stays, and why', async () => {
      byApi('the price of one product (the window "What does it cost?" types it; first-price walks it)')
      const owner = await flow.desk('owner')
      await flow.write(owner.page, 'POST', '/sales/first-price', { companyId: flow.companyId, styleId: first.stays, unitPrice: '9.50', partyId: null, listName: words('first-price')('listName') }, 201)
      await manager.go('/admin/import')
      await press(page.getByRole('row').filter({ hasText: 'made-up-shop.csv' }).getByRole('link', { name: IMPORT('imp.back.row'), exact: true }).first(), 60_000)
      const win = window()
      const take = win.getByRole('button', { name: IMPORT('imp.back.take'), exact: true })
      await seen(take, 60_000)
      await expect(win, 'what goes, before the press').toContainText(IMPORT('imp.back.goes', { what: `${IMPORT('imp.back.products', { count: 1 })}, ${IMPORT('imp.back.lists', { count: 1 })}` }))
      await expect(win, 'what stays, and why').toContainText(`${STAYS.code} · ${STAYS.name}: ${IMPORT('imp.back.why.PRICE')}`)
      await expect(win).toContainText(`${IMPORT('imp.back.list', { name: listOf(STAYS.size) })}: ${IMPORT('imp.back.why.LIST_USED')}`)
      await flow.shot(page, 'shop-import-look')
      await press(take)
      await seen(win.getByText(IMPORT('imp.back.takenTitle'), { exact: true }).first(), 60_000)
      const { job } = (await flow.read(page, `/imports/${first.id}`)) as Json
      expect(job.takenBackAt, 'the server: taken back').toBeTruthy()
      expect(((await flow.read(page, `/imports/${first.id}/take-back`)) as Json).takeBack.state).toBe('TAKEN')
      expect(await product(GOES.code), 'gone from our products').toBeNull()
      expect((await product(STAYS.code))?.id, 'the one with a price stays').toBe(first.stays)
      expect([await hasList(GOES.size), await hasList(STAYS.size)], 'its list of sizes went too, the other stays').toEqual([false, true])
      await flow.shot(page, 'shop-import-taken-back')
    })

    const second = await flow.step('"Bring in the right file": the corrected file with the same codes comes in like new', async () => {
      await press(window().getByRole('button', { name: IMPORT('imp.back.right'), exact: true }))
      const id = await check(sheet('made-up-shop-right.csv', [{ ...GOES, name: `${GOES.name} nuove` }]))
      const { job } = (await flow.read(page, `/imports/${id}`)) as Json
      expect([job.errorCount, job.updateCount ?? 0], 'nothing refused, nothing changed: all of it is new').toEqual([0, 0])
      await apply(job.createCount as number, 1)
      const again = await product(GOES.code)
      expect(again?.name).toBe(`${GOES.name} nuove`)
      expect(again?.id, 'another product, not the old one').not.toBe(first.goes)
      expect(await hasList(GOES.size)).toBe(true)
      return { id }
    })

    await flow.step('the first import cannot come back: another product has its code now, said by name', async () => {
      const look = ((await flow.read(page, `/imports/${first.id}/take-back`)) as Json).takeBack as Json
      expect(look.products, 'nothing of it comes back').toBe(0)
      expect((look.lost as Json[]).map((entry) => entry.id)).toEqual([first.goes])
      await manager.go('/admin/import')
      await press(page.getByRole('row').filter({ hasText: 'made-up-shop.csv' }).getByRole('link').first(), 60_000)
      const win = window()
      await seen(win.getByText(IMPORT('imp.back.lostTitle'), { exact: true }).first(), 60_000)
      await expect(win.getByRole('button', { name: IMPORT('imp.back.bring'), exact: true }), 'no press that cannot do it').toHaveCount(0)
      await flow.shot(page, 'shop-import-cannot-come-back')
      await press(win.getByRole('button', { name: COMMON('common.done'), exact: true }))
    })

    await flow.step('the second import is taken back as well: nothing of the made-up shop is left but the product with a price', async () => {
      await press(page.getByRole('row').filter({ hasText: 'made-up-shop-right.csv' }).getByRole('link', { name: IMPORT('imp.back.row'), exact: true }).first(), 60_000)
      await press(window().getByRole('button', { name: IMPORT('imp.back.take'), exact: true }), 60_000)
      await expect.poll(async () => product(GOES.code), { timeout: 60_000 }).toBeNull()
      expect(((await flow.read(page, `/imports/${second.id}`)) as Json).job.takenBackAt).toBeTruthy()
      expect((await product(STAYS.code))?.id).toBe(first.stays)
      await press(window().getByRole('button', { name: COMMON('common.done'), exact: true }))
    })

    // ---- two imports on one product ----------------------------------------------------------------------------------------------
    /** Every SKU of the product that is in use, as the server has it. */
    const skusOf = async (id: string): Promise<string[]> => (((await flow.read(page, `/product/styles/${id}`)).style.skus as Json[]).filter((sku) => sku.status === 'ACTIVE').map((sku) => `${sku.colourwayCode} ${sku.size} ${sku.sku} ${sku.gtin}`)).sort()
    const lookOf = async (id: string): Promise<Json> => ((await flow.read(page, `/imports/${id}/take-back`)) as Json).takeBack as Json
    /** The window of an import, from the list of the imports. */
    const openImport = async (file: string): Promise<Locator> => {
      await manager.go('/admin/import')
      await press(page.getByRole('row').filter({ hasText: file }).getByRole('link').first(), 60_000)
      return window()
    }
    const takeBack = async (file: string) => {
      const win = await openImport(file)
      await press(win.getByRole('button', { name: IMPORT('imp.back.take'), exact: true }), 60_000)
      await seen(win.getByText(IMPORT('imp.back.takenTitle'), { exact: true }).first(), 60_000)
    }
    const bringBack = async (file: string, id: string) => {
      const win = await openImport(file)
      await press(win.getByRole('button', { name: IMPORT('imp.back.bring'), exact: true }), 60_000)
      await expect.poll(async () => ((await flow.read(page, `/imports/${id}`)) as Json).job.takenBackAt ?? null, { timeout: 60_000 }).toBeNull()
    }

    const two = await flow.step('two imports on one product: the first makes it, the second adds a colour; the first says that it waits for the second', async () => {
      const bringIn = async (file: ReturnType<typeof csv>): Promise<string> => {
        await openWindow()
        const id = await check(file)
        const { job } = (await flow.read(page, `/imports/${id}`)) as Json
        expect(job.errorCount, 'nothing is refused').toBe(0)
        const rows = (job.createCount as number) + (job.updateCount as number)
        await press(window().getByRole('button', { name: IMPORT('imp.wizard.apply', { count: rows }), exact: true }), 30_000)
        await expect.poll(async () => ((await flow.read(page, `/imports/${id}`)) as Json).job.status, { timeout: 90_000 }).toBe('APPLIED')
        return id
      }
      const made = await bringIn(csv('made-up-shop-one-colour.csv', twice([['N', 'Nero', NERO]])))
      const id = (await product(TWICE.code))!.id as string
      const oneColour = await skusOf(id)
      expect(oneColour).toHaveLength(1)
      const added = await bringIn(csv('made-up-shop-two-colours.csv', twice([['N', 'Nero', NERO], ['V', 'Verde', VERDE]])))
      expect((await product(TWICE.code))!.id, 'the same product').toBe(id)
      const twoColours = await skusOf(id)
      expect(twoColours).toHaveLength(2)
      const win = await openImport('made-up-shop-one-colour.csv')
      await seen(win.getByText(`${TWICE.code} · ${TWICE.name}: ${IMPORT('imp.back.why.ADDED')}`, { exact: true }).first(), 60_000)
      await expect(win.getByRole('button', { name: IMPORT('imp.back.take'), exact: true }), 'no press that can take nothing').toHaveCount(0)
      await flow.shot(page, 'shop-import-waits-for-the-other')
      return { made, added, id, oneColour, twoColours }
    })

    await flow.step('the second is taken back: only its colour goes; then the first: the product goes', async () => {
      const win = await openImport('made-up-shop-two-colours.csv')
      await expect(win).toContainText(IMPORT('imp.back.goes', { what: IMPORT('imp.back.skus', { count: 1 }) }), { timeout: 60_000 })
      await takeBack('made-up-shop-two-colours.csv')
      expect(await skusOf(two.id), 'as after the first import').toEqual(two.oneColour)
      await takeBack('made-up-shop-one-colour.csv')
      expect(await product(TWICE.code)).toBeNull()
      expect(await hasList(TWICE.size)).toBe(false)
    })

    await flow.step('brought back: the second waits for the product, and says so; the first brings it back, then the second its colour: all is as it was', async () => {
      const win = await openImport('made-up-shop-two-colours.csv')
      await seen(win.getByText(IMPORT('imp.back.first'), { exact: true }).first(), 60_000)
      await expect(win.getByRole('button', { name: IMPORT('imp.back.bring'), exact: true })).toHaveCount(0)
      expect((await lookOf(two.added)).lost, 'the server says the same').toEqual([expect.objectContaining({ id: two.id, why: 'PRODUCT_AWAY' })])
      await flow.shot(page, 'shop-import-first-the-product')
      await bringBack('made-up-shop-one-colour.csv', two.made)
      expect((await product(TWICE.code))!.id, 'the same product, not a new one').toBe(two.id)
      expect(await skusOf(two.id)).toEqual(two.oneColour)
      expect(await hasList(TWICE.size)).toBe(true)
      await bringBack('made-up-shop-two-colours.csv', two.added)
      expect(await skusOf(two.id), 'every SKU and barcode as before').toEqual(two.twoColours)
    })

    await flow.step('both are taken back at the end: nothing of them is left', async () => {
      await takeBack('made-up-shop-two-colours.csv')
      await takeBack('made-up-shop-one-colour.csv')
      expect(await product(TWICE.code)).toBeNull()
    })
  },
})
