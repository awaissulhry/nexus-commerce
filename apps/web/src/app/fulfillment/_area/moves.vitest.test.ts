/**
 * fulfillmentMoves (ISR v2 W0-5; Outbound v2 P1 §2g rows kept): a live move's new page exists and its old folder is gone; a move not live yet still has
 * its old page; next.config.js holds every live move, plain and with the business prefix, and nothing for the others.
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { FULFILLMENT_MOVES, fulfillmentRedirects } = require('./moves.cjs') as {
  FULFILLMENT_MOVES: { source: string; destination: string; unit: string; live: boolean }[]
  fulfillmentRedirects: () => { source: string; destination: string; permanent: boolean }[]
}

const APP = join(__dirname, '..', '..')
const WEB = join(APP, '..', '..')
// A `:param` segment (a detail page's move, ST-18a) is the route folder `[param]`.
const folder = (address: string) => join(APP, ...address.split('?')[0].split('/').filter(Boolean).map((seg) => (seg.startsWith(':') ? `[${seg.slice(1)}]` : seg)))

interface NextRedirect { source: string; destination: string; permanent?: boolean }
async function configRedirects(workspaces: boolean): Promise<NextRedirect[]> {
  vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cfg = require(join(WEB, 'next.config.js')) as { redirects: () => Promise<NextRedirect[]> }
  return cfg.redirects()
}
afterAll(() => vi.unstubAllEnvs())

describe('fulfillment moves', () => {
  it('keeps the five Outbound moves of P1 §2g, first, as they are', () => {
    expect(FULFILLMENT_MOVES.slice(0, 5).map(m => `${m.source} → ${m.destination}`)).toEqual([
      '/fulfillment/carriers → /fulfillment/outbound/carriers',
      '/fulfillment/routing-rules → /fulfillment/outbound/routing',
      '/fulfillment/routing-log → /fulfillment/outbound/routing?tab=log',
      '/fulfillment/fnsku-labels → /fulfillment/outbound/fba/labels',
      '/fulfillment/stock/mcf → /fulfillment/outbound/mcf',
    ])
  })

  it('a live move has its new page and no old folder; one not live yet keeps its old page', () => {
    for (const move of FULFILLMENT_MOVES) {
      if (move.live) {
        expect([move.destination, existsSync(join(folder(move.destination), 'page.tsx'))]).toEqual([move.destination, true])
        expect([move.source, existsSync(folder(move.source))]).toEqual([move.source, false])
      } else {
        expect([move.source, existsSync(join(folder(move.source), 'page.tsx'))]).toEqual([move.source, true])
      }
    }
  })

  it('only live moves redirect, permanently', () => {
    const live = FULFILLMENT_MOVES.filter(m => m.live)
    expect(fulfillmentRedirects()).toEqual(live.map(m => ({ source: m.source, destination: m.destination, permanent: true })))
  })

  it('next.config.js holds each live move plain and under /w/:workspaceId, and no move that is not live', async () => {
    const plain = await configRedirects(false)
    const withBusiness = await configRedirects(true)
    for (const move of FULFILLMENT_MOVES) {
      const inPlain = plain.some(r => r.source === move.source && r.destination === move.destination && r.permanent)
      const inBusiness = withBusiness.some(r => r.source === `/w/:workspaceId${move.source}` && r.destination === `/w/:workspaceId${move.destination}`)
      expect([move.source, inPlain, inBusiness]).toEqual([move.source, move.live, move.live])
    }
  })
})
