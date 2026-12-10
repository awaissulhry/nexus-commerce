/**
 * Outbound v2 moves (P1 §2g): a live move's new page exists and its old folder is gone; a move not live yet still has
 * its old page; next.config.js holds every live move, plain and with the business prefix, and nothing for the others.
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { OUTBOUND_MOVES, outboundRedirects } = require('./outboundMoves.cjs') as {
  OUTBOUND_MOVES: { source: string; destination: string; unit: string; live: boolean }[]
  outboundRedirects: () => { source: string; destination: string; permanent: boolean }[]
}

const APP = join(__dirname, '..', '..', '..')
const WEB = join(APP, '..', '..')
const folder = (address: string) => join(APP, ...address.split('?')[0].split('/').filter(Boolean))

interface NextRedirect { source: string; destination: string; permanent?: boolean }
async function configRedirects(workspaces: boolean): Promise<NextRedirect[]> {
  vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cfg = require(join(WEB, 'next.config.js')) as { redirects: () => Promise<NextRedirect[]> }
  return cfg.redirects()
}
afterAll(() => vi.unstubAllEnvs())

describe('outbound moves', () => {
  it('lists the five moves of P1 §2g', () => {
    expect(OUTBOUND_MOVES.map(m => `${m.source} → ${m.destination}`)).toEqual([
      '/fulfillment/carriers → /fulfillment/outbound/carriers',
      '/fulfillment/routing-rules → /fulfillment/outbound/routing',
      '/fulfillment/routing-log → /fulfillment/outbound/routing?tab=log',
      '/fulfillment/fnsku-labels → /fulfillment/outbound/fba/labels',
      '/fulfillment/stock/mcf → /fulfillment/outbound/mcf',
    ])
  })

  it('a live move has its new page and no old folder; one not live yet keeps its old page', () => {
    for (const move of OUTBOUND_MOVES) {
      if (move.live) {
        expect([move.destination, existsSync(join(folder(move.destination), 'page.tsx'))]).toEqual([move.destination, true])
        expect([move.source, existsSync(folder(move.source))]).toEqual([move.source, false])
      } else {
        expect([move.source, existsSync(join(folder(move.source), 'page.tsx'))]).toEqual([move.source, true])
      }
    }
  })

  it('only live moves redirect, permanently', () => {
    const live = OUTBOUND_MOVES.filter(m => m.live)
    expect(outboundRedirects()).toEqual(live.map(m => ({ source: m.source, destination: m.destination, permanent: true })))
  })

  it('next.config.js holds each live move plain and under /w/:workspaceId, and no move that is not live', async () => {
    const plain = await configRedirects(false)
    const withBusiness = await configRedirects(true)
    for (const move of OUTBOUND_MOVES) {
      const inPlain = plain.some(r => r.source === move.source && r.destination === move.destination && r.permanent)
      const inBusiness = withBusiness.some(r => r.source === `/w/:workspaceId${move.source}` && r.destination === `/w/:workspaceId${move.destination}`)
      expect([move.source, inPlain, inBusiness]).toEqual([move.source, move.live, move.live])
    }
  })
})
