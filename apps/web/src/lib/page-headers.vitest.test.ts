import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { pageHeaders } from './page-headers.cjs'

const policyOf = (path: string) => pageHeaders().filter((rule) => new RegExp(`^${rule.source.replace('/:path*', '(?:/.*)?')}$`).test(path)).flatMap((rule) => rule.headers.filter((h) => h.key === 'Content-Security-Policy').map((h) => h.value))

it('every page has the three lines once; the API keeps its own; the consent page may not be framed', () => {
  for (const path of ['/', '/login', '/w/a/products', '/w/a/orders/all', '/track/1', '/po/ack/x']) expect(policyOf(path)).toEqual(["script-src-attr 'none'; object-src 'none'; base-uri 'self'"])
  expect(policyOf('/backend/api/orders')).toEqual([])
  expect(policyOf('/oauth/authorize')).toEqual(["script-src-attr 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"])
})

it('next.config.js uses them', () => {
  expect(readFileSync(join(__dirname, '../../next.config.js'), 'utf8')).toContain('return pageHeaders()')
})
