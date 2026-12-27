/** Profit and the fiscal numbers are money from top to bottom: only for a person who may see all money. */
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

describe('the money pages of Insights', () => {
  const app = Fastify()
  const mode = process.env.NEXUS_RBAC_MODE

  beforeAll(async () => {
    process.env.NEXUS_RBAC_MODE = 'enforce'
    app.addHook('onRequest', async (request) => { request.__rbacResolved = { isOwner: false, permissions: new Set(['pages.insights', 'insights.view']) } as never })
    await app.register((await import('./insights.routes.js')).default)
    await app.register((await import('./insights-tabs.routes.js')).default)
    await app.ready()
  }, 120_000)
  afterAll(async () => { process.env.NEXUS_RBAC_MODE = mode; await app.close() })

  it.each(['/insights/profit', '/insights/fiscal', '/insights/tabs/tax/wrong-papers', '/insights/tabs/tax/paper-rule'])('%s refuses a person without the money right', async (url) => {
    const answer = await app.inject(url)
    expect(answer.statusCode, answer.body).toBe(403)
  })
})
