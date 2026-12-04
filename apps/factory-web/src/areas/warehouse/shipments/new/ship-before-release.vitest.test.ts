import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { overrideWarningsOf } from '../../../../lib/window-shell/override'
import { canOf, order } from '../../../sales/orders/_demo/fixtures'
import { abilitiesOf as orderAbilitiesOf } from '../../../sales/orders/model'
import { beforeReleaseOpens, createDoorOf } from '../../../sales/orders/record/shipments/doors'
import { whereOf, type WhereModel } from '../../../sales/orders/record/shipments/where'
import { addLines, createShipment, readyCellSchema, readyToShip, type ReadyCell } from '../api'
import { newShipmentCap, newShipmentProblems } from '../model'
import { mayShipUnreleasedOf, newShipmentBodyOf, notReleasedYet, SHIP_UNRELEASED_RIGHT } from './before-release'

/**
 * owr-b-68 (BLOCKS D22; the override kit) — "Ship before the release": a person with shipping.unreleased.override may put a BATCH
 * style's garments that quality has not released yet on a new shipment, with a reason. The ready read lists them only when asked
 * by a holder of the right; step 2 takes each size up to `shippable + beforeRelease` and marks it; a Create the API refuses with
 * warnings that may be passed opens "Do it anyway…" and is sent again with the override; the order page's Create shipment… opens
 * while garments are still being made, for that person only. Made-up data only.
 */

const read = (calls: Array<Record<string, unknown>>) =>
  ({ get: async (_path: string, options: { query: Record<string, unknown> }) => (calls.push(options.query), { orders: [] }) }) as unknown as ApiClient
const cell = (over: Partial<ReadyCell> = {}): ReadyCell => ({ workOrderSizeId: 'c1', shippable: 3, ...over }) as ReadyCell
const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)
const hook = () => readFileSync(new URL('./use-new-shipment.ts', import.meta.url), 'utf8')

describe('owr-b-68 (D22): the ready read asks for garments before their release only for the right', () => {
  it('the right is shipping.unreleased.override; without it nothing is asked', () => {
    expect(SHIP_UNRELEASED_RIGHT).toBe('shipping.unreleased.override')
    expect(mayShipUnreleasedOf(['shipping.view', 'shipping.manage'])).toBe(false)
    expect(mayShipUnreleasedOf(['shipping.manage', 'shipping.unreleased.override'])).toBe(true)
  })

  it('the read sends unreleased=1 only when asked (and the hook asks only when its host says the person may)', async () => {
    const calls: Array<Record<string, unknown>> = []
    await readyToShip(read(calls), { salesOrderId: 'o1', together: true, unreleased: true })
    await readyToShip(read(calls), { salesOrderId: 'o1', unreleased: false })
    await readyToShip(read(calls), {})
    expect(calls[0]).toEqual({ salesOrderId: 'o1', together: '1', unreleased: '1' })
    expect(calls[1]!.unreleased).toBeUndefined()
    expect(calls[2]!.unreleased).toBeUndefined()
    const source = hook()
    expect(source).toContain('const unreleased = input.unreleased === true')
    expect(source).toContain('readyToShip(api, together ? { salesOrderId, together: true, unreleased } : { unreleased })')
    expect(source).toContain('readyToShip(api, { salesOrderId, unreleased })') // Add to a DRAFT already there
    // The three hosts pass the person's right, never `true` by themselves.
    for (const [file, line] of [
      ['../list/ShipmentsPage.tsx', 'unreleased: mayShipUnreleasedOf(session.permissions)'],
      ['../../../sales/orders/record/use-shipments-acts.ts', 'const unreleased = mayShipUnreleasedOf(permissions)'],
      ['../../../sales/orders/list/use-ship-together.ts', 'unreleased: mayShipUnreleasedOf(permissions)'],
    ] as const) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8')
      expect(source, file).toContain(line)
      expect(source, file).not.toMatch(/unreleased: true/)
    }
  })

  it('a cell keeps its beforeRelease (absent in an older answer)', () => {
    const base = { workOrderSizeId: 'c1', workOrderId: 'w1', workOrderNumber: 'WO-DEMO-1', batchNumber: null, siteId: 's1', salesOrderLineId: 'l1', lineSeq: 1, styleCode: 'DEMO-JKT', styleName: 'Demo jacket', colourwayCode: 'BLK', colourwayName: 'Black', size: '52', pieces: 10, released: 3, reversed: 0, onShipments: 0, shippable: 3, serialTracked: false }
    expect(readyCellSchema.parse({ ...base, beforeRelease: 7 }).beforeRelease).toBe(7)
    expect(readyCellSchema.parse(base).beforeRelease).toBeUndefined()
  })
})

