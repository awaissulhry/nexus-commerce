import { tellReversal } from '../../../platform/approvals-out/tell-reversal'
import { createHash } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { filledPages } from '@nexus/factory-domain/production/print-start/pages'
import { callerFor } from '../../../core/command'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, START, startHarness, stepUp, type Harness } from '../../../platform/auth/sessions/testing/harness'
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
let secret = ''
let printer = ''
let ownerId = ''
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
async function saidYes(record: 'SalesOrder' | 'PortalOrderRequest', id: string, fileId: string): Promise<string> {
  await as(owner, 'POST', record === 'SalesOrder' ? `/sales/orders/${id}/picture` : `/sales/order-requests/${id}/picture`, { fileId, version: await versionOf(record, id) })
  const asked = await as(owner, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: record, recordId: id, question: 'Made-up: is this your drawing?', fileIds: [fileId], send: false }, 201)
  // The office asks on the system's clock, the customer answers on the harness's.
  notBehindSystemClock(h.clock)
  const page = await as(buyer, 'GET', `/portal/approvals/${asked.request.id}`)
  await as(buyer, 'POST', `/portal/approvals/${asked.request.id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Buyer', version: page.request.version })
  return asked.request.id as string
}

const printOf = (order: string) => as(owner, 'GET', `/production/orders/${order}/print-start`)
const pagesOf = (order: string) => as(owner, 'GET', `/production/orders/${order}/drawing-pages`)
/** What the window opens with: the read, and what stands there before anybody pressed. Every drawing of one page here. */
async function openedOf(order: string) {
  const read = await pagesOf(order)
  const filled = filledPages(read.files.map((file: Json) => ({ fileId: file.fileId, pages: 1, fillFor: file.fillFor })), read.lines.map((line: Json) => ({ id: line.salesOrderLineId, page: line.page, own: line.own || line.which, none: line.none !== null })))
  return { read, filled }
}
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
  // Another person of the office, who may print and start the work.
  const maker = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `paul.printer.${NS}@seed-a.example.com` })
  await inTenant(h, world, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: 'production_manager' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: maker.id, roleId: role.id, allCompanies: true, partyIds: [], validFrom: new Date(START) }, select: { id: true } })
  })
  printer = maker.id
  ownerId = user.id
  owner = new Browser(h.app)
  expect((await owner.signIn(NS, user.email, user.password)).status).toBe(200)
  secret = await enrolTotp(h, owner)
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
    const { filled } = await openedOf(order)
    expect([...filled]).toEqual([[lines[0], { fileId: read.files[0].fileId, page: 1 }]])
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [...filled].map(([salesOrderLineId, page]) => ({ salesOrderLineId, ...page })), keep: [], none: [] })
    expect(asksOf(await printOf(order))).toEqual([])
    expect(await onPaper(order, lines)).toEqual([210])
  })

  /** How the file came, and what stands on the first product before anybody chose a page. */
  const roads: readonly { readonly name: string; /** Of which product it is the design already. */ readonly design?: number; /** It lies on the first product. */ readonly cameFor?: true; readonly bring: (bytes: Buffer) => Promise<{ order: string; lines: readonly string[]; file: string; yes?: true }> }[] = [
    {
      name: 'on a product of the new order',
      cameFor: true,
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
      cameFor: true,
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
      cameFor: true,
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
  it.each(roads)('two products, two pages, $name: the print offers the pages, and each product prints its own', async ({ design, cameFor, bring }) => {
    const { order, lines, file, yes } = await bring(await drawing(2))
    if (!yes) await saidYes('SalesOrder', order, file)
    const before = await printOf(order)
    expect(before.drawingPages, 'Choose the pages…').toBe(true)
    // The product whose design it is would print page 1 of it, whichever its page is: asked too, never in silence.
    expect(asksOf(before)).toEqual(design === undefined ? ['DRAWING_NOT_PRINTED'] : ['DRAWING_NOT_PRINTED', 'PAGE_BEFORE'])
    if (design !== undefined) expect(JSON.stringify(before)).toContain('The design has several pages, or they could not be counted. Nobody said which one prints, so it would be page 1: line ')
    expect(await onPaper(order, lines)).toEqual([0, 1].map((index) => (index === design ? 210 : null)))
    const read = await pagesOf(order)
    // One drawing, for every product, also where it is the design of one of them.
    expect(read.files).toMatchObject([{ for: lines, olderFor: [], fillFor: design === undefined ? (cameFor ? [lines[0]] : []) : [lines[design]] }])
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
    expect(await pagesOf(order)).toMatchObject({ files: [{ fileId: file, yesAt: null, for: [lines[1]], olderFor: [], fillFor: [] }], lines: [{ which: false }, { which: true, own: false, page: null, has: null }] })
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

  it('a page is seen by whom its drawing is seen: a design that the office keeps for itself stays there when somebody chooses its page', async () => {
    const { order, lines } = await orderOf(2)
    const [kept, shown] = [0, 1].map((index) => lines[index]!)
    const files = new Map<string, string>()
    for (const line of [kept!, shown!]) files.set(line, await upload(owner, `/sales/orders/${order}/lines/${line}/artwork`, {}, await drawing(2), 'application/pdf', '/files'))
    // The office shows one of the two to the customer, with its own press and its own right.
    const { version } = await one<{ version: number }>('SELECT version FROM "StoredFile" WHERE id = $1', [files.get(shown!)!])
    await as(owner, 'PUT', `/files/${files.get(shown!)!}/visibility`, { visibility: ['OFFICE', 'PARTNER'], partyId: world.p1, version })
    const readsNow = async () => Promise.all([kept!, shown!].map(async (line) => ((await as(buyer, 'GET', `/files?recordType=SalesOrderLine&recordId=${line}`)).files as Json[]).length))
    expect(await readsNow()).toEqual([0, 1])
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: (await pagesOf(order)).seen, pages: [kept!, shown!].map((line) => ({ salesOrderLineId: line, fileId: files.get(line)!, page: 2 })), keep: [], none: [] })
    expect(await onPaper(order, lines)).toEqual([420, 420])
    expect(await readsNow()).toEqual([0, 2])
  })

  it('a drawing for each product, asked and approved one after the other: each product is offered its own, filled in, and prints it', async () => {
    const placed = await newOrder(2)
    const files = [await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[0] }, await drawing(1, [210])), await upload(buyer, `/portal/order-requests/${placed.requestId}/files`, { part: 'REFERENCE', lineId: placed.rows[1] }, await drawing(1, [420]))]
    await sent(placed)
    const { order, lines } = await confirmed(placed)
    for (const file of files) await saidYes('SalesOrder', order, file)
    const { read, filled } = await openedOf(order)
    // Each yes stands for its own product. The newest picture of the order can show the other product too: offered, and never filled in.
    expect(read.files).toMatchObject([{ for: [lines[0]], olderFor: [], fillFor: [lines[0]] }, { for: lines, olderFor: [], fillFor: [lines[1]] }])
    expect(Object.fromEntries(filled)).toEqual({ [lines[0]!]: { fileId: read.files[0].fileId, page: 1 }, [lines[1]!]: { fileId: read.files[1].fileId, page: 1 } })
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [...filled].map(([salesOrderLineId, page]) => ({ salesOrderLineId, ...page })), keep: [], none: [] })
    const after = await printOf(order)
    expect(asksOf(after)).toEqual([])
    expect((after.pages as Json[]).map((page) => page.at)).toEqual(['NOW', 'NOW'])
    // A page is as old as its drawing: the order got no other picture by this press.
    expect(after.designBefore).toBe(false)
    expect(await onPaper(order, lines)).toEqual([210, 420])
  })

  /** The customer's drawing for each product, both approved; then "no page" said for the second one, and a new drawing of the order approved. */
  async function overtaken(before?: (order: string, lines: readonly string[]) => Promise<unknown>) {
    const placed = await newOrder(2)
    const base = `/portal/order-requests/${placed.requestId}/files`
    const files = [await upload(buyer, base, { part: 'REFERENCE', lineId: placed.rows[0] }, await drawing(1, [210])), await upload(buyer, base, { part: 'REFERENCE', lineId: placed.rows[1] }, await drawing(1, [420]))]
    await sent(placed)
    const { order, lines } = await confirmed(placed)
    for (const file of files) await saidYes('SalesOrder', order, file)
    await before?.(order, lines)
    await saidYes('SalesOrder', order, await upload(owner, '/files', { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'ATTACHMENT', visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 }, await drawing(1, [630])))
    return { order, lines, url: `/production/orders/${order}/drawing-pages` }
  }
  const refusalOf = async (method: 'PUT' | 'POST', url: string, body: Json) => (await as(owner, method, url, body, 409)).error.issues as Json[]

  it('a newer yes to a drawing of the order: nothing older is filled in, "no page" stays said, and an older page needs a person’s own word, again at the print', async () => {
    const { order, lines, url } = await overtaken(async (order, lines) => {
      // The second product has no page: kept as a person's word, though it had none.
      const { read } = await openedOf(order)
      await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [], keep: [], none: [lines[1]] })
      const again = await openedOf(order)
      expect(again.read.lines.map((line: Json) => line.none)).toEqual([null, 'SAID'])
      expect([...again.filled.keys()]).toEqual([lines[0]])
      const history = (await as(owner, 'GET', `/sales/orders/${order}/log`)).rows as Json[]
      expect(history.find((row) => row.action === 'PAGES_CHOSEN')!.said.en).toMatch(/: no page\.$/)
    })
    const { read, filled } = await openedOf(order)
    const [older, olderToo, newest] = ['older', 'older', 'newest'].map((_, index) => read.files.toSorted((a: Json, b: Json) => a.yesAt.localeCompare(b.yesAt))[index])
    expect([older, olderToo, newest]).toMatchObject([{ for: [lines[0]], olderFor: [lines[0]], fillFor: [] }, { for: [lines[1]], olderFor: [lines[1]], fillFor: [] }, { for: lines, olderFor: [], fillFor: [] }])
    expect([...filled]).toEqual([])
    expect(read.lines.map((line: Json) => line.none)).toEqual([null, 'BEFORE'])

    // The older one for the first product: refused by the server without the person's own word, and it says for which product.
    const pages = [{ salesOrderLineId: lines[0], fileId: older.fileId, page: 1 }, { salesOrderLineId: lines[1], fileId: newest.fileId, page: 1 }]
    const [refused] = await refusalOf('PUT', url, { seen: read.seen, pages, keep: [], none: [] })
    expect(refused).toMatchObject({ path: 'refusal/OLDER_PAGE', words: { en: expect.stringMatching(/^A newer drawing has the customer’s yes\. Say that the older page is right for line 10 · /), it: expect.stringMatching(/^Un disegno più nuovo ha il sì del cliente\./) } })
    expect((await refusalOf('PUT', url, { seen: read.seen, pages, keep: [], none: [], older: [lines[1]] }))[0]!.path).toBe('refusal/OLDER_PAGE')
    await as(owner, 'PUT', url, { seen: read.seen, pages, keep: [], none: [], older: [lines[0]] })

    // The print asks again, at its window and at the press; the page is not called the approved drawing.
    const after = await printOf(order)
    expect([asksOf(after), (after.pages as Json[]).map((page) => page.at)]).toEqual([['PAGE_BEFORE'], ['BEFORE', 'NOW']])
    expect(JSON.stringify(after)).toMatch(/What prints is from before the customer’s last yes: line 10 · [^,"]+\./)
    expect(await refusalOf('POST', `/production/orders/${order}/print-and-start`, { version: await versionOf('SalesOrder', order) })).toContainEqual(expect.objectContaining({ path: 'problem/PAGE_BEFORE' }))
    // Nobody changed the picture of the order: a page is as old as its drawing.
    expect(after.designBefore).toBe(false)
    expect(await onPaper(order, lines)).toEqual([210, 630])
    // "Keep this page", after the question: said, and called so.
    await as(owner, 'PUT', url, { seen: (await pagesOf(order)).seen, pages: [], keep: [lines[0]], none: [] })
    const kept = await printOf(order)
    expect([asksOf(kept), (kept.pages as Json[]).map((page) => page.at)]).toEqual([[], ['KEPT', 'NOW']])
  })

  it('the pages were chosen before the newer yes: the print asks about each, and the window opens with nothing of the older ones filled in', async () => {
    const { order, lines } = await overtaken(async (order) => {
      const { read, filled } = await openedOf(order)
      await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [...filled].map(([salesOrderLineId, page]) => ({ salesOrderLineId, ...page })), keep: [], none: [] })
      expect(asksOf(await printOf(order))).toEqual([])
    })
    const print = await printOf(order)
    expect([asksOf(print), (print.pages as Json[]).map((page) => page.at)]).toEqual([['DRAWING_NOT_PRINTED', 'PAGE_BEFORE'], ['BEFORE', 'BEFORE']])
    const { read, filled } = await openedOf(order)
    expect([...filled]).toEqual([])
    expect(read.lines.map((line: Json) => [line.page, line.has.before])).toEqual([[null, true], [null, true]])
    expect(await onPaper(order, lines)).toEqual([210, 420])
  })

  it('the yes to the drawing that a page is of is taken back, after something else was asked: the print asks, and "it stays" is no answer', async () => {
    const placed = await newOrder(2)
    const base = `/portal/order-requests/${placed.requestId}/files`
    const files = [await upload(buyer, base, { part: 'REFERENCE', lineId: placed.rows[0] }, await drawing(1, [210])), await upload(buyer, base, { part: 'REFERENCE', lineId: placed.rows[1] }, await drawing(1, [420]))]
    await sent(placed)
    const { order, lines } = await confirmed(placed)
    const [first] = [await saidYes('SalesOrder', order, files[0]!), await saidYes('SalesOrder', order, files[1]!)]
    const { read, filled } = await openedOf(order)
    await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: [...filled].map(([salesOrderLineId, page]) => ({ salesOrderLineId, ...page })), keep: [], none: [] })
    expect(asksOf(await printOf(order))).toEqual([])
    const { version } = await one<{ version: number }>('SELECT version FROM "ApprovalRequest" WHERE id = $1', [first])
    await stepUp(h, owner, secret)
    await as(owner, 'POST', `/approvals-out/${first}/reverse`, { reason: 'Made-up: they meant the other suit.', version })
    expect(asksOf(await printOf(order))).toEqual(['PAGE_BEFORE'])
    const again = await openedOf(order)
    expect([...again.filled.keys()]).toEqual([lines[1]])
    expect((await refusalOf('PUT', `/production/orders/${order}/drawing-pages`, { seen: again.read.seen, pages: [], keep: [lines[0]], none: [] }))[0]!.path).toBe('refusal/NO_PAGE_TO_KEEP')
    // It was a slip of the hand: undone, everything stands as before, and the print asks nothing.
    await as(owner, 'POST', `/approvals-out/${first}/reverse/undo`, { version: version + 1 })
    expect(asksOf(await printOf(order))).toEqual([])
    expect(await onPaper(order, lines)).toEqual([210, 420])
  })

  it('a yes that is taken back when the order was printed and cut: what was made with THIS drawing is said before the press, by the name of the paper and of the product, and what a colleague printed since the look is said with the answer', async () => {
    const { order, lines } = await orderOf(2)
    const drawingOf = async () => upload(owner, '/files', { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'ATTACHMENT', visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 }, await drawing(2))
    const put = async (index = 0) => {
      const read = await pagesOf(order)
      await as(owner, 'PUT', `/production/orders/${order}/drawing-pages`, { seen: read.seen, pages: lines.map((salesOrderLineId, at) => ({ salesOrderLineId, fileId: read.files[index].fileId, page: at + 1 })), keep: [], none: [] })
    }
    const outlook = (id: string) => as(owner, 'GET', `/approvals-out/${id}/reverse`)
    const print = async () => {
      const preview = await printOf(order)
      return as(owner, 'POST', `/production/orders/${order}/print-and-start`, { version: preview.version, drawingSeen: preview.drawingSeen, ...(preview.overrideCodes.length > 0 ? { override: { codes: preview.overrideCodes, reason: 'Made-up: start all the same.' } } : {}), ...(preview.needsMaterialReason ? { materialReason: 'Made-up: it comes tomorrow.' } : {}) })
    }
    const cut = async (line: string) => {
      const cell = await one<{ id: string; workOrderId: string; siteId: string }>('SELECT c.id, c."workOrderId", w."siteId" FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c."salesOrderLineId" = $1 LIMIT 1', [line])
      await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $7)`, [newId(), world.tenantId, cell.siteId, cell.workOrderId, cell.id, `CD-${newId().slice(-8)}`, h.clock.now()])
    }
    const takeBack = async (id: string) => {
      const { version } = await one<{ version: number }>('SELECT version FROM "ApprovalRequest" WHERE id = $1', [id])
      await stepUp(h, owner, secret)
      return as(owner, 'POST', `/approvals-out/${id}/reverse`, { reason: 'Made-up: they meant the other suit.', version })
    }
    const NOTHING = { printedAt: null, papers: [], cut: [] }
    // The first drawing: approved, printed, and the second product is under the knife.
    const first = await saidYes('SalesOrder', order, await drawingOf())
    await put()
    expect((await outlook(first)).made).toEqual(NOTHING)
    const printed = await print()
    await cut(lines[1]!)
    const { made } = await outlook(first)
    expect(Math.abs(Date.parse(made.printedAt) - h.clock.now().getTime())).toBeLessThan(60_000)
    expect(made.papers).toEqual(printed.workOrders.map((workOrder: Json) => workOrder.number).sort())
    expect(made.cut).toEqual([{ line: 20, name: expect.any(String), on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) }])
    // Another drawing gets their yes after that: nothing was made with it, whatever was made with the one before.
    h.clock.advance(60_000)
    const second = await saidYes('SalesOrder', order, await drawingOf())
    expect((await outlook(second)).made).toEqual(NOTHING)
    expect((await outlook(first)).made).toEqual(made)
    // Somebody prints it between the look and the press: the answer says it. The work orders go on.
    h.clock.advance(60_000)
    const drawingPrint = await as(owner, 'POST', `/production/orders/${order}/print-drawing`, {})
    expect(drawingPrint.printedAt).toEqual(expect.any(String))
    const back = await takeBack(second)
    expect(back.made).toEqual({ printedAt: drawingPrint.printedAt, papers: ['made-up-drawing.pdf'], cut: [] })
    for (const workOrder of printed.workOrders) expect((await one<{ status: string }>('SELECT status::text FROM "WorkOrder" WHERE id = $1', [workOrder.id])).status).not.toBe('CANCELLED')
    expect(await outlook(second)).toMatchObject({ possible: false, words: null })

    // When its time comes the office hears of it too, before the next cut: nobody is on this order, so who may print and start its work; not who took it back.
    const worker = async () => {
      const event = await one<{ id: string; payload: Json }>(`SELECT id::text AS id, payload FROM "OutboxEvent" WHERE type = 'approval_request.reversed' AND payload->>'requestId' = $1 ORDER BY "occurredAt" DESC LIMIT 1`, [second])
      return tellReversal(system(), { eventId: event.id, payload: event.payload }, h.clock)
    }
    const posted = async () =>
      (await admin<{ text: string; audience: string; payload: Json }>(`SELECT m."bodyText" AS text, m.audience::text AS audience, e.payload FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" JOIN "OutboxEvent" e ON e.type = 'thread.message_posted' AND e.payload->>'messageId' = m.id::text WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."authorKind" = 'SYSTEM' ORDER BY m.id`, [order])).map((message) => ({ text: message.text, forOffice: message.audience !== 'PARTNER', alsoTell: message.payload.alsoTell ?? [], alreadyTold: message.payload.alreadyTold ?? [], by: message.payload.causedById }))
    const before = (await posted()).length
    h.clock.advance(60_000)
    expect(await worker()).toBe(true)
    expect(await worker()).toBe(false)
    const said = (await posted()).slice(before)
    expect(said).toHaveLength(2)
    expect(said.find((message) => message.forOffice)).toEqual({ text: expect.stringMatching(/made-up-drawing\.pdf/), forOffice: true, alsoTell: expect.arrayContaining([printer]), alreadyTold: [], by: ownerId })
    const instead = said.find((message) => message.forOffice)!.alsoTell as string[]
    expect(instead).not.toContain(ownerId)
    expect(said.find((message) => message.forOffice)!.text).toMatch(/^(The customer’s yes to the design was taken back, and goods were made with it\.|Il sì del cliente alla grafica è stato revocato, e con questa grafica si lavora già\.)\n/)
    expect(said.find((message) => !message.forOffice)).toMatchObject({ alreadyTold: instead })
    expect(said.find((message) => !message.forOffice)!.text).not.toContain('made-up-drawing')

    // Somebody is on the order: they hear it by that, nobody is told instead. It counts again: the same people hear that the work goes on.
    await inTenant(h, world, (client) => client.recordFollower.create({ data: { id: newId(), recordType: 'SalesOrder', recordId: order, userId: printer, reason: 'CHOSE' }, select: { id: true } }))
    const { version } = await one<{ version: number }>('SELECT version FROM "ApprovalRequest" WHERE id = $1', [second])
    await stepUp(h, owner, secret)
    await as(owner, 'POST', `/approvals-out/${second}/reverse/undo`, { version })
    const again = (await posted()).slice(before + 2)
    expect(again.find((message) => message.forOffice)).toMatchObject({ text: expect.stringMatching(/counts again|vale di nuovo/), alsoTell: [], by: ownerId })
    expect(again.find((message) => !message.forOffice)).toMatchObject({ alreadyTold: [printer] })
  })

  it('a drawing for each product, each with its own yes: each is taken back and brought back by itself, also after the customer was asked about the other one', async () => {
    const placed = await newOrder(2)
    const base = `/portal/order-requests/${placed.requestId}/files`
    const files = [await upload(buyer, base, { part: 'REFERENCE', lineId: placed.rows[0] }, await drawing(1, [210])), await upload(buyer, base, { part: 'REFERENCE', lineId: placed.rows[1] }, await drawing(1, [420]))]
    await sent(placed)
    const { order } = await confirmed(placed)
    const first = await saidYes('SalesOrder', order, files[0]!)
    const listed = async () => new Map((await as(owner, 'GET', `/approvals-out?recordType=SalesOrder&recordId=${order}`)).requests.map((request: Json) => [request.id, request]))
    // One question: it is about all of the order.
    expect(((await listed()).get(first) as Json).products).toBeNull()
    const second = await saidYes('SalesOrder', order, files[1]!)
    const both = await listed()
    expect([(both.get(first) as Json).products, (both.get(second) as Json).products].map((products) => products.map((product: Json) => product.line))).toEqual([[10], [20]])
    // The first one is taken back; the customer is asked about the other product again; the first can still count again.
    const { version } = await one<{ version: number }>('SELECT version FROM "ApprovalRequest" WHERE id = $1', [first])
    await stepUp(h, owner, secret)
    await as(owner, 'POST', `/approvals-out/${first}/reverse`, { reason: 'Made-up: they meant the other suit.', version })
    h.clock.advance(1_000)
    const third = await saidYes('SalesOrder', order, files[1]!)
    const after = await listed()
    expect([(after.get(first) as Json).may.undoReverse, (after.get(second) as Json).products, (after.get(third) as Json).products.map((product: Json) => product.line)]).toEqual([true, [], [20]])
    await stepUp(h, owner, secret)
    await as(owner, 'POST', `/approvals-out/${first}/reverse/undo`, { version: version + 1 })
    expect(((await listed()).get(first) as Json).reversed).toBeNull()
  })
})
