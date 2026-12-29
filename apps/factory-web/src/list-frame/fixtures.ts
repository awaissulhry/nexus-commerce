import { createElement, type ReactNode } from 'react'
import { defineDesignScreen } from '../lib/design/design-screen'
import { permissionCheck } from '../lib/session/session'
import { DEMO_COMPANIES, DEMO_TAG, DEMO_USER, OWNER_PERMISSIONS } from '../shell/design-data'
import { officeNavFor } from '../shell/nav/office-nav'
import { OfficeShellView } from '../shell/office/view/OfficeShellView'
import { ListFrameLab, type LabRow, type ListFrameLabModel } from './lab/ListFrameLab'

/**
 * The list frame's lab (`/design/list-frame`, Owner rule 2026-10-29): made-up records ("Demo …", invented codes) in the
 * ONE frame every Office list uses. Each case is a starting state; in the browser the ticks, the header box, shift-click,
 * j / k / x / Enter / ? and the footer's keys icon work for real. Light and dark, 1440 and 390, English and Italian are
 * the gallery's own switches.
 */

const at = (day: number) => new Date(Date.UTC(2026, 9, day, 9, 0)).toISOString()
const NAMES = ['Demo Alfa', 'Demo Beta', 'Demo Gamma', 'Demo Delta', 'Demo Epsilon', 'Demo Zeta', 'Demo Eta', 'Demo Theta', 'Demo Iota', 'Demo Kappa', 'Demo Lambda', 'Demo Mu']
const STATUSES: LabRow['status'][] = ['ACTIVE', 'ACTIVE', 'PROSPECT', 'ACTIVE', 'BLOCKED', 'ACTIVE', 'PROSPECT', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'PROSPECT', 'ACTIVE']
const COUNTRIES = ['IT', 'DE', 'FR', 'IT', 'AT', 'ES', 'IT', 'PT', 'IT', 'NL', 'IT', 'BE']
export const LAB_ROWS: LabRow[] = NAMES.map((name, index) => ({
  id: `0190f0e2-abab-7000-8000-${String(index + 1).padStart(12, '0')}`,
  code: `DEMO-${String(index + 1).padStart(3, '0')}`,
  name: `${name} S.r.l.`,
  status: STATUSES[index]!,
  country: COUNTRIES[index]!,
  updatedAt: at(28 - index),
}))
const ids = (...indexes: number[]) => indexes.map((index) => LAB_ROWS[index]!.id)

/** The Office shell around the lab (the owner's navigation, Home › Mail to sort's place): the frame as a page sees it. */
function inShellPage(page: ReactNode): ReactNode {
  const path = '/home/mail-to-sort'
  return createElement(
    OfficeShellView,
    {
      model: {
        nav: officeNavFor(permissionCheck(OWNER_PERMISSIONS)),
        path,
        switcher: { companies: DEMO_COMPANIES, company: 'DEMO', sites: [], site: null, path },
        user: { displayName: DEMO_USER.displayName, email: DEMO_USER.email },
        tenantTag: DEMO_TAG,
        banners: [],
      },
    },
    page,
  )
}

const lab = (over: Partial<ListFrameLabModel> = {}): ListFrameLabModel => ({ rows: LAB_ROWS, total: LAB_ROWS.length, selected: [], ...over })

function ListFrameDesign({ model }: { model: ListFrameLabModel }) {
  return inShellPage(createElement(ListFrameLab, { model }))
}

