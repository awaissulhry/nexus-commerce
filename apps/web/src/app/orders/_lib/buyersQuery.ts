/** Orders › Buyers — what is on the screen, written in the address, as All orders does it (`allQuery.ts`). Pure. */
import { BUYER_SORTS, BUYER_VIEWS, type BuyerSort, type BuyerView } from '@nexus/shared/buyers'
import { PAGE_SIZES, type ViewReader } from './allQuery'

export interface BuyersState { view: BuyerView; search: string; channel: string; country: string; tags: string; sort: BuyerSort; page: number; pageSize: number }
export const BUYERS_START: BuyersState = { view: 'all', search: '', channel: '', country: '', tags: '', sort: 'work', page: 1, pageSize: 50 }

type Params = Pick<URLSearchParams, 'get'>
const oneOf = <T extends string>(list: readonly T[], value: string | null, other: T): T => list.find((x) => x === value) ?? other
export function readBuyers(params: Params): BuyersState {
  const page = Math.trunc(Number(params.get('page'))), size = Number(params.get('pageSize'))
  return {
    view: oneOf(BUYER_VIEWS, params.get('view'), 'all'), search: params.get('search') ?? '', channel: params.get('channel') ?? '', country: params.get('country') ?? '', tags: params.get('tags') ?? '', sort: oneOf(BUYER_SORTS, params.get('sort'), 'work'),
    page: page > 0 ? page : 1, pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}
export function writeBuyers(state: BuyersState): Record<string, string> {
  const all: Record<string, string> = {
    view: state.view === 'all' ? '' : state.view, search: state.search.trim(), channel: state.channel, country: state.country, tags: state.tags, sort: state.sort === 'work' ? '' : state.sort, page: state.page > 1 ? String(state.page) : '', pageSize: state.pageSize === 50 ? '' : String(state.pageSize),
  }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value))
}
export const buyersOn = (state: BuyersState): number => [state.channel, state.country, state.tags].filter(Boolean).length

export const BUYER_COLUMNS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'name', label: 'Buyer' }, { id: 'from', label: 'From' }, { id: 'orders', label: 'Orders' }, { id: 'spent', label: 'Bought for' }, { id: 'returns', label: 'Sent back' }, { id: 'last', label: 'Last order' }, { id: 'sizes', label: 'Usual size' }, { id: 'tags', label: 'Tags' }, { id: 'state', label: 'State' },
  { id: 'first', label: 'First order' }, { id: 'email', label: 'E-mail' },
]
export const BUYERS_SHOWN = BUYER_COLUMNS.slice(0, 9).map((one) => one.id)
export const BUYER_VIEW_READER: ViewReader = { clean: (query) => writeBuyers(readBuyers(new URLSearchParams(query))), old: () => null, columns: BUYER_COLUMNS }

/** `?buyer=<id>` = the buyer window. */
export const BUYER_KEY = 'buyer'
