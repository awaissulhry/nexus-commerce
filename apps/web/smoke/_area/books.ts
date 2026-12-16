/**
 * ISR v2 harness — what the write specs share: count the writes a press sends, and read the server's own numbers after it.
 * Every spec here BOOKS for real: run them on the gate stack only, after a reseed of their page, and reseed after the run.
 *
 *   source ~/nexus-archive/isr-v2/stack-gate/env.sh
 *   zsh $GATE_STACK reseed <page>
 *   zsh $GATE_STACK e2e --tree <worktree> --page <page> -c smoke/<page>.config.ts <file>
 */
import type { Locator, Page, Response } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import pg from 'pg'
import Redis from 'ioredis'
import { adminDatabaseUrl, type IsrPage } from './env'
import { expect } from './test'

export type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export type Method = 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const GATE_DB = 'nexus_isr2_gate_test'

/** The gate's database, or a refusal: see freshGateSeed. */
function gateDatabase(): string {
  const url = adminDatabaseUrl()
  const database = new URL(url).pathname.slice(1)
  if (process.env.ISR2_DB !== GATE_DB || database !== GATE_DB) throw new Error(`The write specs run on ${GATE_DB} only, not on ${database}: source the gate's env.sh first`)
  return url
}

async function inGate<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: gateDatabase() })
  await client.connect()
  try { return await work(client) } finally { await client.end() }
}

/** Rows of the gate's database, read only: for what no API shows (the outbound queue). */
export const gateRows = (sql: string, params: unknown[] = []): Promise<Json[]> => inGate(async (client) => {
  await client.query('SET default_transaction_read_only = on')
  return (await client.query(sql, params)).rows
})

/**
 * Nobody takes jobs on this stack: a BullMQ worker waits on its queue with a blocking read (bzpopmin, blmove, brpoplpush)
 * on a connection named after the queue; QueueEvents listeners end in ":qe". With a worker a queued push would leave the Mac.
 */
export async function expectNoWorker() {
  const redis = new Redis({ host: '127.0.0.1', port: 6460, db: Number(process.env.ISR2_REDIS_DB), lazyConnect: true })
  await redis.connect()
  try {
    const clients = String(await redis.client('LIST')).split('\n').filter((line) => line.includes(` db=${process.env.ISR2_REDIS_DB} `))
    expect(clients.length, 'the gate API is connected').toBeGreaterThan(1)
    const workers = clients.filter((line) => /cmd=(bzpopmin|blmove|brpoplpush)/.test(line) || / name=bull:[^: ]+(:w:\S*)? /.test(line))
    expect(workers, 'a queue worker runs on the gate stack').toEqual([])
  } finally {
    redis.disconnect()
  }
}

/**
 * Put a page's seed back before a write spec, on the gate's database only. The shared stack holds the Owner's walk: without
 * the gate's env.sh this throws, so nothing is booked there. A run that holds the page lock may reseed (stack.sh e2e).
 */
export async function freshGateSeed(page: IsrPage | 'fba') {
  gateDatabase()
  // The seeds delete only their own rows: a draft PO that a spec made would catch the next run's lines ("no second PO").
  if (page === 'replenishment') {
    await inGate(async (client) => {
      const made = `SELECT id FROM "PurchaseOrder" WHERE status = 'DRAFT' AND id NOT LIKE 'isr2\\_%' AND "supplierId" LIKE 'isr2\\_%'`
      await client.query(`DELETE FROM "PurchaseOrderItem" WHERE "purchaseOrderId" IN (${made})`)
      await client.query(`DELETE FROM "PurchaseOrder" WHERE id IN (${made})`)
    })
  }
  const run = spawnSync('zsh', [process.env.ISR2_STACK!, 'reseed', page], { encoding: 'utf8', timeout: 120_000 })
  if (run.status !== 0) throw new Error(`reseed ${page} failed: ${run.stderr} ${run.stdout}`)
}

/**
 * Make products "slow": every movement of these SKUs moves back `days` days, in the gate's database only. Gives the way
 * back: the same movements get their own dates again (call it before the reseed, which keeps rows it did not make).
 */
export async function agedMovements(skus: string[], days: number): Promise<() => Promise<void>> {
  const ids = await inGate(async (client) => (await client.query(
    `UPDATE "StockMovement" m SET "createdAt" = m."createdAt" - make_interval(days => $2) FROM "Product" p WHERE p.id = m."productId" AND p.sku = ANY($1) RETURNING m.id`, [skus, days])).rows.map((r) => r.id as string))
  return () => inGate(async (client) => { await client.query(`UPDATE "StockMovement" SET "createdAt" = "createdAt" + make_interval(days => $2) WHERE id = ANY($1)`, [ids, days]) })
}

