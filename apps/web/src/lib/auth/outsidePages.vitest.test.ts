/** 🔴 Buyers and suppliers saw the names of all our pages and the search field around tracking, unsubscribe, /r and /po. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isOutsidePage } from './outsidePages'
import { isPublicPath } from './public-paths'

it('🔴 every page for people outside has no frame, and each one opens without signing in', () => {
  for (const page of ['/track', '/r', '/po/ack', '/track/ABC123', '/unsubscribed', '/r/token/positive', '/r/token/negative', '/po/ack/token', '/po/approve/token']) {
    expect(isOutsidePage(page), page).toBe(true)
    expect(isPublicPath(page), page).toBe(true)
  }
})
it('our own pages keep their menu, also when the name begins the same', () => {
  for (const page of ['/reconciliation', '/reports/business', '/tracking', '/products', '/pos', '/fulfillment/replenishment/purchase-orders', '/']) expect(isOutsidePage(page), page).toBe(false)
})
it('the frame asks this list', () => {
  const shell = readFileSync(join(__dirname, '../../components/layout/AppShell.tsx'), 'utf8')
  expect(shell).toMatch(/const outside = isOutsidePage\(pathname\)/)
  expect(shell).toMatch(/const noChrome = outside \|\| /)
})
