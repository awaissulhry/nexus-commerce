/**
 * SCT.1/SCT.2 — every control on Sync Control must explain itself, and the
 * page-size ladder must reach 500.
 *
 * These buttons move live marketplace quantity (Zero & Pin makes a listing
 * unbuyable in seconds), so an unlabelled one is a real hazard, not a polish
 * gap. The static assertions are a ratchet: adding a bulk action without help
 * text, or rendering it outside a <Tip>, fails here instead of on the page.
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ACTION_HELP, BULK_ACTIONS, COLUMN_HELP, CONTROL_HELP, INACTIVE_ROW, MODE_HELP, MODE_LABEL, actionCounts, actionLabel } from './sync-control-shared'
import { ROW_NOT_TICKABLE, actionTargets, rowTickable, type Row } from '../_sync/syncModel'
import { SYNC_PAGE_SIZES as PAGE_SIZES } from '../_sync/syncParams'

// Resolved from THIS file, not cwd: the suite runs from the repo root and from
// apps/web, and a cwd-relative path silently fails in one of them.
const DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(DIR, '../../../../../../..')
const read = (rel: string) => readFileSync(join(DIR, rel), 'utf8')
// MCP full control 08 S7 — the actions (and their target cap) moved into the service the route answers through.
const readApi = () => ['apps/api/src/routes/sync-control.routes.ts', 'apps/api/src/services/stock/sync-control-actions.service.ts']
  .map((file) => readFileSync(join(REPO, file), 'utf8')).join('\n')

// ISR v2 ST-19: the old pages are gone. The bulk buttons are drawn ONCE (../_sync/SyncActions.tsx: BulkBar / bulkButtons);
// the main page (listings + products view, ../_sync/SyncScreen.tsx) and the product page (../_sync/SyncProduct.tsx) use it.
const ACTIONS_FILE = '../_sync/SyncActions.tsx'
const PAGES = ['../_sync/SyncScreen.tsx', '../_sync/SyncProduct.tsx']
const SURFACES = [ACTIONS_FILE, ...PAGES]
const ACTIONS = ['FOLLOW', 'PIN', 'PAUSE', 'RESUME', 'ZERO_PIN', 'EXCLUDE', 'INCLUDE', 'BUFFER']

describe('SCT.1 — action help', () => {
  it('covers every bulk action on every surface', () => {
    for (const a of ACTIONS) {
      expect(ACTION_HELP[a], `ACTION_HELP.${a} missing`).toBeTruthy()
      // "Very detailed": a one-liner is not enough for something that writes live qty.
      expect(ACTION_HELP[a].length, `ACTION_HELP.${a} too terse`).toBeGreaterThan(120)
    }
  })

  it('tells the operator how to undo the destructive ones', () => {
    expect(ACTION_HELP.ZERO_PIN).toMatch(/Set Follow/)
    expect(ACTION_HELP.PIN).toMatch(/Set Follow/)
    expect(ACTION_HELP.PAUSE).toMatch(/Release stock sync/)
  })

  it('build shape v2: Close offer and Reopen offer are gone from every surface; selling pauses in the product sheet', () => {
    expect(ACTION_HELP.CLOSE_OFFER).toBeUndefined()
    expect(ACTION_HELP.REOPEN_OFFER).toBeUndefined()
    expect(BULK_ACTIONS.map(([a]) => a)).toEqual(['FOLLOW', 'PIN', 'PAUSE', 'RESUME', 'ZERO_PIN', 'EXCLUDE', 'INCLUDE'])
    for (const f of SURFACES) {
      const src = read(f)
      expect(src, f).not.toMatch(/CLOSE_OFFER|REOPEN_OFFER|Close offer|Reopen offer/)
      // One list of actions for every surface: no screen keeps its own copy.
      expect(src, f).not.toMatch(/const BULK_ACTIONS/)
    }
    expect(read(ACTIONS_FILE)).toMatch(/BULK_ACTIONS\.map/)
    for (const f of PAGES) expect(read(f), f).toMatch(/<BulkBar /)
    // The phone's More menu takes its actions from the same list.
    expect(read('../_sync/SyncScreen.tsx')).toMatch(/BULK_ACTIONS\.filter\(/)
    // The help never sends anyone to Seller Central or to Sync Control to stop selling in one market.
    expect(Object.values(ACTION_HELP).join(' ')).not.toMatch(/Seller Central|close that offer/)
    expect(ACTION_HELP.ZERO_PIN).toMatch(/Status column/)
  })

  it('Pause / Resume read "Hold stock sync" / "Release stock sync", and the state reads "Sync held"', () => {
    expect(Object.fromEntries(BULK_ACTIONS)).toMatchObject({ PAUSE: 'Hold stock sync', RESUME: 'Release stock sync' })
    expect(actionLabel('PAUSE')).toBe('Hold stock sync')
    expect(actionLabel('RESUME')).toBe('Release stock sync')
    expect(actionLabel('BUFFER')).toBe('Buffer')
    expect(MODE_LABEL.PAUSED).toBe('Sync held')
    expect(MODE_LABEL.PAUSED_POLICY).toBe('Sync held (policy)')
    // Holding the stock sync never stops selling; the help says where selling stops.
    expect(ACTION_HELP.PAUSE).toMatch(/does not stop selling/)
    expect(ACTION_HELP.PAUSE).toMatch(/Status column to Inactive/)
    for (const f of SURFACES) expect(read(f), f).not.toMatch(/\['PAUSE', 'Pause'\]|\['RESUME', 'Resume'\]/)
  })

  it('an Inactive row (selling paused) is read-only, with the words that say where to change it', () => {
    expect(MODE_LABEL.CLOSED).toBe('Inactive')
    expect(INACTIVE_ROW).toBe("Inactive — change it in the product sheet's Status column")
    expect(MODE_HELP.CLOSED.startsWith(INACTIVE_ROW)).toBe(true)
    expect(MODE_HELP.CLOSED).not.toMatch(/Reopen|SCT\.6|Closed/)
    // The two surfaces that list single rows never let one be selected, and show the note under its mode.
    const row = (mode: Row['mode']) => ({ lane: 'LISTING', sku: 'S', productId: 'p1', channel: 'AMAZON', marketplace: 'IT', mode,
      intendedQty: 1, liveQty: 1, buffer: 0, routedLocations: [], channelConnectionId: 'a', aliasKey: '' }) as Row
    expect(rowTickable(row('CLOSED'))).toBe(false)
    expect(rowTickable(row('FBA'))).toBe(false)
    expect(rowTickable(row('FOLLOW'))).toBe(true)
    expect(ROW_NOT_TICKABLE).toBe(`Not selectable: Amazon-managed (FBA), or ${INACTIVE_ROW}`)
    // An action never writes an Inactive listing (the target split).
    expect(actionTargets([row('CLOSED'), row('FOLLOW')], 'FOLLOW').listingCount).toBe(1)
    expect(read('../_sync/syncModel.ts')).toMatch(/r\.mode !== 'CLOSED' && r\.productId/)
    for (const f of PAGES) {
      const src = read(f)
      expect(src, f).toMatch(/rowSelectable=\{rowTickable\}/)
      expect(src, f).toMatch(/rowSelectableHint=\{ROW_NOT_TICKABLE\}/)
      expect(src, f).toMatch(/isRowSelectable=\{\(r\) => \(rowTickable\(r\) \? null : ROW_NOT_TICKABLE\)\}/)
      // A phone card: the mode beside the name, its note on a line of its own.
      expect(src, f).toMatch(/<ModePill mode=\{r\.mode\} \/>/)
      expect(src, f).toMatch(/modeNote: \{ role: 'subtitle', draw: modeNote \}/)
    }
    // The one mode cell (listing rows, the product page; the products view adds its listings up per variant) shows the note under its mode.
    const cols = read('../_sync/syncColumns.tsx')
    expect(cols).toMatch(/row\.mode === 'CLOSED' && <span className=\{s\.inactiveNote\}>\{INACTIVE_NOTE\}/)
    expect(cols).toMatch(/render: \(r\) => <ModeCell row=\{r\} \/>/)
    expect(CONTROL_HELP.selectAll).toMatch(/Inactive rows cannot be selected/)
  })

  it('a quantity action names the Inactive listings it left alone', () => {
    expect(actionCounts({ unchanged: 1, skippedFba: 0, skippedInactive: 2 })).toBe(", unchanged 1, FBA skipped 0, 2 Inactive left alone (change those in the product sheet's Status column)")
    expect(actionCounts({})).toBe(', unchanged 0, FBA skipped 0')
  })

  it('states what Zero & Pin does NOT touch, so it is not mistaken for a delist', () => {
    expect(ACTION_HELP.ZERO_PIN).toMatch(/does not delist/i)
    expect(ACTION_HELP.ZERO_PIN).toMatch(/warehouse stock/i)
  })

  it('says FBA is never written where that is the surprising part', () => {
    expect(ACTION_HELP.FOLLOW).toMatch(/FBA/)
    expect(CONTROL_HELP.selectAll).toMatch(/FBA/)
  })

  it('scopes the shared-lane actions to shared eBay rows', () => {
    expect(ACTION_HELP.EXCLUDE).toMatch(/shared/i)
    expect(ACTION_HELP.INCLUDE).toMatch(/shared/i)
  })

  it('renders every bulk-action button inside a <Tip>', () => {
    // The buttons are drawn once, in SyncActions (BulkBar → bulkButtons), each inside its Tip; the pages draw BulkBar
    // (pinned above).
    const src = read(ACTIONS_FILE)
    expect(src, `${ACTIONS_FILE}: bulk actions not wrapped`).toMatch(/<Tip[^>]*help=\{[^}]*ACTION_HELP/)
    expect(src).toMatch(/BULK_ACTIONS\.map\(\(\[a, label\]\) => \(\s*<Tip key=\{a\} help=\{help \? help\(a\) : ACTION_HELP\[a\]\}>/)
    // The phone bar of SyncScreen carries the same words: Set Follow and Hold… in their Tip, every More-menu action
    // with its ACTION_HELP; no phone action button outside a Tip.
    const screen = read('../_sync/SyncScreen.tsx')
    expect(screen).toMatch(/<Tip help=\{ACTION_HELP\.FOLLOW\}><Button touch heldReason=\{actionHeld\} onClick=\{\(\) => void run\('FOLLOW'\)\}>Set Follow<\/Button><\/Tip>/)
    expect(screen).toMatch(/<Tip help=\{ACTION_HELP\.PAUSE\}><Button touch heldReason=\{actionHeld\} onClick=\{\(\) => void run\('PAUSE'\)\}>Hold…<\/Button><\/Tip>/)
    expect(screen).toMatch(/const moreItems = BULK_ACTIONS\.filter\(\(\[a\]\) => a !== 'FOLLOW' && a !== 'PAUSE'\)\.map\(\(\[a, label\]\) => \(\{\n[^\n]*onSelect: \(\) => void run\(a\), title: ACTION_HELP\[a\],\n/)
    for (const m of screen.matchAll(/<Button[^>]*onClick=\{\(\) => void run\('([A-Z_]+)'\)\}/g)) {
      const before = screen.slice(Math.max(0, m.index! - 60), m.index)
      expect(before, `phone ${m[1]} button outside a Tip`).toMatch(new RegExp(`<Tip help=\\{ACTION_HELP\\.${m[1]}\\}>$`))
    }
    for (const f of SURFACES) {
      // a Button rendered by the bulk-action map must be inside the Tip
      const bare = /\{BULK_ACTIONS\.map\(\(\[a, label\]\) => <Button/.test(read(f))
      expect(bare, `${f}: BULK_ACTIONS maps straight to a bare <Button>`).toBe(false)
    }
  })
})

describe('SCT.1 — control + column help', () => {
  it('explains every mode chip', () => {
    for (const m of Object.keys(MODE_LABEL)) {
      expect(MODE_HELP[m as keyof typeof MODE_HELP], `MODE_HELP.${m} missing`).toBeTruthy()
    }
  })

  it('explains every column referenced by a header', () => {
    const keys = ['product', 'scope', 'sync', 'intended', 'live', 'stock', 'drift', 'buffer',
      'sku', 'variant', 'channel', 'market', 'lane', 'mode', 'routedFrom']
    for (const k of keys) expect(COLUMN_HELP[k], `COLUMN_HELP.${k} missing`).toBeTruthy()
  })

  it('explains every toolbar, filter, Excel, policy and route control', () => {
    const keys = ['bufferInput', 'bufferApply', 'clearSelection', 'clearFilters', 'searchRows',
      'searchProducts', 'density', 'pageSize', 'pagination', 'viewToggle', 'selectAll',
      'filterChannel', 'filterMarket', 'filterMode', 'filterLane', 'filterFamily', 'driftOnly',
      'exportXlsx', 'importXlsx', 'importApply', 'importCancel', 'importClose',
      'expandRow', 'openProductTab', 'openFamilyTab', 'openAllListings',
      'showAllRows', 'showFewerRows', 'productLink', 'historyLink', 'backToFamilies',
      'policyPause', 'policyResume', 'policyNewDefault', 'policyChannelSelect',
      'policyMarketSelect', 'policyAddPause', 'policyAddBornPaused',
      'routeEdit', 'routeSave', 'routeCancel', 'routeInput']
    for (const k of keys) {
      expect(CONTROL_HELP[k], `CONTROL_HELP.${k} missing`).toBeTruthy()
      expect(CONTROL_HELP[k].length, `CONTROL_HELP.${k} too terse`).toBeGreaterThan(30)
    }
  })

  it('warns that a policy pause is a whole channel/market kill-switch', () => {
    expect(CONTROL_HELP.policyPause).toMatch(/kill-switch/i)
    expect(CONTROL_HELP.policyPause).toMatch(/nothing is delisted/i)
  })

  it('wires Export/Import help in the Excel bar', () => {
    const src = read('../_sync/SyncExcel.tsx')
    expect(src).toMatch(/CONTROL_HELP\.exportXlsx/)
    expect(src).toMatch(/CONTROL_HELP\.importXlsx/)
    expect(src).toMatch(/CONTROL_HELP\.importApply/)
  })
})

describe('SCT.2 — page sizes', () => {
  it('offers 500 per page so a bulk edit needs one Select all, not ten pages', () => {
    expect(PAGE_SIZES).toContain(500)
  })

  it('is ascending and starts small enough to stay fast', () => {
    expect([...PAGE_SIZES]).toEqual([...PAGE_SIZES].sort((a, b) => a - b))
    expect(PAGE_SIZES[0]).toBeLessThanOrEqual(50)
  })

  it('is the single source of truth — no surface hard-codes its own ladder', () => {
    for (const f of PAGES) {
      const src = read(f)
      expect(src, `${f} still hard-codes page sizes`).not.toMatch(/\[(25|50), 100, 200/)
      expect(src, `${f} does not use SYNC_PAGE_SIZES`).toMatch(/pageSizes: SYNC_PAGE_SIZES/)
    }
  })

  it('is inside the API clamp, so the biggest page is not silently truncated', () => {
    const api = readApi()
    const clamps = [...api.matchAll(/Math\.min\((\d+), Math\.max\(10, Number\.parseInt\(q\.pageSize/g)]
    expect(clamps.length, 'pageSize clamps not found').toBeGreaterThan(0)
    for (const c of clamps) {
      expect(Number(c[1]), 'a pageSize clamp is below the largest offered page').toBeGreaterThanOrEqual(
        Math.max(...PAGE_SIZES),
      )
    }
  })

  it('offers the page size in the DS footer, not in a toolbar dropdown the grid card clips', () => {
    // The old pages put a "500 / page" Listbox in the toolbar inside .nds-gridcard (overflow:hidden), which clipped its
    // last option until `.nds-gridcard.sc-card-pop` lifted the clip. ST-19: the pages use the DS GridSheetFooter pager,
    // so that fix (and its class) is gone; no surface may bring back its own "/ page" picker.
    for (const f of PAGES) {
      const src = read(f)
      expect(src, f).toMatch(/<GridSheetFooter[\s\S]*?pager=\{\{[\s\S]*?pageSizes: SYNC_PAGE_SIZES/)
      expect(src, f).not.toMatch(/ \/ page`/)
      expect(src, f).not.toMatch(/sc-card-pop/)
    }
    expect(readFileSync(join(DIR, 'styles.module.css'), 'utf8')).not.toMatch(/sc-card-pop/)
  })

  it('lets a full 500-row page be acted on in one call', () => {
    const api = readApi()
    const m = api.match(/const cap = body\.masterIds\?\.length \? \d+ : (\d+)/)
    expect(m, 'target cap not found').toBeTruthy()
    expect(Number(m![1])).toBeGreaterThanOrEqual(Math.max(...PAGE_SIZES))
  })
})
