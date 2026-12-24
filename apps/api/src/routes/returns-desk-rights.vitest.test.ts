/**
 * Who may press what on the Returns pages: every address of routes/returns-desk.routes.ts has its right, an address that pays has the
 * right to refund, and a press that moves money or goods keeps its key. A new address without a line here fails.
 */
import { describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'

vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: {}, channelSyncQueue: {}, redis: { connection: null } }))
const { FEATURES: F } = await import('@nexus/shared/permissions')
const { permissionForRoute } = await import('../lib/auth/permissions-manifest.js')
const { COMMAND_SCOPE_ROUTES } = await import('../lib/command-idempotency.js')

async function addresses(): Promise<Array<{ method: string; url: string }>> {
  const app = Fastify()
  const out: Array<{ method: string; url: string }> = []
  app.addHook('onRoute', (route) => { for (const method of [route.method].flat()) if (method !== 'HEAD' && method !== 'OPTIONS') out.push({ method: String(method), url: route.url }) })
  await app.register((await import('./returns-desk.routes.js')).default, { prefix: '/api' })
  await app.ready()
  await app.close()
  return out
}
vi.setConfig({ testTimeout: 60_000 })
const PAYS = ['/:id/pay', '/:id/paid', '/:id/compare/close', '/:id/compare/again', '/bulk/pay']
const READS = ['/:id/pay-question', '/rules/try']

describe('the rights of the Returns pages', () => {
  it('🔴 reads need returns.view, money orders.refund, files the right to export, all else returns.process', async () => {
    const all = await addresses()
    expect(all.length).toBeGreaterThan(55)
    for (const { method, url } of all) {
      const path = url.replace('/api/returns/desk', '')
      const wanted = path.endsWith('/export.csv') ? F.fulfillmentExport : url.startsWith('/api/returns/views') || method === 'GET' || READS.includes(path) ? F.returnsView : PAYS.includes(path) ? F.ordersRefund : F.returnsProcess
      expect(permissionForRoute(method, url), `${method} ${url}`).toBe(wanted)
    }
  })
  it('🔴 what moves money, goods or a buyer runs once for one press', () => {
    const kept = (path: string) => COMMAND_SCOPE_ROUTES.includes(`/api/returns/desk${path}`)
    for (const path of ['/:id/pay', '/:id/paid', '/:id/compare/again', '/:id/check', '/:id/approve', '/:id/decline', '/:id/swap', '/from-order', '/parcel', '/bulk/pay', '/bulk/approve', '/bulk/decline', '/bulk/here']) expect(kept(path), path).toBe(true)
  })
  it('🔴 a claim, a rule or a note is no payment: a person without the right to refund can work', () => {
    expect([permissionForRoute('POST', '/api/returns/desk/claims/:id'), permissionForRoute('PUT', '/api/returns/desk/rules/cell'), permissionForRoute('DELETE', '/api/returns/desk/:id/notes/:noteId')]).toEqual([F.returnsProcess, F.returnsProcess, F.returnsProcess])
  })
})
