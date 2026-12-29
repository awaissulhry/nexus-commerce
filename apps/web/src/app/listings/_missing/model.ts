/** Not listed yet, Make ready and Ready per market: the wire of `/api/products-tabs/missing` and `/markets`. Pure. */
export type MissId = 'category' | 'text' | 'photo' | 'code' | 'price' | 'stock' | 'name' | 'review' | 'rules' | 'asked' | 'ship' | 'check'
export interface GapRow {
  id: string; name: string; sku: string; colours: string; photo: string | null; sizes: number; productIds: string[]; sold: number; soldAt: string | null; note: string | null
  priceCents: number | null; keepCents: number | null; here: number; amazon: number; miss: Array<{ id: MissId; label: string }>; also: string[]
}
export interface SpotChip { key: string; channel: string; market: string; name: string; currency: string; accountId: string; n: number }
export interface MissingPage { spots: SpotChip[]; spot: string | null; rows: GapRow[]; never: Array<{ id: string; name: string; sku: string; photo: string | null; by: string | null; at: string }>; at: string; hidden?: boolean }
export type Job = 'ready' | 'text' | 'category' | 'more' | 'stock'
const only = (r: GapRow, id: MissId) => r.miss.length === 1 && r.miss[0].id === id
/** Every row stands on one card. */
export const inJob = (r: GapRow, job: Job): boolean => (job === 'ready' ? !r.miss.length : job === 'more' ? r.miss.length > 0 && !only(r, 'text') && !only(r, 'category') && !only(r, 'stock') : only(r, job))
export const shown = (rows: readonly GapRow[], job: Job | null, q: string) => { const words = q.trim().toLowerCase(); return rows.filter((r) => (!job || inJob(r, job)) && (!words || `${r.name} ${r.sku} ${r.colours}`.toLowerCase().includes(words))) }

export interface ReadyCheck { id: 'category' | 'text' | 'photo' | 'price' | 'stock' | 'code' | 'shipping' | 'returns' | 'ship' | 'rules' | 'asked' | 'check'; label: string; ok: boolean; words: string; locked?: string; act?: { label: string; to: 'texts' | 'images' | 'pricing' | 'sheet' | 'codes' | 'mapping' } }
export interface CategoryOption { id: string; name: string; path: string; like: number; of: number }
export interface AskedFact { field: string; label: string; options: Array<{ value: string; label: string }> | null; value: string; from: string | null; /** The product says it in another language: it stands beside the empty box, never in it. */ other?: { words: string; language: string }; max?: number }
export interface ReadyView {
  id: string; name: string; sku: string; colours: number; sizes: number; spot: string; channel: string; market: string; accountId: string; place: string; language: string; checks: ReadyCheck[]; missing: number
  category: { current: { id: string; name: string } | null; own: boolean; options: CategoryOption[] } | null; facts: AskedFact[]
  preview: { photo: string | null; title: string; translated: boolean; priceCents: number | null; currency: string; sizes: Array<{ label: string; out: boolean }>; out: string | null }
  also: Array<{ spot: string; place: string; language: string; accountId: string; ready: boolean }>; productIds: string[]
}

/** The facts as the server reads them now; what the person typed before stays where the place still asks it and nothing stands. */
export const keptTyped = (facts: readonly AskedFact[], typed: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(facts.map((f) => [f.field, typed[f.field]?.trim() ? typed[f.field] : f.value]))

export type CellTone = 'ok' | 'warn' | 'bad' | 'off'
export interface Cell { t: string; tone: CellTone; sub?: string }
export interface MarketRow {
  spot: string; channel: string; market: string; accountId: string; name: string; state: { word: string; tone: 'success' | 'danger' | 'info' | 'neutral' | 'warning'; sub: string }
  text: Cell; photos: Cell; price: Cell; sizes: Cell; asked: Cell; papers: Cell; customs: Cell; act: { kind: 'open' | 'fix' | 'publish' | 'ready' | 'here'; label: string; primary?: boolean }
}
export interface MarketsView { id: string; name: string; sku: string; brand: string | null; photo: string | null; colours: number; sizes: number; rows: MarketRow[]; counts: { live: number; stuck: number; notListed: number }; paper: { words: string; more: string; tone: 'warning' | 'danger' } | null; papers: number; at: string; productIds: string[] }
export const CELLS = [['Text', 'text'], ['Photos', 'photos'], ['Price', 'price'], ['Sizes on sale', 'sizes'], ['Facts it asks', 'asked'], ['Papers', 'papers'], ['Customs code', 'customs']] as const

/** Where the rules of a channel are downloaded. */
export const rulesOf = (at: { channel: string; market: string }) => `/channels/mapping?${new URLSearchParams({ channel: at.channel, market: at.market })}`
/** How many of the missing things have room beside each other in a row, by their words, in `room` pixels; "+2" takes its place when there are more. */
export function missThatFit(miss: ReadonlyArray<{ id: string; label: string }>, room = 226): number {
  const wide = miss.map((m) => m.label.length * 6 + (m.id === 'stock' || m.id === 'check' ? 0 : 20) + (m.id === 'text' ? 18 : 0) + 6)
  let n = 0, used = 0
  while (n < miss.length && used + wide[n] + (n + 1 < miss.length ? 34 : 0) <= room) used += wide[n++]
  return Math.max(n, 1)
}
/** "2 to 6 things", "2 things", "1 thing". */
export function fromTo(counts: readonly number[]): string {
  const low = Math.min(...counts), high = Math.max(...counts)
  return low === high ? `${low} ${low === 1 ? 'thing' : 'things'}` : `${low} to ${high} things`
}
/** What the button of a missing thing says to a screen reader. */
export const missWords = (m: { id: MissId; label: string }, name: string) => (m.id === 'review' ? `${m.label}: ${name}` : `${m.label} is missing for ${name}`)
/** The studio on the page of this place. */
export const studioAt = (id: string, at: { channel: string; market: string; accountId: string }, tab = 'sheet') => `/products/${id}/edit/studio?${new URLSearchParams({ tab, scope: at.channel, market: at.market, account: at.accountId })}`
/** "eBay asks for 8 things: 7 are there, 1 is missing." */
export function asksWords(channel: string, checks: readonly ReadyCheck[]): string {
  const missing = checks.filter((c) => !c.ok).length, there = checks.length - missing
  return `${channel} asks for ${checks.length} things: ${missing ? `${there} ${there === 1 ? 'is' : 'are'} there, ${missing} ${missing === 1 ? 'is' : 'are'} missing` : 'all are there'}.`
}
