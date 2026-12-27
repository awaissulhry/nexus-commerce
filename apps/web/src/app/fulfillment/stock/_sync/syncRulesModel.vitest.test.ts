import { describe, expect, it } from 'vitest'
import {
  accountChoices, actorWords, listingsInScope, ownListWords, policyConfirmWords, policyDialogWords, policyLastChange, policyMarketChoices,
  policyTableRows, routeSaveWords, routeTokens, sameRoutes, sellsFromRows, sortLocations,
} from './syncRulesModel'
import type { Row, SyncAuditRow, SyncLocation, SyncPolicy } from './syncModel'

const row = (o: Partial<Row>): Row => ({ lane: 'LISTING', sku: 'A', productId: 'p', channel: 'AMAZON', marketplace: 'IT', mode: 'FOLLOW', intendedQty: 1, liveQty: 1, buffer: 0, routedLocations: [], ...o })
const pol = (o: Partial<SyncPolicy>): SyncPolicy => ({ channel: 'ETSY', marketplace: '*', pushesPaused: false, newListingDefaultMode: 'FOLLOW', ...o })

describe('Routes & policies (ST-14, S16)', () => {
  it('one default row per channel without a channel-wide policy, then every policy, channel by channel', () => {
    const t = policyTableRows([pol({ channel: 'ETSY', pushesPaused: true }), pol({ channel: 'EBAY', marketplace: 'DE' }), pol({ channel: 'EBAY', channelConnectionId: 'acc' })])
    expect(t.map((p) => `${p.channel}:${p.marketplace}${p.channelConnectionId ? '@' : ''}${p.isDefault ? ' default' : ''}`)).toEqual([
      'AMAZON:* default', 'EBAY:* default', 'EBAY:*@', 'EBAY:DE', 'SHOPIFY:* default', 'ETSY:*',
    ])
  })

  it('a hold says in plain words what stops, and adds the board’s three points', () => {
    const w = policyDialogWords({ channel: 'AMAZON', marketplace: 'GB', patch: { pushesPaused: true }, isNew: true, listings: 14 })
    expect(w.title).toBe('Hold stock sync of Amazon GB?')
    expect(w.subtitle).toBe('New policy · 1 market · all accounts')
    expect(w.sentences[0]).toBe(policyConfirmWords('AMAZON', 'GB', { pushesPaused: true }).description)
    expect(w.sentences[0]).toBe('Nexus sends no stock number to Amazon GB until you release it. Buyers keep seeing the numbers of now.')
    // No code words in a question a person has to answer.
    for (const patch of [{ pushesPaused: true }, { pushesPaused: false }, { newListingDefaultMode: 'PAUSED' as const }, { newListingDefaultMode: 'FOLLOW' as const }]) {
      expect(policyConfirmWords('AMAZON', '*', patch).description).not.toMatch(/KILL|AMAZON|recascade|pool|dark/)
    }
    expect(w.sentences[1]).toBe('It covers 14 listings now.')
    expect(w.points).toHaveLength(3)
    expect(w.confirmLabel).toBe('Hold Amazon GB')
    expect(w.tone).toBe('warning')
    const both = policyDialogWords({ channel: 'ETSY', marketplace: '*', patch: { pushesPaused: true, newListingDefaultMode: 'PAUSED' } })
    expect(both.sentences).toHaveLength(2)
    expect(policyDialogWords({ channel: 'EBAY', marketplace: '*', channelConnectionId: 'a', accountName: 'DE outlet', patch: { pushesPaused: false } }))
      .toMatchObject({ title: 'Release stock sync of eBay (all markets) · DE outlet?', confirmLabel: 'Release eBay', tone: 'primary' })
  })

  it('the last change comes from History (held … by … · why), else the row’s date', () => {
    const audit: SyncAuditRow[] = [{ id: '1', createdAt: '2026-12-09T17:02:00Z', actor: 'sara@x.it', scopeType: 'POLICY', scopeName: 'ETSY:*', field: 'pushesPaused', after: { pushesPaused: true }, reason: 'photos being redone' }]
    const day = (iso: string) => iso.slice(0, 10)
    const [etsy] = policyTableRows([pol({ pushesPaused: true })]).filter((p) => p.channel === 'ETSY')
    expect(policyLastChange(etsy!, audit, day)).toBe('held 2026-12-09 by sara · “photos being redone”')
    expect(policyLastChange({ ...etsy!, channel: 'EBAY', updatedAt: '2026-10-02T00:00:00Z' }, audit, day)).toBe('set 2026-10-02')
    expect(policyLastChange({ ...etsy!, isDefault: true }, audit, day)).toBe('default — no policy')
    expect(actorWords('excel:sara@x.it')).toBe('Excel · sara')
    expect(actorWords('system:end-times')).toBe('system:end-times')
  })

  it('markets: All + the channel’s markets (Etsy all only); accounts: All + the channel’s', () => {
    const rows = [row({ marketplace: 'GB' }), row({ marketplace: 'IT' }), row({ channel: 'SHOPIFY', marketplace: 'GLOBAL' })]
    expect(policyMarketChoices('AMAZON', rows).map((o) => o.value)).toEqual(['*', 'IT', 'DE', 'FR', 'ES', 'GB'])
    expect(policyMarketChoices('ETSY', rows).map((o) => o.value)).toEqual(['*'])
    expect(accountChoices([{ id: 'a', channel: 'EBAY', accountLabel: 'DE outlet' }, { id: 'b', channel: 'AMAZON' }], 'EBAY')).toEqual([{ value: '', label: 'All accounts' }, { value: 'a', label: 'DE outlet' }])
  })

  it('counts the listings a policy covers (no FBA, no shared variants)', () => {
    const rows = [row({}), row({ marketplace: 'DE' }), row({ mode: 'FBA' }), row({ lane: 'SHARED', channel: 'EBAY' }), row({ channelConnectionId: 'x' })]
    expect(listingsInScope(rows, 'AMAZON', '*')).toBe(3)
    expect(listingsInScope(rows, 'AMAZON', 'IT')).toBe(2)
    expect(listingsInScope(rows, 'AMAZON', '*', 'x')).toBe(1)
  })

  it('Sells from: Amazon EU is one row for the group; markets without a list read the routes', () => {
    const sells = [{ channel: 'AMAZON', marketplace: 'IT', sourceLocationCodes: ['IT-MAIN', 'IT-RICCIONE'] }, { channel: 'AMAZON', marketplace: 'DE', sourceLocationCodes: ['IT-MAIN', 'IT-RICCIONE'] }, { channel: 'EBAY', marketplace: 'IT', sourceLocationCodes: ['IT-MAIN'] }]
    const out = sellsFromRows(sells, [row({ marketplace: 'GB' }), row({ marketplace: 'FR' }), row({ channel: 'SHOPIFY', marketplace: 'GLOBAL' }), row({ marketplace: 'ES', mode: 'FBA' })])
    expect(out.map((r) => [r.label, r.marketplace, r.codes.join('+'), r.groupMarkets.join(' ')])).toEqual([
      ['Amazon EU', 'EU', 'IT-MAIN+IT-RICCIONE', 'DE FR IT'],
      ['eBay IT', 'IT', 'IT-MAIN', ''],
      ['Amazon GB', 'GB', '', ''],
      ['Shopify', 'GLOBAL', '', ''],
    ])
    expect(ownListWords(sells)).toBe('Amazon DE IT · eBay IT')
  })

  it('routes: tokens as the server reads them, the old confirm words, warehouses first', () => {
    expect(routeTokens(' amazon:it, EBAY ,, ')).toEqual(['AMAZON:IT', 'EBAY'])
    // Save without a change sent the number of every product in the warehouse again.
    expect([sameRoutes('ebay, AMAZON:IT', ['AMAZON:IT', 'EBAY']), sameRoutes('', []), sameRoutes('', ['EBAY']), sameRoutes('EBAY', [])]).toEqual([true, true, false, false])
    expect(routeSaveWords('IT-RICCIONE', ['AMAZON:IT', 'EBAY'])).toBe('The stock of IT-RICCIONE counts only for Amazon IT, eBay. The numbers of every product stocked here are sent again now.')
    expect(routeSaveWords('IT-MAIN', [])).toBe('The stock of IT-MAIN counts for every channel again. The numbers of every product stocked here are sent again now.')
    const loc = (code: string, type: string): SyncLocation => ({ code, name: code, type, isActive: true, syncRoutes: [], servesMarketplaces: [], stockUnits: 0 })
    expect(sortLocations([loc('FBA-EU', 'AMAZON_FBA'), loc('IT-RICCIONE', 'WAREHOUSE'), loc('IT-MAIN', 'WAREHOUSE')]).map((l) => l.code)).toEqual(['IT-MAIN', 'IT-RICCIONE', 'FBA-EU'])
  })
})
