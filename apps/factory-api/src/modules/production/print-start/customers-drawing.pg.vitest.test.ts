import { createHash } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { filledPages } from '@nexus/factory-domain/production/print-start/pages'
import { callerFor } from '../../../core/command'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, START, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { storeGeneratedFile } from '../../../platform/files/files'
import { systemContext } from '../../../platform/outbox/system'
import { inTenant, partnerWorld, signIn, type PartnerWorld } from '../../../platform/search/partner/testing/world'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'

/**
 * The customer's own drawing, from their upload to the paper: every way in which a file becomes the picture of the order must end in "Which page is which product?"
 * once the customer said yes to it. On the local stack with every base seed; the customer's buyer is signed in to the portal, the office through the app, and every
 * file is a real PDF whose pages are told apart by their width. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/print-start/customers-drawing`.
 */
let h: Harness
let world: PartnerWorld
let buyer: Browser
let owner: Browser
const NS = 'custdraw'
/** The width of page 1, page 2, … of every drawing here. */
const WIDTHS = [210, 420]

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const system = () => callerFor(h.database, systemContext(world.tenantId, newId()))

async function as(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `custdraw-${newId()}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
/** A drawing with so many pages; never the same bytes twice. */
async function drawing(pages: number, widths = WIDTHS): Promise<Buffer> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Made-up drawing ${newId()}`)
  for (const width of widths.slice(0, pages)) pdf.addPage([width, 300])
  return Buffer.from(await pdf.save())
}
/** Announced, its bytes sent to the store, completed. */
async function upload(browser: Browser, base: string, extra: Json, bytes: Buffer, contentType = 'application/pdf', complete = base): Promise<string> {
  const announced = await as(browser, 'POST', base, { originalName: 'made-up-drawing.pdf', contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...extra }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  await as(browser, 'POST', `${complete}/${announced.file.id}/complete`)
  return announced.file.id as string
}

interface Placed {
  readonly requestId: string
  readonly rows: readonly string[]
}
/** The customer's new order with so many products, still a draft of theirs. */
async function newOrder(products: number): Promise<Placed> {
  const style = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [world.tenantId])).id
  const colours = await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 ORDER BY code LIMIT $3`, [world.tenantId, style, products])
  const made = await as(buyer, 'POST', '/portal/order-requests', { source: 'PICKER', customerRef: `Made-up ${newId().slice(-8)}` }, 201)
  const filled = await as(buyer, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: colours.map((colour) => ({ styleId: style, colourwayId: colour.id, sizes: [{ size: '50', quantity: 2 }] })) })
  return { requestId: made.request.id, rows: filled.request.lines.map((line: Json) => line.id) }
}
const versionOf = async (table: 'PortalOrderRequest' | 'SalesOrder', id: string): Promise<number> => (await one<{ version: number }>(`SELECT version FROM "${table}" WHERE id = $1`, [id])).version
async function sent({ requestId }: Placed): Promise<void> {
  const priced = await as(buyer, 'POST', `/portal/order-requests/${requestId}/prices`, { version: await versionOf('PortalOrderRequest', requestId) })
  await as(buyer, 'POST', `/portal/order-requests/${requestId}/send`, { version: priced.request.version })
}
async function confirmed({ requestId }: Placed): Promise<{ readonly order: string; readonly lines: readonly string[] }> {
  const accepted = await as(owner, 'POST', `/sales/order-requests/${requestId}/accept`, { version: await versionOf('PortalOrderRequest', requestId), as: 'ORDER' })
  const order = accepted.made.salesOrderId as string
  return { order, lines: (await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [order])).map((line) => line.id) }
}
const orderOf = async (products: number) => {
  const placed = await newOrder(products)
  await sent(placed)
  return confirmed(placed)
}

/** "Use as the picture", "Send the design…", and the customer's yes in their portal. */
async function saidYes(record: 'SalesOrder' | 'PortalOrderRequest', id: string, fileId: string): Promise<void> {
  await as(owner, 'POST', record === 'SalesOrder' ? `/sales/orders/${id}/picture` : `/sales/order-requests/${id}/picture`, { fileId, version: await versionOf(record, id) })
  const asked = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: record, recordId: id, question: 'Made-up: is this your drawing?', fileIds: [fileId], send: false }, 201)
  // The office asks on the system's clock, the customer answers on the harness's.
  notBehindSystemClock(h.clock)
  const page = await as(buyer, 'GET', `/portal/approvals/${asked.request.id}`)
  await as(buyer, 'POST', `/portal/approvals/${asked.request.id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Buyer', version: page.request.version })
}

