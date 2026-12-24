/** Profit, the fiscal page and the list of wrong papers are money from top to bottom: only for a person who may see all money. */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => vi.fn(async () => ({ invoices: [], orders: [], days: [] })))
vi.mock('../services/orders/wrong-papers.js', () => ({ wrongPapers: read, wrongPapersCsv: () => 'file' }))

describe('the money pages of Insights', () => {
  const app = Fastify()
  let rights: string[] = []
  const mode = process.env.NEXUS_RBAC_MODE

  beforeAll(async () => {
    process.env.NEXUS_RBAC_MODE = 'enforce'
    app.addHook('onRequest', async (request) => { request.__rbacResolved = { isOwner: false, permissions: new Set(rights) } as never })
    await app.register((await import('./insights.routes.js')).default)
    await app.ready()
  }, 120_000)
  afterAll(async () => { process.env.NEXUS_RBAC_MODE = mode; await app.close() })
  beforeEach(() => read.mockClear())

  it.each(['/insights/profit', '/insights/fiscal', '/insights/fiscal/wrong-papers', '/insights/fiscal/wrong-papers?format=csv'])('%s refuses a person without the money right', async (url) => {
    rights = ['pages.insights', 'insights.view']
    const answer = await app.inject(url)
    expect(answer.statusCode, answer.body).toBe(403)
    expect(read).not.toHaveBeenCalled()
  })

  it('a person who may see all money gets the list and the file', async () => {
    rights = ['financials.view']
    expect((await app.inject('/insights/fiscal/wrong-papers')).json()).toEqual({ invoices: [], orders: [], days: [] })
    const file = await app.inject('/insights/fiscal/wrong-papers?format=csv')
    expect(file.headers['content-type']).toContain('text/csv')
    expect(file.body).toBe('file')
  })
})