export const designScreen = defineDesignScreen<ListFrameLabModel>({
  screen: 'list-frame',
  title: 'List frame (every Office list)',
  view: ListFrameDesign,
  cases: [
    {
      id: 'none-selected',
      label: 'Nothing selected: count, search, keys icon in the footer',
      model: lab(),
      note: 'Tick a row: the toolbar swaps to the bulk actions. Shift-click a second box: the range between them.',
    },
    { id: 'some-selected', label: 'Some selected: the header box is mixed, the bulk actions say their reach', model: lab({ selected: ids(1, 3, 4) }) },
    { id: 'all-selected', label: 'Every loaded row selected', model: lab({ selected: LAB_ROWS.map((row) => row.id) }) },
    { id: 'more-pages', label: 'More pages: Show 50 more in the footer', model: lab({ total: 132, more: true }) },
    { id: 'live-updates', label: 'Live: 3 updates waiting behind Show', model: lab({ updates: 3 }) },
    { id: 'keys-open', label: 'The footer keys icon, open', model: lab({ keysOpen: true }) },
    { id: 'keyboard', label: 'Keyboard: a focused row (j / k move it, x ticks it, Enter opens)', model: lab({ focusRow: 2, selected: ids(2) }) },
    { id: 'help', label: '? opens the full shortcut list', model: lab({ helpOpen: true }) },
    { id: 'read-only', label: 'A read-only list: no checkboxes, the same frame', model: lab({ readOnly: true }) },
    { id: 'short', label: 'A short list: the grid is exactly as tall as its two rows', model: lab({ rows: LAB_ROWS.slice(0, 2), total: 2 }), note: 'No empty band under the rows (AG\'s 150 px minimum is lifted up to one page of rows).' },
    {
      id: 'long',
      label: 'More than one page loaded: a bounded grid that scrolls inside',
      model: lab({ rows: Array.from({ length: 60 }, (_, index) => ({ ...LAB_ROWS[index % LAB_ROWS.length]!, id: `long-${index}`, code: `L-${String(index + 1).padStart(3, '0')}` })), total: 60 }),
    },
    {
      id: 'long-acts',
      label: 'A list that scrolls inside, with its buttons at the right end: they are whole, whatever scroll bar the computer draws',
      model: lab({ acts: 'fit', rows: Array.from({ length: 60 }, (_, index) => ({ ...LAB_ROWS[index % LAB_ROWS.length]!, id: `long-${index}`, code: `L-${String(index + 1).padStart(3, '0')}` })), total: 60 }),
    },
    {
      id: 'long-acts-wide',
      label: 'The same list, wider than its card: it scrolls both ways under its buttons',
      model: lab({ acts: 'wide', rows: Array.from({ length: 60 }, (_, index) => ({ ...LAB_ROWS[index % LAB_ROWS.length]!, id: `long-${index}`, code: `L-${String(index + 1).padStart(3, '0')}` })), total: 60 }),
    },
    {
      id: 'late-column',
      label: 'A column whose rows grow with their words is switched on after the list was drawn: its words are there',
      model: lab({ late: true }),
      note: 'The design system looks at the rows once, when the first ones are drawn: lib/grid-fit/rows-stand.ts looks again.',
    },
    { id: 'row-locked', label: 'Rows that may not be selected: their box is disabled and says why', model: lab({ blockedLocked: true, selected: ids(1) }), note: 'isRowSelectable: the header box and x skip them.' },
    { id: 'loading', label: 'Loading', model: lab({ rows: null, total: null }) },
    { id: 'failed', label: 'The read failed (never drawn as empty)', model: lab({ state: 'failed' }) },
    { id: 'empty', label: 'Nothing yet', model: lab({ rows: [], total: 0, state: 'empty' }) },
    { id: 'no-match', label: 'No rows match these filters', model: lab({ rows: [], total: 0, state: 'no-match' }) },
    // B-TH-241 (threads plan TH-4): group rows with the server's figures per group and a grand total pinned under the grid.
    {
      id: 'th4-grouped',
      label: 'Grouped: a header per group with its server figures, the grand total pinned under the grid',
      model: lab({ grouped: { figures: { IT: 18, DE: 4, FR: 3, AT: 1, ES: 2, PT: 1, NL: 1, BE: 1 }, total: 31 } }),
      note: 'The figures are the server\'s for the whole group (18 in Italy while 5 rows are loaded): never summed from the rows on screen. The chevron folds a group.',
    },
    { id: 'th4-grouped-folded', label: 'Grouped, some groups folded', model: lab({ grouped: { figures: { IT: 18, DE: 4, FR: 3, AT: 1, ES: 2, PT: 1, NL: 1, BE: 1 }, total: 31, collapsed: ['IT', 'DE'] } }) },
  ],
})