describe('owr-b-68 (D22): step 2 takes each size up to shippable + beforeRelease, and marks it', () => {
  it('the cap is both; a size asking more is a problem with the cap in its words', () => {
    expect(newShipmentCap(cell({ shippable: 3, beforeRelease: 4 }))).toBe(7)
    expect(newShipmentCap(cell({ shippable: 3 }))).toBe(3)
    expect(newShipmentCap(cell({ shippable: 0, beforeRelease: 5 }))).toBe(5)
    expect(newShipmentCap(cell({ shippable: 2, beforeRelease: -1 }))).toBe(2)
    expect(newShipmentProblems([cell({ shippable: 3, beforeRelease: 4 })], { c1: 7 })).toEqual([])
    expect(newShipmentProblems([cell({ shippable: 3, beforeRelease: 4 })], { c1: 8 })).toEqual([{ cellId: 'c1', key: 'new.problem.range', params: { max: 7 } }])
    // Without the right the read sends none: today's cap.
    expect(newShipmentProblems([cell({ shippable: 3 })], { c1: 4 })).toEqual([{ cellId: 'c1', key: 'new.problem.range', params: { max: 3 } }])
  })

  it('a size with garments not released yet says so ("4 not released yet"), in both languages; the stepper reaches the cap', () => {
    expect(notReleasedYet(cell({ beforeRelease: 4 }))).toBe(4)
    expect(notReleasedYet(cell())).toBe(0)
    const words = Object.fromEntries(LOCALES.map((locale) => [locale, createTranslator(locale, messagesFor(locale, ['shipments']).shipments!)]))
    expect(words.en!('new.beforeRelease', { count: 4 })).toBe('4 not released yet')
    expect(words.it!('new.beforeRelease', { count: 1 })).toBe('1 non ancora rilasciato')
    expect(words.it!('new.beforeRelease', { count: 4 })).toBe('4 non ancora rilasciati')
    for (const locale of LOCALES) expect(words[locale]!('new.capNoteBefore'), locale).not.toBe('new.capNoteBefore')
    const dialog = readFileSync(new URL('../list/view/NewShipmentDialog.tsx', import.meta.url), 'utf8')
    expect(dialog).toContain('const cap = newShipmentCap(cell)')
    expect(dialog).toContain("unreleased > 0 ? t('new.beforeRelease', { count: unreleased }) : null")
    expect(dialog).toContain('max={cap}')
    expect(dialog).toContain('disabled={cap === 0}')
    expect(dialog).toContain("{before ? t('new.capNoteBefore') : t('new.capNote')}")
  })
})

