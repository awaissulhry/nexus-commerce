/**
 * Returns — the ONE route table of the area: To do, Scan in, All returns, Claims, Why they come back, Rules. The tabs of the band,
 * the menu panel, the page titles and the Cmd+K commands come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px
 * row). Framework-free: Node tests import it.
 */
import { BarChart3, ClipboardList, Inbox, PackageOpen, Ruler, Scale, ScanLine, ShoppingBag, SlidersHorizontal, Siren } from 'lucide-react'
import { areaTable, type AreaDef } from '../../_area/areaRoutes'

export const RETURNS_ROOT = '/fulfillment/returns'
export type ReturnsPageId = 'todo' | 'scan' | 'all' | 'claims' | 'why' | 'rules'
export type ReturnsCount = 'todo' | 'check' | 'claims'

export const RETURNS_AREA: AreaDef<ReturnsPageId, 'pages', ReturnsCount> = {
  key: 'returns',
  root: RETURNS_ROOT,
  title: 'Returns',
  subtitle: 'What comes back, the money, and why',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'todo', label: 'To do', path: RETURNS_ROOT, group: 'pages', icon: Inbox, frame: 'sheet', permission: 'returns.view', live: true, exact: true, count: 'todo', countTone: 'red', description: 'Which return costs money if it waits?',
      palette: { label: 'Go to Returns › To do', chord: 'g t', keywords: 'returns rma refund resi rimborso pending waiting' },
      morePalette: [
        { id: 'answer', label: 'Returns: the buyer asks', query: { step: 'answer' }, keywords: 'approve request approvare' },
        { id: 'pay', label: 'Returns: pay back', query: { step: 'pay' }, keywords: 'refund money rimborsare' },
        { id: 'way', label: 'Returns: on the way', query: { step: 'way' }, keywords: 'transit tracking in viaggio' },
        { id: 'new', label: 'Make a return', query: { new: '1' }, keywords: 'create rma new nuovo reso' },
      ],
    },
    {
      id: 'scan', label: 'Scan in', path: `${RETURNS_ROOT}/scan`, group: 'pages', icon: ScanLine, frame: 'sheet', permission: 'returns.view', live: true, count: 'check', description: 'Scan the parcel, press 1 to 5, Enter',
      palette: { label: 'Go to Returns › Scan in', keywords: 'inspect grade station scanner barcode controllo' },
    },
    {
      id: 'all', label: 'All returns', path: `${RETURNS_ROOT}/all`, group: 'pages', icon: ClipboardList, frame: 'sheet', permission: 'returns.view', live: true, description: 'Find any return',
      palette: { label: 'Go to Returns › All returns', keywords: 'returns list search find export csv elenco' },
    },
    {
      id: 'claims', label: 'Claims', path: `${RETURNS_ROOT}/claims`, group: 'pages', icon: Scale, frame: 'sheet', permission: 'returns.view', live: true, count: 'claims', description: 'Money that others owe us',
      palette: { label: 'Go to Returns › Claims', keywords: 'safe-t reimbursement carrier lost reclamo' },
    },
    {
      id: 'why', label: 'Why they come back', path: `${RETURNS_ROOT}/why`, group: 'pages', icon: BarChart3, frame: 'sheet', permission: 'returns.view', live: true, description: 'Sizes, reasons, what one return costs',
      palette: { label: 'Go to Returns › Why they come back', keywords: 'returns analytics rate reasons sku size processing' },
    },
    {
      id: 'rules', label: 'Rules', path: `${RETURNS_ROOT}/rules`, group: 'pages', icon: SlidersHorizontal, frame: 'sheet', permission: 'returns.view', live: true, description: 'Days, who pays, grades, texts',
      palette: { label: 'Go to Returns › Rules', keywords: 'policies policy automation window restocking fee regole' },
    },
  ],
  menuExtras: [{
    id: 'elsewhere', label: 'Elsewhere in Nexus', links: [
      { label: 'Orders', href: '/orders', icon: ShoppingBag, description: 'What waits, every order, buyers' },
      { label: 'Ship queue', href: '/fulfillment/outbound', icon: PackageOpen, description: 'New sizes of a swap leave here' },
      { label: 'Sizes that come back', href: '/insights/sales?show=back', icon: Ruler, description: 'The same numbers in Insights' },
      { label: 'Lots and recalls', href: '/fulfillment/stock/lots', icon: Siren, description: 'A bad delivery, found and stopped' },
    ],
  }],
}

const TABLE = areaTable(RETURNS_AREA)
export const returnsHref = TABLE.href
export const returnsCommands = TABLE.commands

/** The address of one return from anywhere in the app: To do with its window. */
export const returnAddress = (id: string): string => `${RETURNS_ROOT}?return=${encodeURIComponent(id)}`
/** The station with this return on the table. */
export const stationAddress = (id: string): string => `${RETURNS_ROOT}/scan?id=${encodeURIComponent(id)}`
