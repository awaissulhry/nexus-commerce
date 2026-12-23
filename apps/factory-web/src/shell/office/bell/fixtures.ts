import { createElement } from 'react'
import { ITEMS } from '../../../areas/home/notifications/fixtures'
import { rowsOf } from '../../../areas/home/notifications/model'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import { OFFICE_PAGES } from '../../nav/office-nav'
import { BellListView, type BellListModel } from './view/BellListView'

/** The bell's small list, with the made-up notifications of the page. */
const NOW = Date.UTC(2026, 9, 29, 9, 42)
const rows = rowsOf(ITEMS, '/w/DEMO', OFFICE_PAGES).slice(0, 6)
const base: BellListModel = { state: 'ready', rows, unread: rows.filter((row) => !row.read).length, now: NOW, busy: false, allHref: '/w/DEMO/home/notifications', ringsHref: '/w/DEMO/home/notifications?show=preferences' }

function BellDesign({ model }: { model: BellListModel }) {
  return createElement('div', { className: 'nds-detailpop nds-detailpop-scroll fw-bell-pop' }, createElement(WithMessages, { namespaces: ['home-notifications'] }, createElement(BellListView, { model })))
}

export const designScreen = defineDesignScreen<BellListModel>({
  screen: 'SCR-005-bell',
  title: 'The bell: what is new for me',
  view: BellDesign,
  part: true,
  cases: [
    { id: 'bell-list', label: 'New and read', model: base, note: 'A press opens the thing itself; the page stays.' },
    { id: 'bell-none', label: 'Nothing new', model: { ...base, rows: [], unread: 0 } },
    { id: 'bell-loading', label: 'Being read', model: { ...base, state: 'loading', rows: [] } },
    { id: 'bell-error', label: 'Could not be read', model: { ...base, state: 'error', rows: [] } },
  ],
})
