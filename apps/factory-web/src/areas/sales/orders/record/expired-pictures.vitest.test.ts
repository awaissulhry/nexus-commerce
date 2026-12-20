import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../lib/record-thread/parts/testing'
import { order as demoOrder } from '../_demo/fixtures'
import type { Order } from '../api'
import type { OrderRecordModel } from './record-model'
import { MakeToSection } from './view/production/MakeToSection'

/**
 * PR-14 (video OFF-08 "Inside one order", fix 1; film pin 3231b090ce): the Production tab's "What we make it to" drew the lines'
 * design pictures broken — `GET /api/local-files?token=…` 403 five times. The order read signs each line picture's address for 60
 * seconds; the tab was opened 68 s after the order was read and drew the same, dead address. The part must never draw an address
 * that has expired: it asks a fresh one (lib/store-address) and draws the shirt meanwhile.
 */

/** A local store address as the API signs it (adapters/local-files/local.ts): the grant in base64url JSON, then a signature. */
const localAddress = (key: string, expiresAt: number): string => {
  const grant = { m: 'GET', k: key, x: expiresAt, t: 'image/jpeg', d: 'inline; filename="Seed JKT-01 black.jpg"' }
  return `/api/local-files?token=${Buffer.from(JSON.stringify(grant)).toString('base64url')}.c2lnbmF0dXJl`
}

const minute = 60_000
const DEAD = localAddress('t/tenant/2026/dead-picture', Date.now() - minute)
const LIVE = localAddress('t/tenant/2026/live-picture', Date.now() + minute)

function orderWith(addresses: readonly string[]): Order {
  const base = demoOrder('IN_PRODUCTION')
  let at = 0
  const lines = base.lines.map((line) => (line.kind === 'FEE' ? line : { ...line, picture: { fileId: `00000000-0000-4000-8000-00000000000${at}`, contentType: 'image/jpeg', small: { url: addresses[at++ % addresses.length]!, expiresAt: new Date().toISOString() } } }))
  return { ...base, lines }
}

/** The flow face's Production section (the real page's face), with no design page: each line's own picture. */
const model = { can: {}, flow: { design: { state: null } }, prefix: '/w/demo', mockupPages: null } as unknown as OrderRecordModel

describe('PR-14 (OFF-08 fix 1): Production › What we make it to never draws an expired picture address', () => {
  it('a line picture whose address expired before the tab was opened is not asked of the store (no 403, no broken picture): the shirt stands in', () => {
    const html = render(createElement(MakeToSection, { order: orderWith([DEAD]), model }))
    expect(html).toContain('fw-mkv-lines')
    expect(html).not.toContain(DEAD.slice('/api/local-files?token='.length))
    expect(html).not.toMatch(/<img[^>]+local-files/)
  })

  it('a line picture whose address still lives is drawn as given', () => {
    const html = render(createElement(MakeToSection, { order: orderWith([LIVE]), model }))
    expect(html).toContain(`src="${LIVE}"`)
  })
})
