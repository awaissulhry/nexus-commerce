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
const { COMMANDS, commandAllowed, pendingOrderCommand } = await import('@/components/CommandPalette')
const { filterNavByPermission, navPagePermission } = await import('@/lib/auth/nav-permissions')
const { OUTBOUND_ROOT, liveOutboundRoutes, outboundCommands, outboundRoute } = await import('../_lib/outboundRoutes')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { FULFILLMENT_MOVES } = require('../../_area/moves.cjs') as {
  FULFILLMENT_MOVES: { source: string; destination: string; live: boolean }[]
}

type Row = { label: string; href?: string; badge?: number; children?: Row[] }
const flat = (rows: Row[]): Row[] => rows.flatMap((row) => [row, ...flat(row.children ?? [])])

const nav = buildAppNav({ operations: { shipQueue: 12 }, orders: { needsYou: 7 } }, { amazon: true, ebay: true }) as Row[]
const outboundRow = () => nav.find((row) => row.label === 'Outbound')!
const pathOf = (href: string) => href.split(/[?#]/)[0]

describe('app rail — one Outbound row', () => {
  it('has no children and counts the Ship queue, not the pending orders', () => {
    expect(outboundRow().href).toBe(OUTBOUND_ROOT)
    expect(outboundRow().children).toBeUndefined()
    expect(outboundRow().badge).toBe(12)
    const none = buildAppNav({ orders: { needsYou: 7 } }, { amazon: true, ebay: true }) as Row[]
    expect(none.find((row) => row.label === 'Outbound')!.badge).toBeUndefined()
  })

  it('no other row leads into the Outbound area or to a page that moved there', () => {
    const moved = FULFILLMENT_MOVES.filter((move) => move.live).map((move) => move.source)
    const others = flat(nav).filter((row) => row !== outboundRow() && row.href)
    for (const row of others) {
      expect(pathOf(row.href!).startsWith(`${OUTBOUND_ROOT}/`), row.label).toBe(false)
      expect(moved, row.label).not.toContain(pathOf(row.href!))
    }
    expect(flat(nav).map((row) => row.label)).not.toContain('Carriers')
  })

  it('the listing push queue has no row of its own: Channels › Activity holds it, and its old address leads there', () => {
    expect(flat(nav).filter((r) => r.href?.startsWith('/channels/activity')).map((r) => r.label)).toEqual(['Activity'])
    expect(flat(nav).some((r) => r.href?.startsWith('/sync-logs'))).toBe(false)
    const moves = readFileSync(join(__dirname, '../../../channels/_lib/channelsMoves.cjs'), 'utf8')
    expect(moves).toMatch(/source: '\/sync-logs\/outbound-queue', destination: `\$\{ACTIVITY\}\?kind=push`/)
  })
})

describe('Cmd+K — the Outbound rows come from the route table', () => {
  it('one "Go to" per live row with a palette entry (plus its views\' words), nothing else into the area', () => {
    const want = outboundCommands()
    expect(want.length).toBe(liveOutboundRoutes().reduce((n, route) => n + (route.palette ? 1 : 0) + (route.morePalette?.length ?? 0), 0))
    for (const command of want) {
      expect(COMMANDS.filter((c) => c.href === command.href), command.href).toHaveLength(1)
      expect(COMMANDS.find((c) => c.href === command.href)!.id).toBe(command.id)
    }
    const area = COMMANDS.filter((c) => c.href && pathOf(c.href).startsWith(OUTBOUND_ROOT) && !c.id.startsWith('goto-outbound-'))
    expect(area.map((c) => c.id)).toEqual([])
  })

  it('no command points at an address that moved into the area', () => {
    const moved = FULFILLMENT_MOVES.filter((move) => move.live).map((move) => move.source)
    expect(COMMANDS.filter((c) => c.href && moved.includes(pathOf(c.href))).map((c) => c.id)).toEqual([])
    // MCF orders live in the Outbound menu (ov2/mcf): the old Stock goto is gone, the route table's one stays.
    expect(COMMANDS.filter((c) => c.href === '/fulfillment/stock/mcf')).toEqual([])
    // MCF is live (ov2/mcf merged): the route table's MCF orders goto exists.
    expect(outboundRoute('mcf').live).toBe(true)
  })

  it('commands follow the permissions: a Carriers goto needs carriers.manage as well as the page permission', () => {
    const carriers = COMMANDS.find((c) => c.id === 'goto-outbound-carriers')!
    expect(carriers.permission).toBe('carriers.manage')
    const all = (perm: string) => perm !== ''
    expect(commandAllowed(carriers, all)).toBe(true)
    const noCarriers = (perm: string) => perm !== 'carriers.manage'
    expect(commandAllowed(carriers, noCarriers)).toBe(false)
    expect(COMMANDS.filter((c) => commandAllowed(c, noCarriers)).map((c) => c.id)).not.toContain('goto-outbound-carriers')
    expect(commandAllowed(COMMANDS.find((c) => c.id === 'goto-outbound-shipQueue')!, noCarriers)).toBe(true)
    // The page permission alone hides every Outbound goto; a command with no page rule stays.
    const noFulfillment = (perm: string) => perm !== 'pages.fulfillment'
    expect(COMMANDS.filter((c) => c.id.startsWith('goto-outbound-') && commandAllowed(c, noFulfillment))).toEqual([])
    expect(commandAllowed({ id: 'x', label: 'x', icon: carriers.icon, group: 'Action', run: () => {} }, () => false)).toBe(true)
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
  it("every live Outbound page needs the rail row's page permission, and its goto carries the row's own permission", () => {
    const rail = navPagePermission(OUTBOUND_ROOT)
    expect(rail).toBe('pages.fulfillment')
    for (const route of liveOutboundRoutes()) {
      expect(navPagePermission(route.path), route.path).toBe(rail)
      expect(route.permission, route.path).toMatch(/^[a-z]+(\.[a-zA-Z]+)+$/)
      const goto = COMMANDS.find((c) => c.id === `goto-outbound-${route.id}`)
      if (route.palette) expect(goto?.permission, route.path).toBe(route.permission)
    }
  })

  it('without that permission the Outbound row is hidden; the old address of the push queue follows Channels', () => {
    const kept = filterNavByPermission(nav, (perm) => perm !== 'pages.fulfillment')
    expect(kept.find((row) => row.label === 'Outbound')).toBeUndefined()
    expect(navPagePermission('/sync-logs/outbound-queue')).toBe('pages.syncLogs')
  })
})
