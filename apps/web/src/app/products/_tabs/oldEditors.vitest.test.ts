/** The addresses of the three old editors lead to the same product, market and account; nothing in the web links to them or still draws them. */
import { describe, expect, it, vi } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseBulkOpsQuery } from '../../bulk-operations/_page/bulkOpsQuery'
import { STUDIO_TABS } from '../[id]/edit/_studio/types'
import { filePageGoesTo, wizardGoesTo } from './oldEditors'

// The address of the business counts only where businesses are switched on; it is read when the module loads.
const went = vi.hoisted(() => { process.env.NEXT_PUBLIC_WORKSPACES_ENABLED = '1'; return { to: '', business: null as string | null } })
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'x-nexus-page-workspace' ? went.business : null) }) }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { went.to = to } }))
const APP = join(__dirname, '..', '..'), SRC = join(APP, '..'), WEB = join(SRC, '..')
const query = (address: string) => new URL(address, 'https://x.test').searchParams

describe('the old editors', () => {
  it('🔴 the wizard leads to the studio of the same product, listing and account', () => {
    expect(wizardGoesTo('p/1', { channel: 'amazon', marketplace: 'de', accountId: 'acc 1', aliasKey: 'al1', listingId: 'l1', wizard: 'w' })).toBe('/products/p%2F1/edit/studio?scope=AMAZON&market=DE&account=acc+1&listing=al1')
    expect(wizardGoesTo('p1', { channel: 'EBAY', marketplace: 'IT', aliasKey: '' })).toBe('/products/p1/edit/studio?scope=EBAY&market=IT')
    expect(wizardGoesTo('p1', {})).toBe('/products/p1/edit/studio')
    // A listing without its account, a market without its channel and a code that is none are left out: the studio would open the wrong one.
    expect(wizardGoesTo('p1', { channel: 'EBAY', marketplace: 'IT', aliasKey: 'al1' })).toBe('/products/p1/edit/studio?scope=EBAY&market=IT')
    expect([wizardGoesTo('p1', { marketplace: 'IT' }), wizardGoesTo('p1', { channel: '../x', marketplace: 'IT' })]).toEqual(Array(2).fill('/products/p1/edit/studio'))
  })
  it('🔴 a step that is a tab of the studio opens that tab', () => {
    const tabs = ['5', '7', '4', '9', 'x'].map((step) => query(wizardGoesTo('p1', { channel: 'AMAZON', marketplace: 'IT', step })).get('tab'))
    expect(tabs).toEqual(['variants', 'images', null, null, null])
    for (const tab of tabs) if (tab) expect(STUDIO_TABS).toContain(tab)
  })
  it('🔴 a file page leads to the family in the studio, or to the same market in Bulk operations', () => {
    expect(filePageGoesTo('AMAZON', { marketplace: 'de', productType: 'COAT', familyId: 'f1' })).toBe('/products/f1/edit/studio?scope=AMAZON&market=DE')
    expect(filePageGoesTo('EBAY', { familyId: 'f1' })).toBe('/products/f1/edit/studio?scope=EBAY&market=IT')
    for (const [channel, search, market] of [['AMAZON', { marketplace: 'FR' }, 'FR'], ['EBAY', {}, 'IT']] as const) expect(parseBulkOpsQuery(query(filePageGoesTo(channel, search))).scope).toEqual({ kind: 'channel', channel, market, accountId: null })
  })
  it('🔴 the three pages only send on', async () => {
    const pages = [['../[id]/list-wizard/page', { params: Promise.resolve({ id: 'p1' }), searchParams: Promise.resolve({ channel: 'EBAY', marketplace: 'IT' }) }], ['../amazon-flat-file/page', { searchParams: Promise.resolve({ familyId: 'f1' }) }], ['../ebay-flat-file/page', { searchParams: Promise.resolve({}) }]] as const, to: string[] = []
    for (const [path, props] of pages) { await ((await import(/* @vite-ignore */ path)).default as (p: unknown) => Promise<void>)(props); to.push(went.to) }
    const plain = ['/products/p1/edit/studio?scope=EBAY&market=IT', '/products/f1/edit/studio?scope=AMAZON&market=IT', '/bulk-operations?scope=EBAY%3AIT']
    expect(to).toEqual(plain)
    // An address that names a business stays in it: without this a bookmark ended at the list of businesses.
    went.business = 'business-1'; to.length = 0
    for (const [path, props] of pages) { await ((await import(/* @vite-ignore */ path)).default as (p: unknown) => Promise<void>)(props); to.push(went.to) }
    went.business = null
    expect(to).toEqual(plain.map((address) => `/w/business-1${address}`))
    for (const folder of ['[id]/list-wizard', 'amazon-flat-file', 'ebay-flat-file']) expect([folder, readdirSync(join(__dirname, '..', folder))]).toEqual([folder, ['page.tsx']])
    expect(existsSync(join(APP, 'bulk-operations', 'page.tsx')) && existsSync(join(APP, 'products', '[id]', 'edit', 'studio', 'page.tsx'))).toBe(true)
  })
  it('🔴 nothing in the web links to them, or loads what is gone', () => {
    const found: string[] = []
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (/\.(tsx?|cjs)$/.test(name) && !/vitest/.test(name)) { const text = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); if (/products\/(?:amazon|ebay)-flat-file|\/list-wizard|components\/flat-file/.test(text)) found.push(path.slice(SRC.length + 1)) } } }
    walk(SRC)
    expect(found).toEqual([])
    for (const file of ['src/lib/i18n/messages/en.json', 'src/lib/i18n/messages/it.json']) expect([file, /list-wizard|flat-file/.test(readFileSync(join(WEB, file), 'utf8'))]).toEqual([file, false])
  })
})
