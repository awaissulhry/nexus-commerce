import { describe, expect, it } from 'vitest'
import { newBadgeCode, printedBadgeCode } from '@nexus/factory-domain/auth/floor/badge'
import { suggestedLabelCode } from '@nexus/factory-domain/inventory/locations-depth/labels'
import { scanCodes, type RefRange } from '@nexus/factory-domain/numbering/blocks'
import { formatNumber } from '@nexus/factory-domain/numbering/format'
import { defaultPattern, isRunningKind, SCAN_ID_KINDS, type DocumentKind, type NumberReset, type ScanIdKind } from '@nexus/factory-domain/numbering/kinds'
import { tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { pageCodesOf } from '@nexus/factory-domain/production/print-start/page-code'
import { cabinetAddress } from '@nexus/factory-domain/safety/chemicals/rules'
import { scanCodeFrom } from '@nexus/factory-domain/sales/returns-depth/rules'
import { boxLink } from '@nexus/factory-domain/shipping/cartons/marks'
import { marksCode } from '@nexus/factory-domain/shipping/reprint/rules'
import type { ApiClient } from '../../lib/api/client'
import { qrTextsOf } from '../../areas/sales/orders/record/print/sheet/model'
import { lookupLocation } from '../api'
import { basketRead } from '../basket/fixtures'
import { cabinetOfScan } from '../tasks/sds/model'
import { basketOpenFor, pageBasketsFor } from './basket-open'
import { planScan, readScan, type ScanRead } from './scan-model'

/**
 * Every code the app prints is read by the floor's scanner: from the function that makes the code to the function that reads it. A code
 * that comes out as "misread" or "another factory's" is a paper nobody can scan. A new printed code gets its line here.
 */

const TENANT = '0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10'
const TAG = tenantTag(TENANT)
const ORIGIN = 'https://factory.example'
/** Every right a lookup asks (what a person may open is not what this test holds). */
const ALL = ['floor.work', 'production.scan', 'production.cut', 'inventory.locations.view', 'plant.report', 'shipping.pack']

const RANGE: RefRange = { fromRef: 1, toRef: 400 }
/** 400 numbers of a document's usual form, each year's and the one that never starts again. */
const numbersOf = (kind: DocumentKind): string[] =>
  (['YEARLY', 'NEVER'] as const).flatMap((reset: NumberReset) =>
    Array.from({ length: 200 }, (_, index) => {
      const digits = String(10_007 + index * 443).slice(-5)
      return formatNumber(defaultPattern(kind, reset), { value: index + 1, year: reset === 'YEARLY' ? 2026 : null, digits: isRunningKind(kind) ? null : reset === 'YEARLY' ? digits : `4${digits}` })
    }),
  )

/** Read by its own rule or looked up as it stands; never refused as misread or as another factory's. */
function readable(code: string): ScanRead {
  const read = readScan(code, TAG)
  expect(['label', 'free', 'badge'], `${code} is read as ${read.kind}`).toContain(read.kind)
  expect(planScan(read, ALL).kind, code).not.toBe('unknown')
  return read
}

/** A server that knows one path; every other is not found. */
const serverWith = (answers: Readonly<Record<string, unknown>>) => {
  const asked: { path: string; query: unknown }[] = []
  const api = {
    get: async (path: string, options?: { query?: unknown }) => {
      asked.push({ path, query: options?.query })
      if (path in answers) return answers[path]
      throw Object.assign(new Error('not found'), { kind: 'not_found', status: 404, issues: [] })
    },
  } as unknown as ApiClient
  return { api, asked }
}

describe('the floor reads every code that the app prints', () => {
  it("a design page, a measurement page and a traveller: their code is the work order's number", () => {
    for (const number of numbersOf('WORK_ORDER')) {
      // What the print sheet draws as the page's code.
      const [printed] = qrTextsOf({ pages: [{ qr: number }], cards: [] } as unknown as Parameters<typeof qrTextsOf>[0])
      expect(readable(printed!), number).toEqual({ kind: 'free', code: number })
      // Typed: small letters, spaces around it, or no hyphens at all.
      expect(readScan(` ${number.toLowerCase()} `, TAG)).toMatchObject({ kind: 'free' })
      expect(readScan(number.replace(/-/g, ''), TAG)).toMatchObject({ kind: 'free' })
    }
    expect(readable('WO-2026-03942')).toEqual({ kind: 'free', code: 'WO-2026-03942' })
    // The batch number of a garment's label, with and without its hyphens.
    for (const code of ['BT-2026-04417', 'BT202604417']) expect(readable(code), code).toEqual({ kind: 'free', code })
  })

  it("two suits of one work order: each page's code opens its own basket; a line with several baskets is read with its number", async () => {
    const [one, two, three] = scanCodes(TENANT, 'BUNDLE', RANGE)
    const number = numbersOf('WORK_ORDER')[3]!
    const workOrders = [{ id: 'wo', number, cells: [{ id: 'c1', salesOrderLineId: 'suit-21' }, { id: 'c2', salesOrderLineId: 'suit-7' }, { id: 'c3', salesOrderLineId: 'jackets' }] }]
    const baskets = [[one!, 'c1'], [two!, 'c2'], [three!, 'c3'], [scanCodes(TENANT, 'BUNDLE', RANGE)[3]!, 'c3']].map(([code, workOrderSizeId]) => ({ code: code!, workOrderSizeId: workOrderSizeId! }))
    const codes = pageCodesOf({ lines: [{ id: 'suit-21', seq: 10 }, { id: 'suit-7', seq: 20 }, { id: 'jackets', seq: 30 }], workOrders, baskets, nameOf: (code) => code })
    for (const [line, basket] of [['suit-21', one!], ['suit-7', two!]] as const) {
      const read = readable(codes.get(line)!.code)
      expect(await basketOpenFor(serverWith({}).api, 'PHONE', read), line).toEqual({ page: `/floor/basket/${basket}`, code: basket })
    }
    expect(readable(codes.get('jackets')!.code)).toEqual({ kind: 'free', code: `${number}-30` })
  })

  it('a design page opens its one basket, or lists its baskets to tap', async () => {
    const number = numbersOf('WORK_ORDER')[7]!
    const row = { bundleId: 'b1', code: scanCodes(TENANT, 'BUNDLE', RANGE)[0]!, picture: null, customerCode: 'SEED-C1', step: { operationId: null, department: null }, state: 'WAITING', flags: { first: false, late: false, problem: null } }
    const { api, asked } = serverWith({ '/production/baskets/of-page': { number, baskets: [row] } })
    const read = readScan(number, TAG)
    // No basket has this code itself; then the page's baskets are asked.
    expect(await basketOpenFor(api, 'PHONE', read)).toBeNull()
    expect(await pageBasketsFor(api, 'PHONE', read)).toMatchObject({ number, baskets: [{ code: row.code }] })
    expect(asked.at(-1)).toEqual({ path: '/production/baskets/of-page', query: { number } })
    // A label, a badge and a device without the basket screens ask nothing.
    expect(await pageBasketsFor(api, 'PHONE', readScan(row.code, TAG))).toBeNull()
    expect(await pageBasketsFor(api, 'STATION', read, 'warehouse')).toBeNull()
    expect(asked).toHaveLength(2)
    // A work order with no basket here: Scan anything goes on.
    expect(await pageBasketsFor(serverWith({ '/production/baskets/of-page': { number, baskets: [] } }).api, 'PHONE', read)).toBeNull()
  })

  it('a basket card, a hide, a roll, a remnant, a coupon and a serial label: label codes of this factory', async () => {
    const TYPE: Readonly<Record<ScanIdKind, string>> = { BUNDLE: 'bundle', HIDE: 'hide', GARMENT_SERIAL: 'serial', COUPON: 'bundle', ROLL: 'roll', REMNANT: 'remnant' }
    for (const kind of SCAN_ID_KINDS) {
      for (const code of scanCodes(TENANT, kind, RANGE)) expect(readable(code), code).toEqual({ kind: 'label', type: TYPE[kind], code })
    }
    const card = scanCodes(TENANT, 'BUNDLE', RANGE)[42]!
    const [printed] = qrTextsOf({ pages: [], cards: [{ code: card }] } as unknown as Parameters<typeof qrTextsOf>[0])
    expect(await basketOpenFor(serverWith({ [`/production/baskets/${card}`]: basketRead() }).api, 'PHONE', readScan(printed!, TAG))).toEqual({ page: `/floor/basket/${card}`, code: card })
  })

  it("a cut ticket, a material lot and a batch: their document's number", () => {
    for (const number of numbersOf('CUT_TICKET')) {
      const read = readable(number)
      // A yearly number is known as a ticket's; the other form is looked up as it stands.
      expect(read, number).toMatchObject({ kind: 'free', code: number })
      if (number.includes('-2026-')) expect(read, number).toMatchObject({ cutTicket: true })
    }
    for (const kind of ['LOT', 'BATCH'] as const) for (const number of numbersOf(kind)) expect(readable(number), number).toEqual({ kind: 'free', code: number })
  })

  it("a box label: the web link of its QR and the bars' bare code name the same box", () => {
    for (const shipment of numbersOf('SHIPMENT').slice(0, 60)) {
      const code = marksCode(shipment, 2)
      const link = boxLink(ORIGIN, code, { tenant: 'seed', company: 'SCA' })
      expect(readable(link), link).toEqual({ kind: 'free', code })
      expect(readable(code), code).toEqual({ kind: 'free', code })
      expect(planScan(readScan(link, TAG), ALL)).toMatchObject({ kind: 'ask', lookups: expect.arrayContaining(['carton']) })
    }
  })

  it('a badge: its bars and the grouped code under them', () => {
    for (let n = 0; n < 200; n++) {
      const code = newBadgeCode()
      expect(readable(code)).toEqual({ kind: 'badge', code })
      expect(readable(printedBadgeCode(code)).kind).toBe('badge')
    }
  })

  it("a place's label, a machine's tag, a cabinet and a return's sheet", async () => {
    const label = suggestedLabelCode('A1', 'STORE-01')
    expect(readable(label)).toEqual({ kind: 'free', code: label })
    // The label's code is not the place's own code: both find it.
    const { api } = serverWith({ '/inventory/locations': { sites: [{ id: 'site', locations: [{ code: 'STORE-01', labelCode: label, name: 'Store', kind: 'STORE', status: 'ACTIVE', path: ['STORE-01'] }] }] } })
    for (const code of [label, label.toLowerCase(), 'STORE-01']) expect(await lookupLocation(api, 'site', code), code).toMatchObject({ kind: 'location', code: 'STORE-01' })
    expect(await lookupLocation(api, 'site', 'STORE-02')).toBeNull()

    for (const asset of ['SEW-21', 'CT-PRESS-0004', 'BT-A1-SEW-021', 'DEMO-SEW-21']) expect(readable(asset), asset).toEqual({ kind: 'free', code: asset })
    expect(cabinetOfScan(cabinetAddress(ORIGIN, 'CAB-01'))).toBe('CAB-01')
    for (let n = 0; n < 50; n++) {
      const code = scanCodeFrom(Uint8Array.from({ length: 10 }, (_, index) => (n * 37 + index * 11) % 256))
      expect(readable(code), code).toEqual({ kind: 'free', code })
    }
  })
})
