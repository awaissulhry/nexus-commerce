import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { MEASUREMENT_SHEET_CATEGORY } from '@nexus/factory-domain/files/measurements'
import { command } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { writeQuietLine } from '../quiet-lines'
import { readThread } from '../threads'
import { readTimeline } from '../timeline'
import { officeConversations } from './conversations'
import { everywhere, fileOf, idOf, officeAs, OWNER, planted, portalAs, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * Session 6 (Owner round 2026-12-17, N22): a quiet line about a file ("added a file: …") is read only by whoever may open that file
 * (../file-sight): the office thread, its timeline, the portal's thread and both chat lists. One order's conversation holds an
 * ordinary message before each line about: a plain file, a file that shows prices (its line with a name, and a line that keeps only the
 * file's id), a measurement sheet, and a file that is not there any more.
 *
 *   the Owner            prices and measurement sheets: every line
 *   Sales                neither: the plain file's line only
 *   the portal's Buyer   prices: every line
 *   the portal's Designer no prices: the plain file's line and its own party's measurement sheet
 *
 * Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/quiet-file-lines`. Written, not run (the Owner's rule).
 */

let h: Harness
let world: S3World
let buyer: Browser
let designer: Browser
let order = ''

type Json = Record<string, any>
const NAMES = { plain: 'Made-up logo.pdf', priced: 'Made-up price list.pdf', sheet: 'Made-up rider sizes.pdf', gone: 'Made-up old paper.pdf' } as const
const lines: Record<'plain' | 'priced' | 'pricedOld' | 'sheet' | 'gone', string> = { plain: '', priced: '', pricedOld: '', sheet: '', gone: '' }
const said: string[] = []

const asOwner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const asSales = () => officeAs(h, world, world.office.sales, everywhere(SALES))

async function says(bodyText: string): Promise<string> {
  const { messageId } = await written(h, world, { type: 'SalesOrder', id: order }, { bodyText, direction: 'OUTBOUND', channel: 'PORTAL' })
  said.push(messageId)
  return messageId
}
async function fileLine(eventArgs: Record<string, string>): Promise<string> {
  const { result } = await command(asOwner(), { name: 'threads.quietLine', input: { test: newId() } }, async (tools) =>
    writeQuietLine(tools, { record: { type: 'SalesOrder', id: order }, eventKey: 'quiet.fileShared', eventArgs, actorId: world.office.owner }),
  )
  expect(result).not.toBeNull()
  return result!
}

const lineIds = (ids: readonly string[]): string[] => ids.filter((id) => Object.values(lines).includes(id)).sort()
const only = (...keys: (keyof typeof lines)[]): string[] => keys.map((key) => lines[key]).sort()
const portalThread = async (browser: Browser, query = '?limit=200'): Promise<Json> => {
  const answer = await browser.get(`/portal/threads/SalesOrder/${order}${query}`)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body
}
const idsOf = (messages: readonly { readonly id: string }[]): string[] => messages.map((message) => message.id)

beforeAll(async () => {
  h = await startHarness('quiet_file_lines')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 'quietfiles')
  buyer = await portalAs(h, world, world.people.buyer)
  designer = await portalAs(h, world, world.p1Designer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  const record = { type: 'SalesOrder', id: order }
  const plain = await fileOf(h, world, record, { partyId: world.p1, name: NAMES.plain })
  const priced = await fileOf(h, world, record, { partyId: world.p1, name: NAMES.priced, priced: true })
  const sheet = await fileOf(h, world, record, { partyId: world.p1, name: NAMES.sheet })
  await planted(h, [{ sql: `UPDATE "StoredFile" SET category = $2 WHERE id = $1`, values: [sheet, MEASUREMENT_SHEET_CATEGORY] }])
  await says('Made-up: before the logo.')
  lines.plain = await fileLine({ fileId: plain, fileName: NAMES.plain })
  await says('Made-up: before the price list.')
  lines.priced = await fileLine({ fileId: priced, fileName: NAMES.priced })
  await says('Made-up: before the line with an id only.')
  lines.pricedOld = await fileLine({ fileId: priced })
  await says('Made-up: before the sizes.')
  lines.sheet = await fileLine({ fileId: sheet, fileName: NAMES.sheet })
  await says('Made-up: before the old paper.')
  lines.gone = await fileLine({ fileId: newId(), fileName: NAMES.gone })
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('session 6 (N22): a quiet line about a file is read by whoever may open the file', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the office: the Owner reads every line; a person without the price right and the measurement right reads the plain file’s only', async () => {
    const all = await readThread(asOwner(), { type: 'SalesOrder', id: order }, { limit: 200 })
    expect(lineIds(idsOf(all.messages))).toEqual(only('plain', 'priced', 'pricedOld', 'sheet', 'gone'))
    const sales = await readThread(asSales(), { type: 'SalesOrder', id: order }, { limit: 200 })
    expect(lineIds(idsOf(sales.messages))).toEqual(only('plain'))
    expect(JSON.stringify(sales)).toContain(NAMES.plain)
    for (const name of [NAMES.priced, NAMES.sheet, NAMES.gone]) expect(JSON.stringify(sales), name).not.toContain(name)
    // Each right brings its own line back; a file that is not there any more asks both.
    const withPrices = officeAs(h, world, world.office.sales, everywhere([...SALES, 'money.price'] as Permission[]))
    expect(lineIds(idsOf((await readThread(withPrices, { type: 'SalesOrder', id: order }, { limit: 200 })).messages))).toEqual(only('plain', 'priced', 'pricedOld'))
    const withSheets = officeAs(h, world, world.office.sales, everywhere([...SALES, 'sales.measurements.view'] as Permission[]))
    expect(lineIds(idsOf((await readThread(withSheets, { type: 'SalesOrder', id: order }, { limit: 200 })).messages))).toEqual(only('plain', 'sheet'))
  })

  it('the office timeline: the same lines, and no entry of a file the reader may not open', async () => {
    const sales = await readTimeline(asSales(), { type: 'SalesOrder', id: order }, { kinds: ['message', 'file'], limit: 100 })
    const text = JSON.stringify(sales)
    expect(text).toContain(NAMES.plain)
    for (const name of [NAMES.priced, NAMES.sheet, NAMES.gone]) expect(text, name).not.toContain(name)
    for (const key of ['priced', 'pricedOld', 'sheet', 'gone'] as const) expect(text, key).not.toContain(lines[key])
    const owner = JSON.stringify(await readTimeline(asOwner(), { type: 'SalesOrder', id: order }, { kinds: ['message', 'file'], limit: 100 }))
    for (const name of [NAMES.plain, NAMES.priced, NAMES.sheet]) expect(owner, name).toContain(name)
  })

  it('the portal: the Buyer reads every line; the Designer reads the plain file’s and its own party’s measurement sheet’s', async () => {
    expect(lineIds(idsOf((await portalThread(buyer)).messages))).toEqual(only('plain', 'priced', 'pricedOld', 'sheet', 'gone'))
    const seen = await portalThread(designer)
    expect(lineIds(idsOf(seen.messages))).toEqual(only('plain', 'sheet'))
    for (const name of [NAMES.priced, NAMES.gone]) expect(JSON.stringify(seen), name).not.toContain(name)
  })

  it('the lines are left out before a page is cut: every page but the last is full, and the pages together are the whole conversation', async () => {
    const whole = { sales: idsOf((await readThread(asSales(), { type: 'SalesOrder', id: order }, { limit: 200 })).messages), designer: idsOf((await portalThread(designer)).messages) }
    const pagesOf = async (read: (cursor: string | null) => Promise<{ messages: readonly { readonly id: string }[]; nextCursor: string | null }>): Promise<string[][]> => {
      const pages: string[][] = []
      let cursor: string | null = null
      for (let page = 0; page < 200; page += 1) {
        const answer = await read(cursor)
        pages.push(idsOf(answer.messages))
        cursor = answer.nextCursor
        if (!cursor) break
      }
      return pages
    }
    const sales = await pagesOf((cursor) => readThread(asSales(), { type: 'SalesOrder', id: order }, { limit: 2, ...(cursor ? { cursor } : {}) }))
    const portal = await pagesOf(async (cursor) => (await portalThread(designer, `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)) as { messages: { id: string }[]; nextCursor: string | null })
    for (const [name, pages] of [['sales', sales], ['designer', portal]] as const) {
      for (const page of pages.slice(0, -1)) expect(page.length, name).toBe(2)
      expect(pages.flat(), name).toEqual(whole[name])
    }
  })

  it('the chat lists: a line the reader does not read is not the chat’s last line; the newest message they read is', async () => {
    const last = said.at(-1)!
    const officeRow = async (caller: ReturnType<typeof asOwner>) => (await officeConversations(caller, { tab: 'ALL', limit: 50 })).rows.find((row) => row.key.recordId === order)!
    const portalRow = async (browser: Browser): Promise<Json> => {
      const answer = await browser.get('/portal/chat/conversations?tab=ALL&limit=50')
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      return (answer.body.rows as Json[]).find((row) => row.key.recordId === order)!
    }
    expect((await officeRow(asOwner())).last?.messageId).toBe(lines.gone)
    expect((await portalRow(buyer)).last.messageId).toBe(lines.gone)
    const sales = await officeRow(asSales())
    expect(sales.last).toMatchObject({ messageId: last, excerpt: 'Made-up: before the old paper.' })
    const seen = await portalRow(designer)
    expect(seen.last).toMatchObject({ messageId: last, excerpt: 'Made-up: before the old paper.' })
    for (const row of [sales, seen]) expect(JSON.stringify(row)).not.toContain(NAMES.gone)
  })
})
