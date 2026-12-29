import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { misfitsOf } from '../testing/answers/misfits'
import { webReads } from '../testing/answers/reads'
import { answeringRoutes, routeOf } from '../testing/answers/routes'

/**
 * WHAT THE API ANSWERS, THE WEB CAN READ. Each side has its own words for an answer: the API's contract and the web's reader. When only one
 * of them changes, every test of either side stays green and the page does not open. Here the two meet: every route's answer (testing/
 * answers/routes.ts), every read of the web (…/reads.ts), and the web's real reader on answers made up from the contract (…/misfits.ts).
 *
 * A red line `GET /a/b · areas/x/api.ts readB · .size is null: wants string` says: the API may send null as `size`, and readB then fails.
 * Change the reader or the contract, whichever is wrong.
 *
 * `answers-known.json` holds the misfits from before this test: a case that never happens, or one nobody met yet. It only gets shorter: a
 * new one is red here, and one that is gone must leave it (`FACTORY_ANSWERS_KNOWN=write` writes the list again without those; it adds none).
 */

const API = fileURLToPath(new URL('..', import.meta.url))
const WEB = fileURLToPath(new URL('../../../factory-web/src', import.meta.url))
const KNOWN = fileURLToPath(new URL('./answers-known.json', import.meta.url))
const MINUTES = 60_000
/**
 * Files that ask the API and need a browser to load (hooks and made-up data beside a drawn part): nothing of them is looked at. A file with the web's
 * calls (`api.ts`) never belongs here: load what needs the browser when it is needed (`await import(…)`), as lib/garment-labels-pdf does.
 */
const NEEDS_A_BROWSER = [
  'areas/_shared/record-frame/fixtures.ts',
  'areas/plant/_shared/hooks.ts',
  'areas/plant/machines/depth/fixtures.ts',
  'areas/sales/customers/record/before-order.ts',
  'areas/sales/customers/record/use-customer-work.ts',
  'areas/sales/orders/draft/fixtures.ts',
  'areas/sales/orders/list/office-sheet/use-office-sheet.ts',
  'areas/sales/orders/record/lines/office-model.ts',
  'areas/sales/orders/record/lines/use-lines-reads.ts',
  'areas/sales/orders/record/page/use-order-page.ts',
  'lib/files-cell/use-cell-files.ts',
  'lib/order-message/use-order-message.ts',
  'lib/pdf/file-picture.ts',
  'portal/customer/orders/lines/design-data.ts',
  'portal/customer/orders/request/fixtures.ts',
  'portal/customer/orders/use-order-page.ts',
]

describe('the reader of the web and the answer of the API', () => {
  const answer = z.object({ size: z.string().nullable(), toMeasure: z.boolean(), state: z.enum(['OPEN', 'DONE']), price: z.string().optional(), rows: z.array(z.object({ id: z.uuid() })) })
  const reader = { size: z.string().nullable(), toMeasure: z.boolean(), state: z.enum(['OPEN', 'DONE']), price: z.string().optional(), rows: z.array(z.object({ id: z.string() })) }

  it('fits when both say the same, and when the reader asks for less', () => {
    expect(misfitsOf(z.object(reader), answer)).toEqual([])
    expect(misfitsOf(z.object({ rows: z.array(z.unknown()) }), answer)).toEqual([])
  })

  it('names what does not fit: another shape, a part nobody sends, a null, a word the reader does not know, a part that may be left out', () => {
    expect(misfitsOf(z.object({ ...reader, toMeasure: z.object({ paper: z.boolean() }) }), answer)).toEqual(['always: .toMeasure wants object'])
    expect(misfitsOf(z.object({ items: z.array(z.unknown()) }), answer)).toEqual(['always: .items wants array'])
    expect(misfitsOf(z.object({ size: z.string() }), answer)).toEqual(['.size is null: wants string'])
    expect(misfitsOf(z.object({ state: z.enum(['OPEN']) }), answer)).toEqual(['.state is DONE: does not know that word'])
    expect(misfitsOf(z.object({ state: z.enum(['DONE']) }), answer)).toEqual(['.state as it usually is: does not know that word'])
    expect(misfitsOf(z.object({ price: z.string() }), answer)).toEqual(['.price is left out: wants string'])
    expect(misfitsOf(z.object({ rows: z.array(z.strictObject({ code: z.string() })) }), answer)).toEqual(['always: .rows[].code wants string', 'always: .rows[] refuses id'])
  })

  it('blames nobody where the contract leaves it open: any value, a record of any keys, free text where the reader knows words', () => {
    const open = z.object({ before: z.record(z.string(), z.unknown()), any: z.unknown(), word: z.string() })
    expect(misfitsOf(z.object({ before: z.object({ lines: z.array(z.string()) }), any: z.number(), word: z.enum(['A', 'B']) }), open)).toEqual([])
  })
})

describe('every read of the web', () => {
  it('can read what its route answers', { timeout: 10 * MINUTES }, async () => {
    const routes = await answeringRoutes(API)
    const { reads, notReached, notLoaded } = await webReads(WEB)
    expect(notLoaded.filter((file) => !NEEDS_A_BROWSER.includes(file)), 'this file does not load without a browser any more, so nothing it asks is looked at').toEqual([])
    expect(NEEDS_A_BROWSER.filter((file) => !notLoaded.includes(file)), 'it loads now: take it off NEEDS_A_BROWSER').toEqual([])
    const found = new Set<string>()
    let met = 0
    for (const read of reads) {
      const route = routeOf(routes, read.method, read.path)
      if (!route) continue
      met += 1
      for (const [status, answer] of route.answers) {
        const which = route.answers.size > 1 ? ` (${status})` : ''
        for (const misfit of misfitsOf(read.reader, answer)) found.add(`${read.method} ${route.url}${which} · ${read.by} · ${misfit}`)
      }
    }
    // It reaches what it should: far fewer routes, reads or meetings would mean that it looks at nothing.
    expect(routes.length, 'routes of the API').toBeGreaterThan(4_000)
    expect(met, `reads that met their route, of ${reads.length}`).toBeGreaterThan(reads.length * 0.95)
    expect(notReached.length, `functions with a reader that asked for nothing:\n  ${notReached.join('\n  ')}`).toBeLessThan(reads.length * 0.05)

    const known = JSON.parse(readFileSync(KNOWN, 'utf8')) as readonly string[]
    if (process.env.FACTORY_ANSWERS_KNOWN === 'write') writeFileSync(KNOWN, `${JSON.stringify(known.filter((line) => found.has(line)), null, 2)}\n`)
    const listed = new Set(known)
    expect([...found].filter((line) => !listed.has(line)).sort(), 'the web can not read this answer').toEqual([])
    expect(known.filter((line) => !found.has(line)), 'it fits now: take it off answers-known.json').toEqual([])
  })
})
