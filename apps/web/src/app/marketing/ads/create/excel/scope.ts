/**
 * What goes into the file of Amazon: the choice of a person, the question to the server (the same for "how many lines" and for
 * the file), the name of the file, and the choices kept on this computer. Pure, but for `readKept`/`writeKept` and the rows
 * that the Ad Manager hands over.
 */
import { count } from '../../campaigns/_manager/format'

export type What = 'all' | 'portfolio' | 'product' | 'view' | 'selected'
export interface Choice { what: What; portfolio: string; product: string; market: string; state: '' | 'ENABLED' | 'PAUSED' | 'ARCHIVED'; days: '7' | '30' | '60' | '90'; /** Kinds of lines that stay out. */ off: string[] }
export const START: Choice = { what: 'all', portfolio: '', product: '', market: '', state: '', days: '30', off: [] }

/** The kinds of lines in the words of the page; one of ours may be two of Amazon's. */
export const KINDS: ReadonlyArray<{ id: string; label: string; entities: readonly string[] }> = [
  { id: 'portfolios', label: 'Portfolios, only to read', entities: ['Portfolio'] }, { id: 'campaigns', label: 'Campaigns', entities: ['Campaign'] }, { id: 'groups', label: 'Ad groups', entities: ['Ad group'] },
  { id: 'keywords', label: 'Keywords', entities: ['Keyword'] }, { id: 'aimed', label: 'Products aimed at', entities: ['Product targeting'] },
  { id: 'words', label: 'Blocked words', entities: ['Negative keyword', 'Campaign negative keyword'] }, { id: 'blocked', label: 'Blocked products', entities: ['Negative product targeting'] },
  { id: 'shown', label: 'Products shown', entities: ['Product ad'] }, { id: 'places', label: 'Places, only to read', entities: ['Bidding adjustment'] },
]
const entitiesOf = (off: readonly string[]) => KINDS.filter((k) => !off.includes(k.id)).flatMap((k) => k.entities)

/** An Amazon product number is ten signs and starts with B0; anything else is a SKU. */
const ASIN = /^B0[A-Z0-9]{8}$/i
const terms = (text: string) => text.split(',').map((t) => t.trim()).filter(Boolean)

/** The campaigns a person saw or picked in the Ad Manager. */
export interface FromManager { view: string[]; picked: string[] }
/** The ids go in the address of the question, and an address has an end. */
export const MOST_IDS = 500

/** Why there is no file for this choice, before the server is asked. */
export function choiceStop(c: Choice, from: FromManager | null): string | null {
  const ids = c.what === 'view' ? from?.view : c.what === 'selected' ? from?.picked : null
  if ((c.what === 'view' || c.what === 'selected') && !ids?.length) return c.what === 'view' ? 'Open it from the Ad Manager: “Export”' : 'Pick rows in the Ad Manager first'
  if (ids && ids.length > MOST_IDS) return `That is ${count(ids.length)} campaigns, and ${MOST_IDS} fit. Take “Everything” and pick a market or a portfolio`
  if (c.what === 'portfolio' && !c.portfolio) return 'Pick a portfolio'
  if (c.what === 'product' && !terms(c.product).length) return 'Type a SKU or product number'
  const got = entitiesOf(c.off)
  return !got.length ? 'Tick at least one kind of line' : got.length === 1 && got[0] === 'Portfolio' ? 'Portfolios come along with other lines: tick one more kind' : null
}