describe('owr-b-68 (D22): Create refused with warnings that may be passed → "Do it anyway…" → sent again with the override', () => {
  it('a 409 of override/SHIP_UNRELEASED (and overs) gives the warnings; a hard check/… in it gives none (the refusal as today)', () => {
    expect(overrideWarningsOf(refusal([{ path: 'override/SHIP_UNRELEASED', message: 'DEMO-JKT BLK 52: 4 not released (made-up).' }]))).toEqual([{ code: 'SHIP_UNRELEASED', words: 'DEMO-JKT BLK 52: 4 not released (made-up).' }])
    expect(overrideWarningsOf(refusal([{ path: 'override/SHIP_UNRELEASED', message: 'x' }, { path: 'override/SHIP_OVER_ORDERED', message: 'y' }]))?.map((warning) => warning.code)).toEqual(['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'])
    expect(overrideWarningsOf(refusal([{ path: 'override/SHIP_UNRELEASED', message: 'x' }, { path: 'check/ORDER_LINE_CLOSED_SHORT', message: 'y' }]))).toBeNull()
    expect(overrideWarningsOf(refusal([{ path: 'check/SHIP_UNRELEASED', message: 'serial-tracked' }]))).toBeNull()
  })

  it('the body: as before without an override; the resend carries it (the reason and the codes)', async () => {
    const model = { salesOrderId: 'o1', others: ['o2'], transportBy: 'CARRIER' as const, carrierCode: ' brt ', serviceCode: '' }
    const lines = [{ workOrderSizeId: 'c1', quantity: 5 }]
    const first = newShipmentBodyOf(model, lines)
    expect(first).toEqual({ salesOrderId: 'o1', salesOrderIds: ['o1', 'o2'], transportBy: 'CARRIER', carrierCode: 'brt', lines })
    expect(first).not.toHaveProperty('override')
    const override = { reason: 'The customer collects today', codes: ['SHIP_UNRELEASED'] }
    const again = newShipmentBodyOf(model, lines, override)
    expect(again).toEqual({ ...first, override })
    // What reaches the API: the create's body and its key; Add to a DRAFT (the lines route) carries it too.
    const posts: Array<{ path: string; body: unknown; key?: string }> = []
    const api = { post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => (posts.push({ path, body: options.body, key: options.idempotencyKey }), { shipment: { id: 'sh1' } }) } as unknown as ApiClient
    await createShipment(api, again, 'key-2')
    await addLines(api, 'sh9', 4, lines, override)
    expect(posts[0]).toEqual({ path: '/shipping/shipments', body: again, key: 'key-2' })
    expect(posts[1]).toEqual({ path: '/shipping/shipments/sh9/lines', body: { version: 4, lines, override }, key: undefined })
    // The hook: the window's press sends the act again, under a new Idempotency-Key; a refusal that may be passed keeps the dialog.
    const source = hook()
    expect(source).toContain('if (override) key.current = newIdempotencyKey()')
    expect(source).toContain('newShipmentBodyOf({ ...model, salesOrderId: model.salesOrderId }, lines, override)')
    expect(source).toContain('addLines(api, model.join.shipmentId, current.version, lines, override)')
    expect(source).toContain('const anyway = overrideWarningsOf(error)')
    expect(source).toContain('onNewAnyway: (override) => void submit(override),')
    // The view draws the kit's ONE window over the dialog, with the dialog's own Create words.
    const dialog = readFileSync(new URL('../list/view/NewShipmentDialog.tsx', import.meta.url), 'utf8')
    expect(dialog).toContain("const createWords = model.join ? t('addLines.go', { count: garments }) /* F-OP-122 */ : t('new.create', { count: garments })")
    expect(dialog).toContain('<DoItAnywayWindow open={Boolean(model.anyway)} onClose={() => actions?.onNewAnywayClose?.()} warnings={model.anyway ?? []} act={{ words: createWords, run: (override) => actions?.onNewAnyway?.(override), busy: model.busy }} />')
    expect(dialog).not.toMatch(/useOfficeApi|createShipment\(|readyToShip\(/) // the view fetches nothing
  })
})

describe('owr-b-68 (D22): the order page\'s Create shipment… opens while garments are made — only for the right', () => {
  const ready = order('READY', { progress: { ...order('READY').progress, released: 6, shipped: 6, planned: 0, readyNow: 0 } })
  const where = (over: Partial<WhereModel['totals']> = {}, more: Partial<WhereModel> = {}): WhereModel => ({ ...whereOf(ready, null), mode: 'counted', totals: { shipped: 0, atWarehouse: 0, packed: 0, draft: 0, planned: 0, back: 0, ready: 0, making: 0, closed: 0, ...over }, ...more })
  const owner = canOf('owner')
  const may = { ...owner, shipUnreleased: true }

  it('the ability reads the right', () => {
    expect(orderAbilitiesOf(['shipping.manage', 'shipping.unreleased.override']).shipUnreleased).toBe(true)
    expect(orderAbilitiesOf(['shipping.manage']).shipUnreleased).toBe(false)
    expect(owner.shipUnreleased).toBe(false) // the demo owner holds no such right
  })

  it('nothing released ready, garments still being made: open (same door) for the right; held with today\'s words for others', () => {
    const href = `/f/warehouse/shipments?new=1&order=${encodeURIComponent(ready.id)}`
    expect(createDoorOf(ready, may, where({ making: 28 }), '/f', true)).toEqual({ kind: 'open', inPlace: true, href })
    expect(createDoorOf(ready, owner, where({ making: 28 }), '/f', true)).toEqual({ kind: 'held', words: { key: 'ships.create.held.making', params: { count: 28 } } })
    // Without shipping.manage (or the plan right) the door stays hidden, whatever the right.
    expect(createDoorOf(ready, { createShipment: false, shipUnreleased: true }, where({ making: 28 }), '/f', true)).toEqual({ kind: 'hidden' })
  })

  it('only when it waits for the making: a final order, one waiting for its yes, everything out, nothing being made — held as today', () => {
    expect(beforeReleaseOpens(ready, may, where({ making: 28 }))).toBe(true)
    expect(beforeReleaseOpens({ status: 'CLOSED' }, may, where({ making: 28 }))).toBe(false)
    expect(beforeReleaseOpens({ status: 'CANCELLED' }, may, where({ making: 28 }))).toBe(false)
    expect(beforeReleaseOpens({ status: 'PENDING_APPROVAL' }, may, where({ making: 28 }))).toBe(false)
    expect(beforeReleaseOpens(ready, may, where({ making: 28 }, { allOut: true }))).toBe(false)
    expect(beforeReleaseOpens(ready, may, where({ draft: 12 }))).toBe(false)
    expect(createDoorOf(ready, may, where({ draft: 12 }), '/f', true)).toEqual({ kind: 'held', words: { key: 'ships.create.held.planned' } })
    expect(createDoorOf({ ...ready, status: 'CLOSED' }, may, where({ making: 28 }), '/f', true)).toEqual({ kind: 'held', words: { ns: 'orders', key: 'held.final' } })
    // Today's figures only (the server counts nothing planned nor ready now): no garment is counted as being made, so nothing opens.
    const today = { ...ready, progress: { ...ready.progress, planned: undefined, readyNow: undefined } }
    expect(whereOf(today, null).mode).toBe('today')
    expect(beforeReleaseOpens(today, may, whereOf(today, null))).toBe(false)
  })

  it('the Shipments head passes the right to the door', () => {
    const head = readFileSync(new URL('../../../sales/orders/record/shipments/view/ShipmentsHead.tsx', import.meta.url), 'utf8')
    expect(head).toContain('createDoorOf(order, { createShipment: planOf(model.can, legs?.rights ?? null), shipUnreleased: model.can.shipUnreleased }, where, model.prefix, !!actions?.onCreateShipment)')
  })
})