const printOf = (order: string) => as(owner, 'GET', `/production/orders/${order}/print-start`)
const pagesOf = (order: string) => as(owner, 'GET', `/production/orders/${order}/drawing-pages`)
const ABOUT = ['NO_PAGE', 'PAGE_BEFORE', 'DRAWING_NOT_PRINTED', 'DESIGN_NO']
const asksOf = (preview: Json): string[] => [...new Set((JSON.stringify(preview).match(/"code":"[A-Z_]+"/g) ?? []).map((code) => code.slice(8, -1)).filter((code) => ABOUT.includes(code)))]
/** What each product prints: the width of the first page of its design; null: nothing. */
async function onPaper(order: string, lines: readonly string[]): Promise<(number | null)[]> {
  const preview = await printOf(order)
  return Promise.all(lines.map(async (line) => {
    const fileId = (preview.pages as Json[]).find((page) => page.salesOrderLineId === line)?.fileId as string | undefined
    if (!fileId) return null
    const file = await one<{ account: string; key: string; size: number }>(`SELECT "storeAccountId"::text AS account, "storageKey" AS key, "sizeBytes"::int AS size FROM "StoredFile" WHERE id = $1`, [fileId])
    return Math.round((await PDFDocument.load((await h.files.storage.read(system(), file.account, file.key, file.size))!)).getPage(0).getWidth())
  }))
}

