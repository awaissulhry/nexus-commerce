/**
 * The buyer's tracking page asks `/api/public/track/<number>`. The server listened at `/api/api/public/track/…` (the route
 * named "/api" itself and got the prefix again), so every buyer read "tracking not available" (2026-12-24).
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { PUBLIC, permissionForRoute } from './permissions-manifest.js'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

it('the page, the route, the open door and the business of the link name one address', () => {
  // The page is read on the web's server: `readPublic` puts `/api` in front (apps/web/src/app/_outside/server.ts).
  expect(read('../../../../web/src/app/track/[trackingNumber]/page.tsx')).toContain('readPublic<Answer>(`/public/track/${')
  expect(read('../../../../web/src/app/_outside/server.ts')).toContain('}/api${path}`')
  expect(read('../../index.ts')).toContain("app.register(fulfillmentRoutes, { prefix: '/api' })")
  expect(read('../../routes/fulfillment.routes.ts')).toContain("fastify.get('/public/track/:trackingNumber'")
  expect(read('../workspace-hook.ts')).toContain("path.startsWith('/api/public/track/')")
  expect(permissionForRoute('GET', '/api/public/track/:trackingNumber')).toBe(PUBLIC)
})
it('opens nothing else', () => {
  expect(permissionForRoute('POST', '/api/public/track/:trackingNumber')).not.toBe(PUBLIC)
  expect(permissionForRoute('GET', '/api/public/orders')).not.toBe(PUBLIC)
})
it('no route names the prefix twice', () => {
  expect(read('../../routes/fulfillment.routes.ts')).not.toMatch(/fastify\.\w+\('\/api\//)
})