/** The question. `days` belongs only to the file itself: the numbers in it change no line. */
export function choiceQuery(c: Choice, from: FromManager | null, withDays: boolean): string {
  const p = new URLSearchParams(), t = c.what === 'product' ? terms(c.product) : []
  if (withDays) p.set('days', c.days)
  if (c.what === 'portfolio') p.set('portfolioId', c.portfolio)
  const asins = t.filter((x) => ASIN.test(x)), skus = t.filter((x) => !ASIN.test(x))
  if (asins.length) p.set('asin', asins.join(','))
  if (skus.length) p.set('sku', skus.join(','))
  if (c.what === 'view' && from) p.set('campaignIds', from.view.join(','))
  if (c.what === 'selected' && from) p.set('campaignIds', from.picked.join(','))
  if (c.state) p.set('state', c.state)
  if (c.market) p.set('marketplace', c.market)
  if (c.off.length) p.set('entities', entitiesOf(c.off).join(','))
  return p.toString()
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)
/** Three files of three choices have three names. */
export function fileName(c: Choice, o: { portfolio?: string; from?: FromManager | null; day: string }): string {
  const bits = ['nexus-bulksheet']
  if (c.what === 'portfolio') bits.push(slug(o.portfolio ?? '') || 'portfolio')
  if (c.what === 'product') bits.push(slug(terms(c.product)[0] ?? ''))
  if (c.what === 'view') bits.push('current-view')
  if (c.what === 'selected') bits.push(`${o.from?.picked.length ?? 0}-selected`)
  if (c.state) bits.push(slug(c.state))
  if (c.market) bits.push(slug(c.market))
  return `${bits.filter(Boolean).join('_')}_${o.day}.xlsx`
}

// ── the choices that are kept ────────────────────────────────────────────────

/** As they were always kept on this computer: `entities` empty = every kind. `days` is new. */
interface Kept { name: string; mode: What; portfolio: string; product: string; state: string; marketplace: string; entities: string[]; days?: string }
export interface KeptChoice { name: string; choice: Choice }
const KEY = 'nexus-ads-export-scopes-v1'
const WHATS: readonly string[] = ['all', 'portfolio', 'product', 'view', 'selected'], STATES: readonly string[] = ['ENABLED', 'PAUSED', 'ARCHIVED'], DAYS: readonly string[] = ['7', '30', '60', '90']
const text = (v: unknown) => (typeof v === 'string' ? v : '')
export function keptOf(raw: string | null): KeptChoice[] {
  let list: unknown
  try { list = JSON.parse(raw ?? '[]') } catch { return [] }
  return (Array.isArray(list) ? list : []).flatMap((x: Partial<Kept> | null) => {
    if (!x || !text(x.name).trim()) return []
    const got = Array.isArray(x.entities) ? x.entities : []
    return [{ name: text(x.name), choice: { what: WHATS.includes(x.mode ?? '') ? x.mode! : 'all', portfolio: text(x.portfolio), product: text(x.product), market: text(x.marketplace), state: STATES.includes(text(x.state)) ? x.state as Choice['state'] : '', days: DAYS.includes(text(x.days)) ? x.days as Choice['days'] : '30', off: got.length ? KINDS.filter((k) => !k.entities.some((e) => got.includes(e))).map((k) => k.id) : [] } }]
  })
}
export const keptText = (list: readonly KeptChoice[]): string => JSON.stringify(list.map(({ name, choice: c }): Kept => ({ name, mode: c.what, portfolio: c.portfolio, product: c.product, state: c.state, marketplace: c.market, entities: c.off.length ? entitiesOf(c.off) : [], days: c.days })))
export const readKept = (): KeptChoice[] => { try { return keptOf(localStorage.getItem(KEY)) } catch { return [] } }
/** False: this browser keeps nothing. */
export const writeKept = (list: readonly KeptChoice[]): boolean => { try { localStorage.setItem(KEY, keptText(list)); return true } catch { return false } }

// ── what the Ad Manager hands over ───────────────────────────────────────────

const HANDED = 'nexus-ads-excel-rows'
/** For this tab of the browser only, and of this business: the address of the page cannot hold hundreds of ids. */
export const handOver = (business: string, rows: FromManager): boolean => { try { sessionStorage.setItem(HANDED, JSON.stringify({ business, ...rows })); return true } catch { return false } }
export function handedOver(business: string): FromManager | null {
  try {
    const x = JSON.parse(sessionStorage.getItem(HANDED) ?? 'null') as (FromManager & { business?: string }) | null, ids = (v: unknown) => (Array.isArray(v) ? v.filter((i): i is string => typeof i === 'string') : [])
    return x && x.business === business ? { view: ids(x.view), picked: ids(x.picked) } : null
  } catch { return null }
}
