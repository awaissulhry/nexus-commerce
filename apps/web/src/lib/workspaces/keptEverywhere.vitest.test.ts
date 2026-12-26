/**
 * The rule: what a page keeps of a business goes through `keptLong` / `keptTab` (kept.ts), which put the business and the person into
 * its name. Until 25 December 2026 rows typed in one business stood over the rows of the next one.
 *
 * Every direct use of the browser's stores stands here with its reason. Red on your change? Is it content (rows, a file, SKUs, ids,
 * names, a last result, the last market or account)? Then use `keptLong` / `keptTab`. Only a taste of the person (dark, density,
 * widths, a bar that is open), or something of no business, may stand here: add your use to the number and say what it is.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')

const DIRECT: Record<string, { uses: number; why: string }> = {
  'lib/workspaces/kept.ts': { uses: 6, why: 'the one place' },
  'lib/workspaces/browser-identity.ts': { uses: 3, why: 'who works in this browser' },
  // Of no business: signing in, the page itself.
  'app/_outside/resetFor.ts': { uses: 4, why: 'the address of a reset link, for one hour' },
  'app/accept-workspace-invite/Invitation.tsx': { uses: 3, why: 'the token of an invitation, until it is answered' },
  'components/dashboard/GlobalDlqBanner.tsx': { uses: 1, why: 'the browser was asked once whether it may show notes' },
  'lib/notifications/browser-notifications.ts': { uses: 2, why: 'notes of the browser on or off' },
  'lib/perf/markNewTabClick.ts': { uses: 5, why: 'how long a new tab takes to open; seconds' },
  'lib/sync/dev-stream-gate.ts': { uses: 2, why: 'a switch for people who build Nexus' },
  // Taste.
  'lib/theme/use-theme.ts': { uses: 3, why: 'light or dark' },
  'lib/i18n/use-translations.ts': { uses: 2, why: 'language' },
  'app/_outside/NoAnswer.tsx': { uses: 1, why: 'language' },
  'components/sign-in/SignInAgain.tsx': { uses: 1, why: 'language' },
  'lib/testing/small-dom.ts': { uses: 1, why: 'a small page for tests, no page of the app' },
  'app/_outside/NotHere.tsx': { uses: 1, why: 'language' },
  'app/_outside/OutsideFrame.tsx': { uses: 2, why: 'light or dark' },
  'app/_shared/AppNavRail.tsx': { uses: 4, why: 'the menu: pinned, folded' },
  'components/layout/SidebarSection.tsx': { uses: 2, why: 'a part of the menu that is folded' },
  'app/_shared/grid-lens/VirtualizedGrid.tsx': { uses: 2, why: 'widths of columns' },
  'app/_shared/useColumnResize.tsx': { uses: 2, why: 'widths of columns' },
  'app/fleet/workers/WorkersClient.tsx': { uses: 3, why: 'which columns' },
  'app/fulfillment/inbound/_arrivals/ArrivalsClient.tsx': { uses: 2, why: 'density' },
  'app/fulfillment/inbound/_problems/ProblemsClient.tsx': { uses: 2, why: 'density' },
  'app/fulfillment/inbound/_problems/Scorecard.tsx': { uses: 4, why: 'folded; how many days' },
  'app/fulfillment/inbound/_qc/QcClient.tsx': { uses: 2, why: 'density or sound' },
  'app/fulfillment/inbound/_receive/ReceiveClient.tsx': { uses: 2, why: 'density or sound' },
  'app/fulfillment/outbound/_pack/PackStation.tsx': { uses: 2, why: 'sound' },
  'app/fulfillment/returns/_scan/ScanStation.tsx': { uses: 2, why: 'sound' },
  'app/insights/_overview/DayInShort.tsx': { uses: 2, why: 'the language of the short text' },
  'app/insights/_lib/oldBrowser.ts': { uses: 1, why: 'notes from before the business stood in the name: the page offers them with words' },
  'app/messages/_chats/ChatsClient.tsx': { uses: 2, why: 'the order beside the chat, open or not' },
  'app/products/[id]/edit/_studio/drawer/useRecordDrawer.ts': { uses: 2, why: 'width of the drawer' },
  'app/products/[id]/edit/_studio/sheet/shortcutHint.ts': { uses: 2, why: 'a hint that was read' },
  'app/products/[id]/edit/_studio/sheet/useSheetColumns.ts': { uses: 2, why: 'density' },
  'app/products/[id]/list-wizard/steps/Step4Attributes.tsx': { uses: 2, why: 'which AI writes' },
  'app/products/_print/PrintSheets.tsx': { uses: 2, why: 'paper, size and language of a printed sheet' },
  'app/products/next/InventoryEditorModal.tsx': { uses: 2, why: 'which columns' },
  'components/dashboard/MarketIngestHealth.tsx': { uses: 2, why: 'folded' },
  'app/products/amazon-flat-file/AmazonFlatFileClient.tsx': { uses: 15, why: 'what the sheet shows, its sort; the old names of the groups, once' },
  'app/products/ebay-flat-file/EbayFlatFileClient.tsx': { uses: 13, why: 'what the sheet shows' },
  'components/flat-file/FlatFileGrid.tsx': { uses: 24, why: 'widths, order, sort and folding of columns' },
  'components/flat-file/useFlatFileCore.ts': { uses: 14, why: 'sort, colours, pictures and folding of columns' },
}
/** Other people work there, with their own rule. */
const ELSEWHERE = ['app/marketing/ads/', 'lib/sync/use-marketing-events.ts']

const SKIP = new Set(['node_modules', 'proto', '_catalog'])
const files = (dir: string): string[] => readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
  const path = dir ? `${dir}/${e.name}` : e.name
  return e.isDirectory() ? (SKIP.has(e.name) ? [] : files(path)) : /\.(ts|tsx)$/.test(e.name) && !/\.test\.|\.d\.ts$/.test(e.name) ? [path] : []
})
/** Lines that touch a store, comments not counted. */
const uses = (text: string) => text.split('\n').filter((line) => !/^\s*(\*|\/\/|\/\*|\{\/\*)/.test(line) && /\b(localStorage|sessionStorage|indexedDB)\b/.test(line.replace(/\s\/\/.*$/, ''))).length

it('what a page keeps of a business goes through kept.ts', () => {
  const found = Object.fromEntries(files('').filter((path) => !ELSEWHERE.some((start) => path.startsWith(start))).map((path) => [path, uses(readFileSync(join(SRC, path), 'utf8'))] as const).filter(([, n]) => n > 0))
  const tooMany = Object.entries(found).filter(([path, n]) => n > (DIRECT[path]?.uses ?? 0)).map(([path, n]) => `${path}: ${n} direct uses, ${DIRECT[path]?.uses ?? 0} allowed`)
  expect(tooMany).toEqual([])
  expect(Object.keys(DIRECT).filter((path) => !found[path])).toEqual([])
})
