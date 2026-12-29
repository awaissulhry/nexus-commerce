import { expect, type Locator } from '@playwright/test'
import { BRAND_ALPHA } from '../../src/lib/testing/two-brands'
import { seen, type Desk, type Flow } from './_harness/flow'
import { linesGrid } from './_harness/lines-grid'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal } from './_harness/two-brands'
import { byApi, day, dialog, pdf, press } from './_harness/ui'
import { words } from './_harness/words'

/**
 * A CUSTOMER PUTS A DESIGN ON ONE PRODUCT OF A CONFIRMED ORDER. The brand's buyer opens the order, the menu of a product's row, one file, and
 * the page says it is on that product, with Undo; Undo takes it off again. A file that is no design is refused in words before it is sent.
 * The factory prints the order. Now a new design is news: the order's page in the office says who added which file after the print, "Check the
 * papers.", until somebody presses "Seen"; and the people of the floor read a note on the order's work. Under Files the same with a window: the
 * file and the product are chosen, and it stays a design. The server is asked at each point.
 */
type Json = Record<string, any>

const PAGE = words('portal-order-page')
const LG = words('lines-grid')
const AFTER = words('record-thread-files-view')
const FIRST = pdf('Made-up design of one product L-1')
const UNDER_FILES = pdf('Made-up design of one product L-3')
const LATER = pdf('Made-up design of one product L-2')

/** The office says if the brand's buyer may send files (Access walks it: th7-files). */
async function maySendFiles(flow: Flow, office: Desk, partyId: string, may: boolean): Promise<void> {
  const { people } = (await flow.read(office.page, `/partners/${partyId}`)) as { people: Json[] }
  const person = people.find((entry) => entry.email === BRAND_ALPHA.portalPerson.email)!
  const held = person.capabilities as string[]
  if (held.includes('upload') === may) return
  await flow.write(office.page, 'POST', '/auth/office/step-up', { code: await flow.code(office.person) })
  await flow.write(office.page, 'PATCH', `/partners/${partyId}/people/${person.id}`, { capabilities: may ? [...held, 'upload'] : held.filter((one) => one !== 'upload'), version: person.version })
}

