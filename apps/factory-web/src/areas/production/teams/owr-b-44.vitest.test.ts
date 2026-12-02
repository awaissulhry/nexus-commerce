import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { LOCALES } from '../../../lib/i18n/locales'
import { getOrderSite, getTeamsBoard } from './api'
import { boardSiteOf } from './use-give'

/**
 * owr-b-44 (S5's look16 (3), given to BASE by the lead): "Give to a team…" with "All sites" in the top bar read no teams — the board
 * was asked with no site (GET /production/teams/board requires `siteId`: factory-api order-teams/contract.ts teamsBoardContract).
 * owr-s3-26 (#2553) reads the ORDER's site; an order that names no site yet still asked with none. Now the board is never asked without
 * a site: the order's, else the person's ONE site, else the window says to choose a site in the top bar (never "could not be read").
 */

/** A fake API: the order (its site, or none) and the board, which refuses a read with no site as the contract does. */
function apiFor(orderSite: string | null) {
  const asked: string[] = []
  const api = {
    get: (path: string, options?: { query?: Record<string, string>; schema?: { parse: (value: unknown) => unknown } }) => {
      asked.push(options?.query?.siteId ? `${path}?siteId=${options.query.siteId}` : path)
      if (path.startsWith('/sales/orders/')) {
        const answer = { order: { chain: { workOrders: orderSite ? [{ siteId: orderSite }] : [] }, lines: [{ siteId: null }] } }
        return Promise.resolve(options?.schema ? options.schema.parse(answer) : answer)
      }
      if (path === '/production/teams/board') return options?.query?.siteId ? Promise.resolve({ columns: [], teams: [] }) : Promise.reject(new Error('400 querystring/siteId Required'))
      return Promise.reject(new Error(`unexpected ${path}`))
    },
  } as unknown as ApiClient
  return { api, asked }
}

/** Give › open, as use-give's load reads the board when the page holds none and the top bar says "All sites". */
async function pressGive(orderSite: string | null, sites: readonly string[]): Promise<{ readonly asked: readonly string[]; readonly noSite: boolean }> {
  const { api, asked } = apiFor(orderSite)
  const site = boardSiteOf(await getOrderSite(api, 'order-1'), sites)
  if (site === null) return { asked, noSite: true }
  await getTeamsBoard(api, site)
  return { asked, noSite: false }
}

describe('owr-b-44 (3): Give to a team… with "All sites"', () => {
  it('the order\'s site → its board', async () => {
    const pressed = await pressGive('site-a1', ['site-a1', 'site-b1'])
    expect(pressed).toEqual({ asked: ['/sales/orders/order-1', '/production/teams/board?siteId=site-a1'], noSite: false })
  })

  it('an order with no site yet and ONE site of the person → that site\'s board', async () => {
    const pressed = await pressGive(null, ['site-a1'])
    expect(pressed.asked).toContain('/production/teams/board?siteId=site-a1')
    expect(pressed.noSite).toBe(false)
  })

  it('an order with no site yet and several sites → NO board asked without a site; the window says to choose a site', async () => {
    const pressed = await pressGive(null, ['site-a1', 'site-b1'])
    expect(pressed).toEqual({ asked: ['/sales/orders/order-1'], noSite: true })
  })

  it('the hook and the order part do exactly that; the window says it in both languages', () => {
    const hook = readFileSync(fileURLToPath(new URL('./use-give.ts', import.meta.url)), 'utf8')
    expect(hook).toContain('.then((siteId) => boardSiteOf(siteId, latest.current.sites))')
    expect(hook).toContain('if (siteId === null) return id === readId.current && setState((current) => ({ ...current, board: null, boardFailed: false, noSite: true }))')
    expect(hook.match(/getTeamsBoard\(api, /g)?.length).toBe(1)
    const part = readFileSync(fileURLToPath(new URL('./parts/OrderTeamPart.tsx', import.meta.url)), 'utf8')
    expect(part).toContain('sites: scope.sites.map((site) => site.id)')
    const view = readFileSync(fileURLToPath(new URL('./view/GiveTeamsWindow.tsx', import.meta.url)), 'utf8')
    expect(view).toContain("{model.noSite ? (\n          <p className=\"fw-tm-quiet\">{t('give.noSite')}</p>")
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['order-teams'])['order-teams'] ?? {})
      expect(t('give.noSite'), locale).not.toBe('give.noSite')
    }
  })
})
