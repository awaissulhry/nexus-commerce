/**
 * Outbound v2 — the app rail, Cmd+K and the nav permissions agree with the Outbound route table (U19 ov2/rail-nav).
 * The area's own menu holds its pages: the rail keeps one Outbound row (badge = the Ship queue count), Cmd+K has one
 * "Go to" per live row from the table (no second list), an order found by Cmd+K opens `?order=`, and the rail row is
 * gated by the same page permission as the pages it leads to.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }))

const { buildAppNav } = await import('@/app/_shared/app-nav')
const { COMMANDS, pendingOrderCommand } = await import('@/components/CommandPalette')
const { filterNavByPermission, navPagePermission } = await import('@/lib/auth/nav-permissions')
const { OUTBOUND_ROOT, liveOutboundRoutes, outboundCommands } = await import('../_lib/outboundRoutes')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { OUTBOUND_MOVES } = require('../_lib/outboundMoves.cjs') as {
  OUTBOUND_MOVES: { source: string; destination: string; live: boolean }[]
}

type Row = { label: string; href?: string; badge?: number; children?: Row[] }
const flat = (rows: Row[]): Row[] => rows.flatMap((row) => [row, ...flat(row.children ?? [])])

const nav = buildAppNav({ operations: { pendingOrders: 7, shipQueue: 12 } }, { amazon: true, ebay: true }) as Row[]
const outboundRow = () => nav.find((row) => row.label === 'Outbound')!
const pathOf = (href: string) => href.split(/[?#]/)[0]

describe('app rail — one Outbound row', () => {
  it('has no children and counts the Ship queue, not the pending orders', () => {
    expect(outboundRow().href).toBe(OUTBOUND_ROOT)
    expect(outboundRow().children).toBeUndefined()
    expect(outboundRow().badge).toBe(12)
    const none = buildAppNav({ operations: { pendingOrders: 7 } }, { amazon: true, ebay: true }) as Row[]
    expect(none.find((row) => row.label === 'Outbound')!.badge).toBeUndefined()
  })

  it('no other row leads into the Outbound area or to a page that moved there', () => {
    const moved = OUTBOUND_MOVES.filter((move) => move.live).map((move) => move.source)
    const others = flat(nav).filter((row) => row !== outboundRow() && row.href)
    for (const row of others) {
      expect(pathOf(row.href!).startsWith(`${OUTBOUND_ROOT}/`), row.label).toBe(false)
      expect(moved, row.label).not.toContain(pathOf(row.href!))
    }
    expect(flat(nav).map((row) => row.label)).not.toContain('Carriers')
  })

  it('the listing push queue row uses the words of its page title', () => {
    const row = flat(nav).find((r) => r.href === '/sync-logs/outbound-queue')!
    const page = readFileSync(join(__dirname, '../../../sync-logs/outbound-queue/page.tsx'), 'utf8')
    expect(page).toContain(`title="${row.label}"`)
  })
})

describe('Cmd+K — the Outbound rows come from the route table', () => {
  it('one "Go to" per live row with a palette entry, nothing else into the area', () => {
    const want = outboundCommands()
    expect(want.length).toBe(liveOutboundRoutes().filter((route) => route.palette).length)
    for (const command of want) {
      expect(COMMANDS.filter((c) => c.href === command.href), command.href).toHaveLength(1)
      expect(COMMANDS.find((c) => c.href === command.href)!.id).toBe(command.id)
    }
    const area = COMMANDS.filter((c) => c.href && pathOf(c.href).startsWith(OUTBOUND_ROOT) && !c.id.startsWith('goto-outbound-'))
    expect(area.map((c) => c.id)).toEqual([])
  })

  it('no command points at an address that moved into the area', () => {
    const moved = OUTBOUND_MOVES.filter((move) => move.live).map((move) => move.source)
    expect(COMMANDS.filter((c) => c.href && moved.includes(pathOf(c.href))).map((c) => c.id)).toEqual([])
    // MCF orders live in the Outbound menu (ov2/mcf): the old Stock goto is gone, the route table's one stays.
    expect(COMMANDS.filter((c) => c.href === '/fulfillment/stock/mcf')).toEqual([])
  })

  it('an order the search finds opens the Ship queue with its popup (?order=)', () => {
    const command = pendingOrderCommand({
      id: 'ord_1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1', customerName: 'Rossi',
      urgency: 'TODAY', shipByDate: null, totalPrice: 10, currencyCode: 'EUR',
    })
    expect(command.href).toBe('/fulfillment/outbound?order=ord_1')
    expect(command.label).toBe('402-1 · Rossi')
    expect(command.group).toBe('Pending orders')
  })
})

describe('nav permissions — the rail row is gated like its pages', () => {
  it('every live Outbound page needs the same page permission as the rail row', () => {
    const rail = navPagePermission(OUTBOUND_ROOT)
    expect(rail).toBe('pages.fulfillment')
    for (const route of liveOutboundRoutes()) expect(navPagePermission(route.path), route.path).toBe(rail)
  })

  it('without that permission the Outbound row is hidden; the push queue follows Sync Logs', () => {
    const kept = filterNavByPermission(nav, (perm) => perm !== 'pages.fulfillment')
    expect(kept.find((row) => row.label === 'Outbound')).toBeUndefined()
    expect(navPagePermission('/sync-logs/outbound-queue')).toBe('pages.syncLogs')
  })
})