const pathOf = (url: string) => new URL(url).pathname

/** Every write to `/api/…` since this call, as "POST /api/stock/holds". */
export function writesOf(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (r) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && /\/api\/(stock|fulfillment)\//.test(pathOf(r.url()))) seen.push(`${r.method()} ${pathOf(r.url())}`) })
  return seen
}

/** Press, and wait for the server's answer to the one write it sends. The answer must be a yes. */
export async function books(page: Page, method: Method, path: RegExp, press: () => Promise<void>): Promise<Json> {
  const [answer] = await Promise.all([
    page.waitForResponse((r: Response) => r.request().method() === method && path.test(pathOf(r.url()))),
    press(),
  ])
  const body = await answer.text()
  expect(answer.ok(), `${method} ${pathOf(answer.url())} → ${answer.status()} ${body.slice(0, 400)}`).toBe(true)
  return body ? JSON.parse(body) as Json : {}
}

/** Open the page and wait for the server's answer to the read that fills it: only then does "it is not there" mean something. */
export async function openRead(page: Page, url: string, read: RegExp) {
  await Promise.all([page.waitForResponse((r: Response) => r.request().method() === 'GET' && r.ok() && read.test(pathOf(r.url()))), page.goto(url)])
}

/** A fresh read from the server, through the signed-in page (the page must be open): `server(page, '/api/stock/…')`. */
export async function server(page: Page, path: string): Promise<Json> {
  // The page's own reads tell where its API is: a window can be there before the first of them is back.
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /\/api\/(stock|fulfillment)\//.test(e.name)))
  const read = await page.evaluate(async (p) => {
    const app = performance.getEntriesByType('resource').map((e) => /^(.*?)\/api\/(stock|fulfillment)\//.exec(e.name)?.[1]).find(Boolean)
    if (!app) return { status: 0, body: 'the page sent no API read yet' }
    const r = await fetch(`${app}${p}`, { credentials: 'include', cache: 'no-store' })
    return { status: r.status, body: await r.text() }
  }, path)
  expect(read.status, `GET ${path} → ${read.body.slice(0, 400)}`).toBe(200)
  return JSON.parse(read.body) as Json
}

/** The seed's product id of a SKU (scripts/isr2/seed-base.mts). */
export const productId = (sku: string) => `isr2_b_product_${sku.toLowerCase().replace(/-/g, '_')}`

export interface Shelf { onHand: number; reserved: number; available: number }
export interface Holding { at: (code: string) => Shelf; inTransit: number; /** Own warehouses, with what travels between them. */ ownTotal: number; fba: number }

/** What the server holds of one SKU, per location. A location without a row is 0. */
export async function holding(page: Page, sku: string): Promise<Holding> {
  const read = await server(page, `/api/stock/product/${productId(sku)}?family=true`)
  const levels = read.stockLevels as Json[]
  const inTransit = Number(read.inTransit?.units ?? 0)
  const sum = (rows: Json[]) => rows.reduce((n, l) => n + Number(l.quantity), 0)
  return {
    at: (code) => {
      const l = levels.find((x) => x.location.code === code)
      return { onHand: Number(l?.quantity ?? 0), reserved: Number(l?.reserved ?? 0), available: Number(l?.available ?? 0) }
    },
    inTransit,
    ownTotal: sum(levels.filter((l) => l.location.type === 'WAREHOUSE')) + inTransit,
    fba: sum(levels.filter((l) => l.location.type === 'AMAZON_FBA')),
  }
}

/**
 * The grid row of a SKU, found by the words on it. A grid with pinned columns draws one row in several parts that share a
 * row id, so a part that holds the SKU does not hold the tick box: this is every part.
 */
export async function gridRow(page: Page, words: string | RegExp, also?: string | RegExp): Promise<Locator> {
  const rows = page.locator('.ag-row[row-id]')
  await expect(rows.filter({ hasText: words }).first()).toBeVisible()
  const ids = [...new Set(await rows.filter({ hasText: words }).evaluateAll((els) => els.map((e) => e.getAttribute('row-id')!)))]
  const hits: Locator[] = []
  for (const id of ids) {
    const row = page.locator(`.ag-row[row-id=${JSON.stringify(id)}]`)
    if (!also || await row.filter({ hasText: also }).count()) hits.push(row)
  }
  expect(hits, `one row for ${words}${also ? ` and ${also}` : ''}`).toHaveLength(1)
  return hits[0]
}
