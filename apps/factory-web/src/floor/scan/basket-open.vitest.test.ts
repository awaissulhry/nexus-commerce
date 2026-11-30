import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { basketRead } from '../basket/fixtures'
import { basketPageFor, basketToAsk } from '../tasks/routes'
import { basketOpenFor } from './basket-open'
import { readScan } from './scan-model'

/**
 * owr-s5-12 step 2 (look row W-5; design walk 5, prototype B-0405) — written, run at the end (Owner rule "checks only at the end"). On a
 * PHONE the typed basket number opens the basket, read as the card is (one reader, scan/basket-open.ts): a basket's label at once, a free
 * code asked as a basket first; a code that is no basket still goes on to Scan anything. And Scan anything's words name no tablet.
 */

const TAG = tenantTag('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10')
const BUNDLE = formatScanId({ type: 'BUNDLE', tenantTag: TAG, ref: 431 })
// The seed's basket number (a plain number, no label code): the look copy's SEED-BN-0002, a basket in 5 Quality.
const TYPED = 'SEED-BN-0002'

/** A fake API: the paths it was asked, and its answer (a basket, or a 404 in the server's words). */
function fakeApi(found: boolean) {
  const asked: { path: string; query: unknown }[] = []
  const api = {
    get: async (path: string, options?: { query?: unknown }) => {
      asked.push({ path, query: options?.query })
      if (!found) throw new ApiError('not_found', 404, 'not_found', 'Not a basket of this site.')
      return basketRead()
    },
  } as unknown as ApiClient
  return { api, asked }
}

describe('a typed basket number is read as the card is (W-5)', () => {
  it('a free code on a basket device is asked as a basket; a label, a badge, a cut ticket, a trolley and another device are not', () => {
    expect(basketToAsk('PHONE', readScan(TYPED, TAG))).toBe(TYPED)
    expect(basketToAsk('PHONE', readScan(' seed-bn-0002 ', TAG))).toBe(TYPED)
    for (const mode of ['sewing', 'cutting', 'packing', 'inspection'] as const) expect(basketToAsk('STATION', readScan(TYPED, TAG), mode)).toBe(TYPED)
    // A basket's label opens at once (basketPageFor), never asked first.
    expect(basketToAsk('PHONE', readScan(BUNDLE, TAG))).toBeNull()
    expect(basketPageFor('PHONE', readScan(BUNDLE, TAG))).toBe(`/floor/basket/${encodeURIComponent(BUNDLE)}`)
    // Not a device of the basket screens: today's router.
    expect(basketToAsk('STATION', readScan(TYPED, TAG))).toBeNull()
    expect(basketToAsk('STATION', readScan(TYPED, TAG), 'warehouse')).toBeNull()
    expect(basketToAsk('LINE', readScan(TYPED, TAG), null)).toBeNull()
    // Codes with their own readers.
    expect(basketToAsk('PHONE', readScan('CT-2026-00001', TAG))).toBeNull()
    expect(basketToAsk('PHONE', readScan('T-3', TAG))).toBeNull()
    expect(basketToAsk('PHONE', readScan(formatScanId({ type: 'HIDE', tenantTag: TAG, ref: 42 }), TAG))).toBeNull()
  })

  it('the typed basket number opens the basket page (asked once, as a scan)', async () => {
    const { api, asked } = fakeApi(true)
    const open = await basketOpenFor(api, 'PHONE', readScan(TYPED, TAG))
    expect(open).toEqual({ page: `/floor/basket/${encodeURIComponent(TYPED)}`, code: TYPED })
    expect(asked).toEqual([{ path: `/production/baskets/${encodeURIComponent(TYPED)}`, query: { via: 'scan' } }])
  })

  it('a scanned basket label opens its page with no call', async () => {
    const { api, asked } = fakeApi(true)
    expect(await basketOpenFor(api, 'PHONE', readScan(BUNDLE, TAG))).toEqual({ page: `/floor/basket/${encodeURIComponent(BUNDLE)}`, code: BUNDLE })
    expect(asked).toEqual([])
  })

  it('a code that is no basket goes on to Scan anything (null), as today', async () => {
    const { api, asked } = fakeApi(false)
    expect(await basketOpenFor(api, 'PHONE', readScan('WO-00001', TAG))).toBeNull()
    expect(asked).toHaveLength(1)
    // Not a free code and no basket label: nothing is asked at all.
    const quiet = fakeApi(true)
    expect(await basketOpenFor(quiet.api, 'PHONE', readScan('CT-2026-00001', TAG))).toBeNull()
    expect(await basketOpenFor(quiet.api, 'STATION', readScan(TYPED, TAG), 'warehouse')).toBeNull()
    expect(quiet.asked).toEqual([])
  })

  it('the phone scan and the home scan both use the one reader', () => {
    const here = fileURLToPath(new URL('.', import.meta.url))
    const scan = readFileSync(join(here, 'Scan.tsx'), 'utf8')
    const home = readFileSync(join(here, '..', 'basket', 'home', 'home-kit.ts'), 'utf8')
    for (const source of [scan, home]) {
      expect(source).toContain('basketOpenFor(')
      expect(source).not.toContain('basketPageFor(')
    }
  })
})

describe('Scan anything names no tablet on a phone (W-5 (2))', () => {
  const messages = fileURLToPath(new URL('../../../messages/', import.meta.url))
  const scanOf = (lang: string) => (JSON.parse(readFileSync(join(messages, lang, 'floor.json'), 'utf8')) as { scan: unknown }).scan

  it('en, it and ur: every Scan anything word is device-neutral', () => {
    expect(JSON.stringify(scanOf('en'))).not.toMatch(/tablet/i)
    expect(JSON.stringify(scanOf('it'))).not.toMatch(/tablet/i)
    expect(JSON.stringify(scanOf('ur'))).not.toContain('ٹیبلٹ')
  })

  it('the not-found answer says "this device" in each language', () => {
    const notFound = (lang: string) => (scanOf(lang) as { unknown: { notFound: { body: string } } }).unknown.notFound.body
    expect(notFound('en')).toBe('Nothing you may open on this device has this code.')
    expect(notFound('it')).toBe('Niente di ciò che puoi aprire su questo dispositivo ha questo codice.')
    expect(notFound('ur')).toContain('ڈیوائس')
  })
})
