import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { readThread } from '../threads'
import { okOfficeMessage } from './oks'
import { deleteOfficeMessage } from './deletions'
import { adminOf, DESIGNER, everywhere, idOf, officeAs, onlyParty, OWNER, portalAs, SALES, s3World, written, type S3World } from './testing/s3-world'

/** One tap under a message: "OK" or "Later", one for each person, the same tap takes it back; the walls of the chat are the walls of the tap. */

let h: Harness
let world: S3World
let buyer: Browser
let designer: Browser
let order = ''
let shared = ''
let note = ''

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const sales = () => officeAs(h, world, world.office.sales, everywhere(SALES))
const ORDER = () => ({ type: 'SalesOrder', id: order })
const tap = (browser: Browser, id: string, word: 'OK' | 'LATER' | null) => browser.post(`/portal/chat/messages/${id}/ok`, { word })
const officePage = async () => (await readThread(owner(), ORDER(), { limit: 50 })).messages
const portalPage = async (browser: Browser) => (await browser.get(`/portal/threads/SalesOrder/${order}?limit=50`)).body.messages as { id: string; oks?: unknown }[]

beforeAll(async () => {
  h = await startHarness('chat_oks')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 'oks')
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  shared = (await written(h, world, ORDER(), { bodyText: 'Made-up: it leaves on Friday.', direction: 'OUTBOUND', channel: 'PORTAL' })).messageId
  note = (await written(h, world, ORDER(), { bodyText: 'Made-up: an office note.' })).messageId
  buyer = await portalAs(h, world, world.people.buyer)
  designer = await portalAs(h, world, world.p1Designer)
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('one tap under a message', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the customer says OK, a colleague Later; the office reads both by name; each customer person reads what they said', async () => {
    expect((await tap(buyer, shared, 'OK')).body).toMatchObject({ messageId: shared, oks: { ok: 1, later: 0, mine: 'OK', who: [world.people.buyer.name] } })
    expect((await tap(designer, shared, 'LATER')).body.oks).toMatchObject({ ok: 1, later: 1, mine: 'LATER' })
    expect((await officePage()).find((message) => message.id === shared)?.oks).toEqual({ ok: 1, later: 1, mine: null, who: [world.people.buyer.name, world.p1Designer.name] })
    expect((await portalPage(buyer)).find((message) => message.id === shared)?.oks).toMatchObject({ mine: 'OK', ok: 1, later: 1 })
    expect((await officePage()).find((message) => message.id === note)).not.toHaveProperty('oks')
  })

  it('twice is once; another word takes its place; the same tap back is nothing said', async () => {
    await tap(buyer, shared, 'OK')
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageOk" WHERE "messageId" = $1 AND "byId" = $2`, [shared, world.people.buyer.id]))[0]!.n).toBe(1)
    expect((await tap(buyer, shared, 'LATER')).body.oks).toMatchObject({ ok: 0, later: 2, mine: 'LATER' })
    expect((await tap(buyer, shared, null)).body.oks).toMatchObject({ ok: 0, later: 1, mine: null })
    expect((await tap(designer, shared, null)).body.oks).toEqual({ ok: 0, later: 0, mine: null, who: [] })
    expect((await portalPage(buyer)).find((message) => message.id === shared)).not.toHaveProperty('oks')
    // Two taps in one moment: one word.
    await Promise.all([tap(buyer, shared, 'OK'), tap(buyer, shared, 'OK')])
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageOk" WHERE "messageId" = $1`, [shared]))[0]!.n).toBe(1)
  })

  it('the office’s OK: the customer reads that the factory said it, never who; on a note it stays in the office', async () => {
    expect((await okOfficeMessage(sales(), shared, 'OK')).oks).toMatchObject({ mine: 'OK' })
    const seen = JSON.stringify((await portalPage(buyer)).find((message) => message.id === shared)?.oks)
    expect(seen).not.toContain('Sara')
    expect(JSON.parse(seen)).toMatchObject({ ok: 2, who: [world.people.buyer.name] })
    await okOfficeMessage(sales(), note, 'OK')
    expect(JSON.stringify(await portalPage(buyer))).not.toContain(note)
  })

  it('the walls: a note is not found for the customer, another customer finds nothing, a designer taps nothing they may not read', async () => {
    expect((await tap(buyer, note, 'OK')).status).toBe(404)
    const other = await portalAs(h, world, world.p3Buyer)
    expect((await tap(other, shared, 'OK')).status).toBe(404)
    await expect(okOfficeMessage(officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3)), shared, 'OK')).rejects.toMatchObject({ code: 'not_found' })
    await expect(okOfficeMessage(officeAs(h, world, world.office.designer, everywhere(DESIGNER)), shared, 'OK')).rejects.toMatchObject({ code: 'not_found' })
    expect((await tap(buyer, newId(), 'OK')).status).toBe(404)
  })

  it('a deleted message takes no word and shows none; the event carries ids alone and rings no bell', async () => {
    await deleteOfficeMessage(owner(), shared, 'EVERYONE')
    expect((await tap(buyer, shared, 'OK')).status).toBe(404)
    expect((await officePage()).find((message) => message.id === shared)).not.toHaveProperty('oks')
    const [event] = await adminOf(h)<{ payload: Record<string, unknown> }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.message_ok' AND payload->>'messageId' = $1 LIMIT 1`, [shared])
    expect(Object.keys(event!.payload).sort()).toEqual(['messageId', 'partyId', 'recordId', 'recordType', 'threadId'])
  })
})