export default defineStage({
  proves: 'a customer puts a design on one product of a confirmed order from the row’s menu, with one file and an Undo; what is no design is refused in words; a new design after the print is said to the office until "Seen", and to the floor on the order’s work',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const manager = await flow.desk('manager')
    const alphaId = await flow.seedId('party:P1')
    const set = await flow.step('set-up: P1 as Brand Alpha; a confirmed order of a black jacket in two sizes and a red one', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      byApi('the order (07-order walks the order’s way)')
      const { order } = (await flow.write(
        sales.page,
        'POST',
        '/sales/orders/manual',
        { companyId: flow.companyId, partyId: alphaId, customerRef: 'PO-DESIGN-1', promiseDate: day(40), depositPct: null, lines: [{ styleId: await flow.seedId('product:style:JKT-01'), colourwayId: await flow.seedId('product:colourway:JKT-01:BLK'), sizes: [{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }] }, { styleId: await flow.seedId('product:style:JKT-01'), colourwayId: await flow.seedId('product:colourway:JKT-01:RED'), sizes: [{ size: '50', quantity: 1 }] }] },
        201,
      )) as Json
      await flow.settle()
      return { id: order.id as string, number: order.number as string }
    })
    const buyer = await signInToPortal(flow, BRAND_ALPHA, alphaId)
    const { page } = buyer
    /** A line of the order with its design, as the customer's own read has it. */
    const line = async (at = 0): Promise<Json> => ((await flow.read(page, `/portal/sales-orders/${set.id}`)).lines as Json[])[at]!
    const nameOf = ({ style, colourway }: Json): string => [style.name, colourway?.name].filter(Boolean).join(' · ')
    const said = (key: 'on' | 'off', name: string): Locator => page.getByText(PAGE(`filesTab.design.${key}`, { name }), { exact: true }).first()
    const door = page.getByRole('menuitem', { name: PAGE('filesTab.design.row'), exact: true })
    const rowMenu = async () => {
      const grid = linesGrid(page)
      await seen(grid, 60_000)
      await press(grid.getByRole('button', { name: LG('row.more'), exact: true }).first())
      await seen(page.getByRole('menuitem').first())
    }
    /** One press in the row's menu, one file of the device. */
    const put = async (file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }) => {
      await rowMenu()
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 30_000 }), door.click()])
      await chooser.setFiles(file)
    }

    await flow.step('a person who may not send files has no such press; the office gives it', async () => {
      await maySendFiles(flow, sales, alphaId, false)
      await buyer.go(`/orders/${set.id}?tab=lines`)
      await rowMenu()
      await expect(door).toHaveCount(0)
      await page.keyboard.press('Escape')
      await maySendFiles(flow, sales, alphaId, true)
    })

    const name = await flow.step('the row’s menu, one file: the page says that the design is on this product, and Undo takes it off again', async () => {
      await buyer.go(`/orders/${set.id}?tab=lines`)
      const product = nameOf(await line())
      await put(FIRST)
      await seen(said('on', product), 60_000)
      await flow.shot(page, 'line-design-on')
      expect((await line()).mockup?.name ?? null, 'the server: it is on the line').toBe(FIRST.name)
      await press(page.getByRole('button', { name: words('undo')('undo'), exact: true }).last())
      await seen(said('off', product), 30_000)
      await expect.poll(async () => (await line()).mockup?.name ?? null, { timeout: 30_000 }).toBeNull()
      return product
    })

    await flow.step('a file that is no design is refused in words, and nothing is sent', async () => {
      const sent: string[] = []
      const watch = (request: import('@playwright/test').Request) => request.method() !== 'GET' && /\/files/.test(request.url()) && sent.push(request.url())
      page.on('request', watch)
      await put({ name: 'made-up-words.txt', mimeType: 'text/plain', buffer: Buffer.from('Made-up: no design') })
      await seen(page.getByText(PAGE('filesTab.design.type'), { exact: true }).first(), 30_000)
      page.off('request', watch)
      expect(sent).toEqual([])
    })

    await flow.step('under Files: "A design for one product…", the file, the product: it is a design of that product, no plain file', async () => {
      await buyer.go(`/orders/${set.id}?tab=files`)
      await press(page.getByRole('button', { name: PAGE('filesTab.design.one'), exact: true }).first(), 60_000)
      const win = dialog(page)
      await seen(win.getByText(PAGE('filesTab.design.title'), { exact: true }).first(), 30_000)
      const red = nameOf(await line(1))
      await win.locator('input[type="file"]').setInputFiles(UNDER_FILES)
      await win.getByRole('combobox').selectOption({ label: red })
      await seen(win.getByText(PAGE('filesTab.design.noteFor', { name: red }), { exact: true }), 30_000)
      await seen(win.getByText(PAGE('filesTab.design.title'), { exact: true }).first())
      await flow.shot(page, 'line-design-window')
      await press(win.getByRole('button', { name: PAGE('filesTab.design.act'), exact: true }))
      await seen(said('on', red), 60_000)
      expect((await line(1)).mockup?.name ?? null, 'the server: the design of the red one').toBe(UNDER_FILES.name)
      expect((await line()).mockup?.name ?? null, 'and of no other').toBeNull()
      await buyer.go(`/orders/${set.id}?tab=lines`)
    })

    await flow.step('the factory prints the order; now a new design is news to the office until "Seen"', async () => {
      byApi('the print (the print window walks it: 10-work-order)')
      const url = `/api/production/orders/${set.id}/print-and-start`
      const csrf = (await manager.page.context().cookies(flow.web)).find((cookie) => cookie.name === '__Host-factory_csrf')?.value ?? ''
      let body: Json = {}
      let answer = await manager.page.request.post(url, { data: body, headers: { 'x-factory-company': 'SCA', 'x-csrf-token': csrf, 'idempotency-key': 'bgf-line-design-0' } })
      for (let turn = 1; answer.status() === 409 && turn < 5; turn++) {
        // What the seed's order still lacks is passed with a reason, as a person does in the print window.
        const codes = [...new Set((((await answer.json()) as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!))]
        body = { materialReason: 'Made-up: it comes tomorrow', override: { reason: 'Made-up: go on', codes } }
        answer = await manager.page.request.post(url, { data: body, headers: { 'x-factory-company': 'SCA', 'x-csrf-token': csrf, 'idempotency-key': `bgf-line-design-${turn}` } })
      }
      expect(answer.status(), await answer.text()).toBeLessThan(300)
      const change = async (): Promise<Json | null> => ((await flow.read(sales.page, `/sales/orders/${set.id}`)).order as Json).customerFileChangedAfterPrint ?? null
      expect(await change(), 'nothing changed after the print yet').toBeNull()
      await put(LATER)
      await seen(said('on', name), 60_000)
      await expect.poll(change, { timeout: 60_000 }).toMatchObject({ act: 'ADDED', fileName: LATER.name })
      await sales.go(`/sales/orders/${set.id}`)
      const notice = sales.page.getByRole('region', { name: AFTER('tiles.after.label'), exact: true }).first()
      await seen(notice, 60_000)
      await expect(notice).toContainText(AFTER('tiles.after.added', { who: BRAND_ALPHA.portalPerson.name, file: LATER.name }))
      await expect(notice).toContainText(AFTER('tiles.after.check'))
      await flow.shot(sales.page, 'line-design-after-print')
      // The floor: a note for its people on the order's own work, without the file's name.
      await flow.settle()
      const office = ((await flow.read(sales.page, `/threads/SalesOrder/${set.id}`)) as Json).messages as Json[]
      const told = office.map((message) => String(message.body)).filter((text) => /controlla le carte|check the papers/.test(text))
      expect(told, 'one note for the office').toHaveLength(1)
      expect(told[0], 'nobody is on this order: it is told to somebody all the same').not.toMatch(/(^|\D)0 (persone|people)/)
      const { workOrders } = (await flow.read(manager.page, `/production/work-orders?q=${encodeURIComponent(set.number)}`)) as { workOrders: Json[] }
      expect(workOrders.length, 'the print made the work').toBeGreaterThan(0)
      const thread = (await flow.read(manager.page, `/threads/WorkOrder/${workOrders[0]!.id}`)) as Json
      const notes = (thread.messages as Json[]).filter((message) => message.forFloor === true)
      expect(notes.length, JSON.stringify(thread.messages).slice(0, 600)).toBe(1)
      expect(JSON.stringify(notes[0])).not.toContain(LATER.name)
      await press(notice.getByRole('button', { name: AFTER('tiles.after.seen'), exact: true }))
      await expect(notice).toHaveCount(0, { timeout: 30_000 })
      expect(await change(), 'the server: seen').toBeNull()
    })
  },
})
