import { afterEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import { installStockPoolRefusalReplies, stockPoolConnectedRefusal } from './stock-pool-refusal.js'

// What Prisma 7 throws when the database guard refuses (a P2010-style message with the SQLSTATE and the sentence).
const prismaStyle = (sentence: string) => Object.assign(new Error(`
Invalid \`prisma.product.update()\` invocation:


Database error. Code: \`23514\`. Message: \`${sentence}\``), { code: 'P2010' })
const borrower = 'GALE-JACKET-BLACK-M sells from the stock of Xavia Racing. Disconnect it first (Matrix, Stock source), then change it.'
const lender = 'GALE-JACKET-BLACK-M shares its stock with Motovento. Disconnect it there first, then change it.'
const fixedNumber = 'GALE-JACKET-BLACK-M sells from the stock of Xavia Racing, so its quantity follows that stock. Change the stock in Xavia Racing, or disconnect it first (Matrix, Stock source). To stop selling there, fix it at 0.'

describe('a product that shares stock: the refusal reaches the person in words', () => {
  let apps: FastifyInstance[] = []
  afterEach(async () => { await Promise.all(apps.map((a) => a.close())); apps = [] })
  const app = (withHandler: boolean, error: unknown) => {
    const instance = Fastify({ logger: false })
    if (withHandler) installStockPoolRefusalReplies(instance)
    instance.get('/x', async () => { throw error })
    apps.push(instance)
    return instance
  }

  it('finds the sentence in a Prisma error, a plain error and a cause; nothing else', () => {
    expect(stockPoolConnectedRefusal(prismaStyle(borrower))).toBe(borrower)
    expect(stockPoolConnectedRefusal(prismaStyle(lender))).toBe(lender)
    expect(stockPoolConnectedRefusal(new Error(borrower))).toBe(borrower)
    expect(stockPoolConnectedRefusal(new Error('wrapped', { cause: prismaStyle(lender) }))).toBe(lender)
    expect(stockPoolConnectedRefusal(prismaStyle(fixedNumber))).toBe(fixedNumber) // a fixed number on a shared SKU
    expect(stockPoolConnectedRefusal(new Error('Unique constraint failed on the fields: (`workspaceId`,`sku`)'))).toBeNull()
    expect(stockPoolConnectedRefusal(new Error('The product sells from the stock of nobody'))).toBeNull()
    expect(stockPoolConnectedRefusal(null)).toBeNull()
  })

  it('replies 409 with the sentence', async () => {
    const res = await app(true, prismaStyle(borrower)).inject({ method: 'GET', url: '/x' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: borrower, code: 'stock_shared' })
  })

  it('a route that catches the error and answers 500 with its text gets the same 409', async () => {
    const instance = Fastify({ logger: false })
    installStockPoolRefusalReplies(instance)
    instance.post('/delete', async (_request, reply) => {
      try { throw prismaStyle(lender) } catch (err) { return reply.code(500).send({ error: (err as Error).message }) }
    })
    instance.get('/plain500', async (_request, reply) => reply.code(500).send({ error: 'Something else broke' }))
    instance.get('/ok', async () => ({ note: lender }))
    instance.post('/bulk', async (_request, reply) => {
      try { throw prismaStyle(fixedNumber) } catch (err) { return reply.code(500).send({ error: 'Bulk update failed', detail: (err as Error).message }) }
    })
    apps.push(instance)
    const refused = await instance.inject({ method: 'POST', url: '/delete' })
    expect([refused.statusCode, refused.json()]).toEqual([409, { error: lender, code: 'stock_shared' }])
    const bulk = await instance.inject({ method: 'POST', url: '/bulk' })
    expect([bulk.statusCode, bulk.json()]).toEqual([409, { error: fixedNumber, code: 'stock_shared' }])
    const other = await instance.inject({ method: 'GET', url: '/plain500' })
    expect([other.statusCode, other.json()]).toEqual([500, { error: 'Something else broke' }])
    // A success that merely mentions the words is never touched.
    const ok = await instance.inject({ method: 'GET', url: '/ok' })
    expect([ok.statusCode, ok.json()]).toEqual([200, { note: lender }])
  })

  it('leaves every other error exactly as the default handler answers it', async () => {
    const cases: unknown[] = [
      new Error('boom'),
      Object.assign(new Error('Bad input'), { statusCode: 400 }),
      Object.assign(new Error('Not yours'), { statusCode: 403, code: 'FORBIDDEN' }),
      prismaStyle('Some other database refusal'),
    ]
    for (const error of cases) {
      const ours = await app(true, error).inject({ method: 'GET', url: '/x' })
      const plain = await app(false, error).inject({ method: 'GET', url: '/x' })
      expect([ours.statusCode, ours.json()]).toEqual([plain.statusCode, plain.json()])
    }
  })
})

describe('a thrown non-Error never answers 200', () => {
  let apps: FastifyInstance[] = []
  afterEach(async () => { await Promise.all(apps.map((a) => a.close())); apps = [] })

  // The limiter as index.ts registers it: errorResponseBuilder gives a plain object, not an Error.
  it.each(['GET', 'POST'] as const)('the rate limit on a %s: 429 with its body, and the route does not run', async (method) => {
    const instance = Fastify({ logger: false })
    apps.push(instance)
    installStockPoolRefusalReplies(instance)
    await instance.register(rateLimit, {
      global: true, max: 1, timeWindow: '1 minute',
      errorResponseBuilder: (_req, ctx) => ({
        statusCode: 429, error: 'Too Many Requests', code: 'rate_limited',
        message: `Rate limit exceeded — try again in ${Math.ceil(ctx.ttl / 1000)}s`, retryAfter: Math.ceil(ctx.ttl / 1000),
      }),
    })
    let ran = 0
    instance.route({ method, url: '/x', handler: async () => ({ ran: ++ran }) })
    expect((await instance.inject({ method, url: '/x' })).statusCode).toBe(200)
    const limited = await instance.inject({ method, url: '/x' })
    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toMatchObject({ statusCode: 429, code: 'rate_limited', retryAfter: expect.any(Number) })
    expect(limited.headers['retry-after']).toBeDefined()
    expect(ran).toBe(1)
  })

  it.each([
    ['an object without a status', { note: 'x' }], ['a status that is no error', { statusCode: 200 }], ['a text', 'x'], ['null', null],
  ])('%s: 500', async (_name, thrown) => {
    const instance = Fastify({ logger: false })
    apps.push(instance)
    installStockPoolRefusalReplies(instance)
    instance.get('/x', async () => { throw thrown })
    expect((await instance.inject({ method: 'GET', url: '/x' })).statusCode).toBe(500)
  })

  it('the error status a route set before it threw stays', async () => {
    const instance = Fastify({ logger: false })
    apps.push(instance)
    installStockPoolRefusalReplies(instance)
    instance.get('/x', async (_request, reply) => { reply.code(404); throw { note: 'x' } })
    const res = await instance.inject({ method: 'GET', url: '/x' })
    expect([res.statusCode, res.json()]).toEqual([404, { note: 'x' }])
  })

  it('a real Error answers as without the installer: same status, same body', async () => {
    for (const error of [new Error('broke'), Object.assign(new Error('gone'), { statusCode: 404, code: 'NOT_FOUND' })]) {
      const [bare, installed] = [Fastify({ logger: false }), Fastify({ logger: false })]
      apps.push(bare, installed)
      installStockPoolRefusalReplies(installed)
      for (const i of [bare, installed]) i.get('/x', async () => { throw error })
      const [a, b] = [await bare.inject('/x'), await installed.inject('/x')]
      expect([b.statusCode, b.json()]).toEqual([a.statusCode, a.json()])
    }
  })
})
