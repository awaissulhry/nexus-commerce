import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }))
import { paletteFound, PALETTE_GROUPS, type PaletteGroup } from './paletteSearch'

const { COMMANDS, PAGE_COMMANDS } = await import('./CommandPalette')
const line = (label: string, group: PaletteGroup, keywords?: string) => ({ label, group, keywords })
const shown = (typed: string, hits: Array<ReturnType<typeof line>> = []) => paletteFound<{ label: string; keywords?: string; group: PaletteGroup }>([...PAGE_COMMANDS, ...COMMANDS], hits, typed).flat.map((c) => c.label)

describe('the search window', () => {
  it('shows every hit of the server, also when its line does not hold the typed words', () => {
    const hits = [line('407-1 · Rossi · 1Z9', 'Shipments'), line('EB-22 · Weber', 'Pending orders')]
    expect(shown('buyer@example.test', hits)).toEqual(['EB-22 · Weber', '407-1 · Rossi · 1Z9'])
  })
  it('draws every command, whatever its group', () => {
    const all = [...PAGE_COMMANDS, ...COMMANDS]
    expect(shown('')).toHaveLength(all.length)
    expect(shown('calendar').some((label) => /calendar/i.test(label))).toBe(true)
    expect(shown('new purchase order')).toContain('New purchase order')
  })
  it('finds the words in any order, and nothing for words that stand nowhere', () => {
    expect(shown('product create')).toContain('Create new product')
    expect(shown('zzz-nothing')).toEqual([])
  })
  it('a name of the old menu leads to the page of today', () => {
    // "Inbox", "Organize" and "Gap analysis" found nothing; "Drafts" found the drafts of messages and of purchase orders, not the products.
    const lead = (typed: string) => paletteFound(COMMANDS, [], typed).flat.map((c) => c.href)
    for (const [typed, page] of [
      ['inbox', '/messages'], ['organize', '/catalog/organize'], ['gap analysis', '/listings?view=missing'], ['drafts', '/products?view=unfinished'], ['bulk operations', '/bulk-operations'],
      ['amazon italy', '/listings'], ['profit & cost', '/insights/profit'], ['listing push queue', '/channels/activity'], ['ads console', '/marketing/ads/dashboard'], ['images', '/marketing/content'], ['invoices', '/insights/tax'],
    ]) expect(lead(typed), typed).toContain(page)
    expect(lead('drafts')[0]).toBe('/products?view=unfinished')
    expect(lead('inbox')[0]).toBe('/messages')
  })
  it('a plural finds the word without its s, only when nothing holds the plural itself', () => {
    expect(shown('refunds').length).toBeGreaterThan(0)
    expect(shown('returns', [])).toEqual(paletteFound([...PAGE_COMMANDS, ...COMMANDS].filter((c) => /returns/i.test(`${c.label} ${c.keywords ?? ''}`)), [], '').flat.map((c) => c.label))
  })
  it('the arrows follow the order on the screen', () => {
    const { groups, flat } = paletteFound([line('b', 'System'), line('a', 'Navigation')], [line('c', 'Products')], '')
    expect(groups.map((part) => part.group)).toEqual(['Products', 'Navigation', 'System'])
    expect(flat.map((one) => one.label)).toEqual(['c', 'a', 'b'])
    expect(new Set(PALETTE_GROUPS).size).toBe(PALETTE_GROUPS.length)
  })
})

it('a key of the keyboard goes to one page: g and one letter, no letter twice', () => {
  const keys = COMMANDS.flatMap((c) => (c.chord ? [c.chord] : []))
  expect(keys.filter((key) => !/^g [a-z]$/.test(key))).toEqual([])
  expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([])
})