beforeAll(async () => {
  h = await startHarness('customers_drawing')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  // The fake store's gateway account: room for this file's uploads.
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [world.tenantId])
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `olga.owner.${NS}@seed-a.example.com` })
  await inTenant(h, world, async (client) => {
    const give = async (userId: string, partyIds: string[], key: string, validFrom: Date) => {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId, roleId: role.id, allCompanies: true, partyIds, validFrom }, select: { id: true } })
    }
    await give(user.id, [], 'owner', new Date(START))
    for (const key of ['partner-upload', 'partner-approve']) await give(world.people.buyer.id, [world.p1], key, new Date(h.clock.now().getTime() - 60_000))
  })
  owner = new Browser(h.app)
  expect((await owner.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, owner)
  buyer = await signIn(h, world, world.people.buyer)
}, 900_000)
beforeEach(() => {
  freshGuard(h)
  notBehindSystemClock(h.clock)
})
afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the customer’s own drawing, from their upload to the paper', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one product, one page: put on the product in a new order, chosen as the picture, approved: its page is filled in, saved with one press, and prints', async () => {
    const placed = await newOrder(1)
    const file = await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[0] }, await drawing(1))
    await sent(placed)
    const { order, lines } = await confirmed(placed)
    await saidYes('SalesOrder', order, file)

    const before = await printOf(order)
    expect(before.drawing).toMatchObject({ printedAt: null, files: [{ contentType: 'application/pdf' }] })
    expect(before.drawingPages).toBe(true)
    expect(asksOf(before)).toEqual(['DRAWING_NOT_PRINTED'])
    const read = await pagesOf(order)
    expect(read).toMatchObject({ files: [{ locked: false }], lines: [{ salesOrderLineId: lines[0], own: false, page: null, has: null }] })
    const filled = filledPages([{ fileId: read.files[0].fileId, pages: 1 }], read.lines.map((line: Json) => ({ id: line.salesOrderLineId, page: line.page, own: line.own })))
    expect([...filled]).toEqual([[lines[0], { fileId: read.files[0].fileId, page: 1 }]])
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [...filled].map(([salesOrderLineId, page]) => ({ salesOrderLineId, ...page })), keep: [], none: [] })
    expect(asksOf(await printOf(order))).toEqual([])
    expect(await onPaper(order, lines)).toEqual([210])
  })

  /** How the file came, and what stands on the first product before anybody chose a page. */
  const roads: readonly { readonly name: string; /** Of which product it is the design already. */ readonly design?: number; readonly bring: (bytes: Buffer) => Promise<{ order: string; lines: readonly string[]; file: string; yes?: true }> }[] = [
    {
      name: 'on a product of the new order',
      bring: async (bytes) => {
        const placed = await newOrder(2)
        const file = await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[0] }, bytes)
        await sent(placed)
        return { ...(await confirmed(placed)), file }
      },
    },
    {
      name: 'on the new order itself',
      bring: async (bytes) => {
        const placed = await newOrder(2)
        const file = await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE' }, bytes)
        await sent(placed)
        return { ...(await confirmed(placed)), file }
      },
    },
    {
      name: 'on a product, asked and approved before the order was confirmed',
      bring: async (bytes) => {
        const placed = await newOrder(2)
        const file = await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[0] }, bytes)
        await sent(placed)
        await saidYes('PortalOrderRequest', placed.requestId, file)
        return { ...(await confirmed(placed)), file, yes: true }
      },
    },
    {
      name: 'as the logo of a product of the new order: it is that product’s design',
      design: 0,
      bring: async (bytes) => {
        const placed = await newOrder(2)
        const file = await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'LOGO', lineId: placed.rows[0] }, bytes)
        await sent(placed)
        return { ...(await confirmed(placed)), file }
      },
    },
    {
      name: 'as a mockup of a product of the confirmed order: it is that product’s design',
      design: 0,
      bring: async (bytes) => {
        const made = await orderOf(2)
        return { ...made, file: await upload(buyer, `/portal/sales-orders/${made.order}/files`, { group: 'LINES', lineId: made.lines[0], mockup: true }, bytes) }
      },
    },
    {
      name: 'as a mockup of the SECOND product: it is that product’s design',
      design: 1,
      bring: async (bytes) => {
        const made = await orderOf(2)
        return { ...made, file: await upload(buyer, `/portal/sales-orders/${made.order}/files`, { group: 'LINES', lineId: made.lines[1], mockup: true }, bytes) }
      },
    },
    {
      name: 'as a file for a product of the confirmed order',
      bring: async (bytes) => {
        const made = await orderOf(2)
        return { ...made, file: await upload(buyer, `/portal/sales-orders/${made.order}/files`, { group: 'LINES', lineId: made.lines[0] }, bytes) }
      },
    },
    {
      name: 'in the chat of the order',
      bring: async (bytes) => {
        const made = await orderOf(2)
        const file = await upload(buyer, `/portal/threads/SalesOrder/${made.order}/files`, {}, bytes)
        await as(buyer, 'POST', `/portal/threads/SalesOrder/${made.order}/messages`, { body: 'Made-up: our drawing.', attachments: [file] }, 201)
        return { ...made, file }
      },
    },
    {
      // What a mail brings is stored by the app itself on the record of its thread, shared with the customer (platform/email-in/files.ts).
      name: 'with a mail about the order',
      bring: async (bytes) => {
        const made = await orderOf(2)
        const stored = await storeGeneratedFile(h.files, system(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: made.order, kind: 'ATTACHMENT', originalName: 'made-up-mail.pdf', contentType: 'application/pdf', body: bytes, visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 })
        return { ...made, file: stored.id }
      },
    },
  ]
  it.each(roads)('two products, two pages, $name: the print offers the pages, and each product prints its own', async ({ design, bring }) => {
    const { order, lines, file, yes } = await bring(await drawing(2))
    if (!yes) await saidYes('SalesOrder', order, file)
    const before = await printOf(order)
    expect(before.drawingPages, 'Choose the pages…').toBe(true)
    // The product whose design it is would print page 1 of it, whichever its page is: asked too, never in silence.
    expect(asksOf(before)).toEqual(design === undefined ? ['DRAWING_NOT_PRINTED'] : ['DRAWING_NOT_PRINTED', 'PAGE_BEFORE'])
    if (design !== undefined) expect(JSON.stringify(before)).toContain('The design has several pages, or they could not be counted, and nobody said which one prints: line ')
    expect(await onPaper(order, lines)).toEqual([0, 1].map((index) => (index === design ? 210 : null)))
    const read = await pagesOf(order)
    // One drawing, for every product, also where it is the design of one of them.
    expect(read.files).toMatchObject([{ only: null }])
    expect(read.lines.map((line: Json) => [line.own, line.which])).toEqual([0, 1].map((index) => [false, index === design]))
    const page = (index: number) => ({ salesOrderLineId: lines[index], fileId: read.files[0].fileId, page: index + 1 })
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [page(0), page(1)], keep: [], none: [] })
    expect(asksOf(await printOf(order))).toEqual([])
    expect(await onPaper(order, lines)).toEqual([210, 420])
  })

  it('a design of several pages that the office puts on a product: the print asks which one, with no question to the customer; the choice can be changed', async () => {
    const { order, lines } = await orderOf(2)
    const file = await upload(owner, `/sales/orders/${order}/lines/${lines[1]}/artwork`, {}, await drawing(2), 'application/pdf', '/files')
    const before = await printOf(order)
    expect(asksOf(before)).toEqual(['PAGE_BEFORE'])
    expect(before.drawingPages).toBe(true)
    expect((before.pages as Json[]).map((page) => page.at)).toEqual([null, 'WHICH'])
    const put = async (page: number) => as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: (await pagesOf(order)).seen, pages: [{ salesOrderLineId: lines[1], fileId: file, page }], keep: [], none: [] })
    expect(await pagesOf(order)).toMatchObject({ files: [{ fileId: file, only: [lines[1]] }], lines: [{ which: false }, { which: true, own: false, page: null, has: null }] })
    // Not for the other product, and "it stays as it is" or "no page" is no answer.
    const { seen } = await pagesOf(order)
    const refused = async (said: Json) => (await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen, pages: [], keep: [], none: [], ...said }, 409)).error.issues[0].path
    expect(await refused({ pages: [{ salesOrderLineId: lines[0], fileId: file, page: 1 }] })).toBe('refusal/DRAWING_MOVED')
    expect(await refused({ keep: [lines[1]] })).toBe('refusal/NO_PAGE_TO_KEEP')
    expect(await refused({ none: [lines[1]] })).toBe('refusal/OWN_DESIGN')
    await put(2)
    expect(asksOf(await printOf(order))).toEqual([])
    expect(await onPaper(order, lines)).toEqual([null, 420])
    // The way back: the same design stands there with its page, and another one can be pressed.
    expect((await pagesOf(order)).lines[1]).toMatchObject({ which: true, page: { fileId: file, page: 2 } })
    await put(1)
    expect(asksOf(await printOf(order))).toEqual([])
    expect(await onPaper(order, lines)).toEqual([null, 210])
    // A design of one page asks nothing.
    await upload(owner, `/sales/orders/${order}/lines/${lines[0]}/artwork`, {}, await drawing(1), 'application/pdf', '/files')
    expect(asksOf(await printOf(order))).toEqual([])
  })

  it('a drawing for each product, asked and approved one after the other: each product is offered its own, filled in, and prints it', async () => {
    const placed = await newOrder(2)
    const files = [await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[0] }, await drawing(1, [210])), await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[1] }, await drawing(1, [420]))]
    await sent(placed)
    const { order, lines } = await confirmed(placed)
    for (const file of files) await saidYes('SalesOrder', order, file)
    const read = await pagesOf(order)
    // The last yes is about the order's picture; the first one still stands for its own product.
    expect(read.files).toMatchObject([{ only: null, cameFor: [lines[1]] }, { only: [lines[0]], cameFor: [lines[0]] }])
    const filled = filledPages(read.files.map((file: Json) => ({ fileId: file.fileId, pages: 1, only: file.only ?? undefined, cameFor: file.cameFor })), read.lines.map((line: Json) => ({ id: line.salesOrderLineId, page: line.page, own: line.own })))
    expect(Object.fromEntries(filled)).toEqual({ [lines[0]!]: { fileId: read.files[1].fileId, page: 1 }, [lines[1]!]: { fileId: read.files[0].fileId, page: 1 } })
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [...filled].map(([salesOrderLineId, page]) => ({ salesOrderLineId, ...page })), keep: [], none: [] })
    const after = await printOf(order)
    expect(asksOf(after)).toEqual([])
    expect((after.pages as Json[]).map((page) => page.at)).toEqual(['NOW', 'NOW'])
    expect(await onPaper(order, lines)).toEqual([210, 420])
  })
})
