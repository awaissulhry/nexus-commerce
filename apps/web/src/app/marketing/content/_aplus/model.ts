/** Content › A+ content and Brand Story — what the server gives, and the pure work of the editor: places, undo, words. */
export type AplusKind = 'aplus' | 'story'
export type DocState = 'live' | 'checking' | 'refused' | 'draft' | 'sending' | 'approved' | 'unknown'
/** Amazon's own words with their place: the module (from 0) and the field in it. */
export interface AmazonWords { words: string; module: number | null; field: string | null }
export interface CellView { id: string; state: DocState; at: string | null; revision: number; words: AmazonWords[]; note: string | null; buyersSee?: string | null; seeUrl: string | null }
export interface DocLine { id: string; name: string; brand: string | null; photo: string | null; premium: boolean; modules: number; products: number; productNames: string; asins: number; cells: Record<string, CellView> }
export interface Market { code: string; name: string; language: string; host: string; readAt: string | null; documents: number; state: string | null; error: string | null }
export interface AiState { translate: string | null; altText: string | null; voice: string | null }
export interface Without { productId: string; name: string; photo: string | null; asins: number; markets: string[]; like: { id: string; name: string } | null }
export interface AplusList { markets: Market[]; docs: DocLine[]; without: Without[]; withoutTotal: number; readOnce: boolean; send: { mode: string; why: string | null }; brands: string[]; ai: AiState }

export type Json = unknown
export interface Module { type: string; payload: Record<string, Json> }
export interface PictureInfo { url: string | null; width: number | null; height: number | null; name: string; alt?: Record<string, string> }
export interface Check { id: string; tone: 'bad' | 'note' | 'ok'; title: string; words: string; module: number | null; path: string | null; fix?: { kind: 'alt' } | { kind: 'word'; from: string; to: string } | { kind: 'products' } }
export interface SendView { id: string; docId: string; status: string; message: string | null; messages: AmazonWords[]; startedAt: string; finishedAt: string | null }
export interface ShownOn { productId: string | null; name: string; photo: string | null; asins: string[] }
export interface DocView {
  id: string; group: string; kind: 'APLUS' | 'BRAND_STORY'; name: string; brand: string | null; market: string; marketName: string; host: string; locale: string; language: string; revision: number; premium: boolean
  cell: CellView; changedAt: string | null; atAmazon: boolean; modules: Module[]; asins: string[]; english: Record<string, string>; pictures: Record<string, PictureInfo>; shownOn: ShownOn[]
  countries: Array<{ market: string; name: string; language: string; id: string | null; state: DocState | null }>; checks: Check[]; send: { why: string | null; last: SendView | null }
}
export interface Field { name: string; kind: string; required: boolean; max?: number; min?: number; values?: string[]; slot?: { minWidth: number; minHeight: number }; size?: [number, number]; wrapper?: string; form?: 'string' | 'text'; of?: Field; fields?: Field[] }
export interface Kind { type: string; tier: 'STANDARD' | 'PREMIUM' | 'BRAND_STORY'; key: string; about: string; name: string; fields: Field[]; empty: Record<string, Json> }
export interface Kinds { kinds: Kind[]; most: Record<Kind['tier'], number> }
export interface SendPreview { id: string; revision: number; marketName: string; host: string; name: string; open: number; replaces: number | null; readAt: string | null; now: { id: string; name: string; at: string | null; modules: Module[]; pictures: Record<string, PictureInfo> } | null; others: Array<{ name: string; asins: number }>; keys: string[]; changed: number[]; why: string | null }
export interface CopyText { module: number; path: string; kind: 'text' | 'alt'; max: number; from: string; text: string; english: string }

// ── The states, in words ────────────────────────────────────────────────────────────────────────────
export type StateFilter = 'refused' | 'checking' | 'draft' | 'live' | 'missing' | 'unknown' | 'approved'
export const STATES: Record<DocState, { word: string; short: string; tone: 'danger' | 'info' | 'neutral' | 'success' | 'warning'; filter: StateFilter }> = {
  refused: { word: 'Refused', short: 'Refused', tone: 'danger', filter: 'refused' }, checking: { word: 'Checking at Amazon', short: 'Checking', tone: 'info', filter: 'checking' },
  sending: { word: 'On its way', short: 'On its way', tone: 'info', filter: 'checking' }, draft: { word: 'Draft', short: 'Draft', tone: 'neutral', filter: 'draft' },
  live: { word: 'Live', short: 'Live', tone: 'success', filter: 'live' }, approved: { word: 'Approved', short: 'Approved', tone: 'info', filter: 'approved' }, unknown: { word: 'Not known', short: 'Not known', tone: 'warning', filter: 'unknown' },
}
export const FILTERS: Array<{ id: StateFilter; label: string; rare?: boolean }> = [{ id: 'refused', label: 'Refused' }, { id: 'unknown', label: 'Not known', rare: true }, { id: 'checking', label: 'Checking at Amazon' }, { id: 'draft', label: 'Draft' }, { id: 'approved', label: 'Approved, not shown', rare: true }, { id: 'live', label: 'Live' }, { id: 'missing', label: 'Missing' }]
const filterOf = (cell: CellView | undefined): StateFilter => (cell ? STATES[cell.state].filter : 'missing')
export const cellFits = (cell: CellView | undefined, filter: StateFilter | null) => filter !== null && filterOf(cell) === filter
/** Every chip counts the cells of the table (a document in a country), so the numbers add up to the table. */
export const countCells = (docs: readonly DocLine[], markets: readonly Pick<Market, 'code'>[]): Record<StateFilter, number> => { const out: Record<StateFilter, number> = { refused: 0, checking: 0, draft: 0, live: 0, missing: 0, unknown: 0, approved: 0 }; for (const d of docs) for (const m of markets) out[filterOf(d.cells[m.code])]++; return out }
export const docsThatFit = (docs: readonly DocLine[], markets: readonly Pick<Market, 'code'>[], filter: StateFilter | null, text: string) => { const q = text.trim().toLowerCase(); return docs.filter(d => (!filter || markets.some(m => cellFits(d.cells[m.code], filter))) && (!q || `${d.name} ${d.brand ?? ''} ${d.productNames}`.toLowerCase().includes(q))) }
/** The country a copy starts from: a live one first, in the order of the markets. */
export const copyFrom = (cells: Record<string, CellView | undefined>, markets: readonly Pick<Market, 'code'>[], not?: string): string | null => { const have = markets.map(m => m.code).filter(c => c !== not && cells[c]); return have.find(c => cells[c]!.state === 'live') ?? have[0] ?? null }

// ── Places inside a module: `block1.body.textList[0].value` ─────────────────────────────────────────
type Step = string | number
export const stepsOf = (path: string): Step[] => [...path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map(m => (m[2] !== undefined ? Number(m[2]) : m[1]))
export const readAt = (value: Json, path: string): Json => stepsOf(path).reduce<Json>((node, step) => (node === null || typeof node !== 'object' ? undefined : (node as Record<Step, Json>)[step]), value)
/** A copy with one place changed; what is missing on the way is made. `undefined` takes the place out. */
export function writeAt<T>(value: T, path: string, next: Json): T {
  const go = (node: Json, steps: Step[]): Json => {
    if (!steps.length) return next
    const [step, ...rest] = steps, list = typeof step === 'number', copy: Json = Array.isArray(node) ? [...node] : node && typeof node === 'object' ? { ...(node as object) } : list ? [] : {}
    const inner = go((copy as Record<Step, Json>)[step], rest)
    if (inner === undefined && !rest.length) { if (Array.isArray(copy) && list) copy.splice(step, 1); else delete (copy as Record<Step, Json>)[step] } else (copy as Record<Step, Json>)[step] = inner
    return copy
  }
  return go(value, stepsOf(path)) as T
}
interface Line { value: string; decoratorSet?: Json }
/** A paragraph as one text: Amazon keeps it line by line. A line nobody changed keeps its bold and links. */
export const paragraphText = (value: Json): string => { const lines = (value as { textList?: Line[] } | undefined)?.textList; return Array.isArray(lines) ? lines.map(l => l?.value ?? '').join('\n') : '' }
export const paragraphOf = (text: string, old: Json): { textList: Line[] } => { const before = (old as { textList?: Line[] } | undefined)?.textList ?? []; return { textList: text.split('\n').map((value, i) => { const same = before[i]?.value === value ? before[i] : before.find(l => l?.value === value); return same ? { ...same } : { value } }) } }
/** Positions are counted again after a line was added, moved or taken out. */
export const numbered = (items: Json[], wrapper?: string): Json[] => items.map((item, i) => { const inner = (wrapper ? (item as Record<string, Json>)[wrapper] : item) as Record<string, Json> | undefined; if (!inner || typeof inner !== 'object' || !('position' in inner)) return item; const next = { ...inner, position: i + 1 }; return wrapper ? { [wrapper]: next } : next })

// ── Every text and every picture of a module, in its own order ──────────────────────────────────────
export interface PicturePlace { path: string; name: string; value: Record<string, Json>; slot: { minWidth: number; minHeight: number } }
export function picturesOf(fields: readonly Field[], payload: Json, base = ''): PicturePlace[] {
  return fields.flatMap(f => { const path = base ? `${base}.${f.name}` : f.name, value = readAt(payload, f.name); return inField(f, value, path) })
}
function inField(f: Field, value: Json, path: string): PicturePlace[] {
  if (f.kind === 'image') return value && typeof value === 'object' ? [{ path, name: f.name, value: value as Record<string, Json>, slot: f.slot ?? { minWidth: 1, minHeight: 1 } }] : []
  if (f.kind === 'object') return picturesOf(f.fields ?? [], value, path)
  if (f.kind === 'list' && Array.isArray(value) && f.of) return value.flatMap((item, i) => inField({ ...f.of!, name: '' }, f.wrapper ? readAt(item, f.wrapper) : item, `${path}[${i}]${f.wrapper ? `.${f.wrapper}` : ''}`))
  return []
}
/** The number a picture is known by: a file of the library, or Amazon's own number. */
export const pictureKey = (value: Json): string | null => { const v = value as Record<string, unknown> | undefined; return typeof v?.assetId === 'string' ? v.assetId : typeof v?.uploadDestinationId === 'string' ? v.uploadDestinationId : null }
export const pictureUrl = (value: Json, pictures: Record<string, PictureInfo>): string | null => { const v = value as Record<string, unknown> | undefined, key = pictureKey(value); return key ? pictures[key]?.url ?? null : typeof v?.url === 'string' ? v.url : null }

const NAMES: Record<string, string> = {
  headline: 'Title', title: 'Title', subheadline: 'Small title', subtitle: 'Small title', descriptionHeadline: 'Title of the text', specificationHeadline: 'Title of the details', body: 'Text', description: 'Text', bodyText: 'Text', mainDescription: 'Text', slogan: 'Text', footer: 'Text below', caption: 'Line under the picture',
  navText: 'Word on the tab', buttonText: 'Word on the button', productTitle: 'Product name', label: 'What', specKey: 'What', specValue: 'Value', metricName: 'Line', metricValue: 'Value', additionalInfo: 'More about this line', question: 'Question', answer: 'Answer', text: 'Point', value: 'Text', brandStoreId: 'Number of the brand store',
  image: 'Picture', desktopImage: 'Picture for the computer', mobileImage: 'Picture for the phone', companyLogo: 'Logo', logoImage: 'Logo', productImage: 'Product picture', video: 'Video', heroVideo: 'Video', asin: 'ASIN', productAsin: 'ASIN',
}
export const fieldWords = (name: string) => NAMES[name] ?? name.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())
export const CHOICES: Record<string, { label: string; values: Record<string, string> }> = {
  overlayColorType: { label: 'Box', values: { DARK: 'Dark', LIGHT: 'Light' } }, colorType: { label: 'Colours', values: { DARK: 'Dark', LIGHT: 'Light' } }, imagePositionType: { label: 'Picture', values: { LEFT: 'Left', RIGHT: 'Right' } }, positionType: { label: 'Picture', values: { LEFT: 'Left', RIGHT: 'Right' } },
  comparisonType: { label: 'This line shows', values: { checkbox: 'A tick', 'input-field': 'Words' } }, tableCount: { label: 'Tables', values: { '1': 'One', '2': 'Two side by side' } }, columnCount: { label: 'Tables', values: { '1': 'One', '2': 'Two side by side' } },
  showATC: { label: 'Cart button', values: { true: 'Show', false: 'Hide' } }, showPrices: { label: 'Prices', values: { true: 'Show', false: 'Hide' } }, showReviews: { label: 'Reviews', values: { true: 'Show', false: 'Hide' } }, highlight: { label: 'This product', values: { true: 'Stands out', false: 'Like the others' } },
}

/** How a kind stands on Amazon's page: the words over the picture, beside it, or below it. */
export type Layout = 'over' | 'side' | 'quad' | 'sidebar' | 'marks' | 'specs' | 'logo' | 'stack'
const LAYOUTS: Record<string, Layout> = {
  STANDARD_IMAGE_TEXT_OVERLAY: 'over', PREMIUM_FULL_BACKGROUND_TEXT: 'over', BRAND_STORY_IMAGE_WITH_LOGO: 'over', PREMIUM_IMAGE_CAROUSEL: 'over', PREMIUM_NAVIGATION_CAROUSEL: 'over', PREMIUM_REGIMEN_CAROUSEL: 'over',
  STANDARD_SINGLE_SIDE_IMAGE: 'side', STANDARD_SINGLE_IMAGE_HIGHLIGHTS: 'side', STANDARD_SINGLE_IMAGE_SPECS_DETAIL: 'side', PREMIUM_IMAGE_TEXT: 'side', PREMIUM_VIDEO_TEXT: 'side', STANDARD_MULTIPLE_IMAGE_TEXT: 'side', PREMIUM_VIDEO_IMAGE_CAROUSEL: 'side', BRAND_STORY_MEDIA_ASSET: 'side',
  STANDARD_FOUR_IMAGE_TEXT_QUADRANT: 'quad', STANDARD_IMAGE_SIDEBAR: 'sidebar', PREMIUM_HOTSPOT_IMAGE: 'marks', PREMIUM_HOTSPOT_IMAGE_TEXT: 'marks', STANDARD_TECH_SPECS: 'specs', PREMIUM_TECH_SPECS: 'specs', STANDARD_COMPANY_LOGO: 'logo', BRAND_STORY_ABOUT: 'logo',
}
export const layoutOf = (type: string): Layout => LAYOUTS[type] ?? 'stack'
/** The little drawing of a kind: columns, and what stands in each cell (`p` a picture, `t` text). */
export const SKETCHES: Record<string, [cols: string, cells: string]> = {
  STANDARD_IMAGE_TEXT_OVERLAY: ['1fr', 'p'], STANDARD_HEADER_IMAGE_TEXT: ['1fr', 'pt'], STANDARD_SINGLE_SIDE_IMAGE: ['1fr 1fr', 'pt'], STANDARD_THREE_IMAGE_TEXT: ['1fr 1fr 1fr', 'ppp'], STANDARD_FOUR_IMAGE_TEXT: ['1fr 1fr 1fr 1fr', 'pppp'], STANDARD_FOUR_IMAGE_TEXT_QUADRANT: ['1fr 1fr', 'pppp'], STANDARD_SINGLE_IMAGE_HIGHLIGHTS: ['2fr 1fr', 'pt'], STANDARD_SINGLE_IMAGE_SPECS_DETAIL: ['1fr 1fr 1fr', 'ptt'], STANDARD_IMAGE_SIDEBAR: ['1fr 1fr .7fr', 'ptp'], STANDARD_MULTIPLE_IMAGE_TEXT: ['2fr 1fr', 'pt'], STANDARD_COMPARISON_TABLE: ['1fr 1fr 1fr', 'ttt'], STANDARD_TECH_SPECS: ['1fr 2fr', 'tt'], STANDARD_TEXT: ['1fr', 't'], STANDARD_PRODUCT_DESCRIPTION: ['1fr', 't'], STANDARD_COMPANY_LOGO: ['1fr', 'p'],
  PREMIUM_IMAGE_TEXT: ['1fr 1fr', 'pt'], PREMIUM_TEXT: ['1fr', 't'], PREMIUM_FULL_BACKGROUND_TEXT: ['1fr', 'p'], PREMIUM_FULL_BACKGROUND_IMAGE: ['1fr', 'p'], PREMIUM_FOUR_COLUMN_IMAGES: ['1fr 1fr 1fr 1fr', 'pppp'], PREMIUM_DUAL_IMAGE_TEXT: ['1fr 1fr', 'pp'], PREMIUM_IMAGE_CAROUSEL: ['4px 1fr 4px', 'ppp'], PREMIUM_NAVIGATION_CAROUSEL: ['4px 1fr 4px', 'ppp'], PREMIUM_REGIMEN_CAROUSEL: ['4px 1fr 4px', 'ppp'], PREMIUM_THREE_COLUMN_COMPARISON: ['1fr 1fr 1fr', 'ttt'], PREMIUM_COMPARISON_CAROUSEL: ['1fr 1fr 1fr', 'ttt'], PREMIUM_COMPARISON_SCROLLER: ['1fr 1fr 1fr 1fr', 'tttt'], PREMIUM_HOTSPOT_IMAGE: ['1fr', 'p'], PREMIUM_HOTSPOT_IMAGE_TEXT: ['1fr 2fr', 'tp'], PREMIUM_FAQ: ['1fr', 't'], PREMIUM_TECH_SPECS: ['1fr 2fr', 'tt'], PREMIUM_VIDEO_TEXT: ['1fr 1fr', 'pt'], PREMIUM_HERO_VIDEO: ['1fr', 'p'], PREMIUM_VIDEO_IMAGE_CAROUSEL: ['4px 1fr 4px', 'ppp'],
  BRAND_STORY_IMAGE_WITH_LOGO: ['1fr', 'p'], BRAND_STORY_FOUR_ASIN: ['1fr 1fr', 'pppp'], BRAND_STORY_MEDIA_ASSET: ['1fr 1fr', 'pt'], BRAND_STORY_ABOUT: ['1fr', 'pt'], BRAND_STORY_QUESTIONS: ['1fr', 't'],
}

// ── The compare tables: four kinds, one shape ───────────────────────────────────────────────────────
export interface Compare { products: Array<{ path: string; title: string; asin: string; pictures: string[]; pictureNames: string[] }>; rows: Array<{ label: string | null; cells: string[]; cellPaths: 'text' | 'item' | 'paragraph' | 'plain'; type: string | null; info: string | null; labelPlain: boolean }>; productList: string; rowList: string }
export function compareOf(type: string, payload: Json): Compare | null {
  const list = (path: string) => { const v = readAt(payload, path); return Array.isArray(v) ? v : [] }
  if (type === 'STANDARD_COMPARISON_TABLE') {
    const products = list('productColumns'), rows = list('metricRowLabels')
    const at = (col: number, position: number, i: number) => { const metrics = (products[col] as { metrics?: Array<{ position?: number }> } | undefined)?.metrics ?? [], found = metrics.findIndex(m => m?.position === position); return `productColumns[${col}].metrics[${found >= 0 ? found : Math.max(i, metrics.length)}].value` }
    return { productList: 'productColumns', rowList: 'metricRowLabels', products: products.map((_, i) => ({ path: `productColumns[${i}]`, title: `productColumns[${i}].title`, asin: `productColumns[${i}].asin`, pictures: [`productColumns[${i}].image`], pictureNames: ['image'] })),
      rows: rows.map((row, r) => ({ label: `metricRowLabels[${r}].value`, labelPlain: true, cells: products.map((_, c) => at(c, (row as { position?: number }).position ?? r + 1, r)), cellPaths: 'plain', type: null, info: null })) }
  }
  if (type === 'PREMIUM_THREE_COLUMN_COMPARISON') {
    const products = list('comparisonProducts'), rows = list('comparisonRows')
    return { productList: 'comparisonProducts', rowList: 'comparisonRows', products: products.map((_, i) => ({ path: `comparisonProducts[${i}]`, title: `comparisonProducts[${i}].productTitle.value`, asin: `comparisonProducts[${i}].productAsin`, pictures: [`comparisonProducts[${i}].image`], pictureNames: ['image'] })),
      rows: rows.map((_, r) => ({ label: `comparisonRows[${r}].metricValues[0].metricName.value`, labelPlain: true, cells: products.map((_, c) => `comparisonRows[${r}].metricValues[${c}].metricValue`), cellPaths: 'paragraph', type: null, info: null })) }
  }
  if (type === 'PREMIUM_COMPARISON_CAROUSEL' || type === 'PREMIUM_COMPARISON_SCROLLER') {
    const large = type === 'PREMIUM_COMPARISON_CAROUSEL', rowList = large ? 'comparisonMetrics' : 'comparisonRows', products = list('comparisonProducts'), rows = list(rowList), names = large ? ['desktopImage', 'mobileImage'] : ['desktopImage']
    return { productList: 'comparisonProducts', rowList, products: products.map((_, i) => { const p = `comparisonProducts[${i}].comparisonProduct`; return { path: p, title: `${p}.productTitle.value`, asin: `${p}.productAsin`, pictures: names.map(n => `${p}.${n}`), pictureNames: names } }),
      rows: rows.map((_, r) => { const p = `${rowList}[${r}].comparisonRow`; return { label: `${p}.metricName.value`, labelPlain: true, cells: products.map((_, c) => `${p}.comparisonFields[${c}].comparisonField.value`), cellPaths: 'plain', type: `${p}.comparisonType.value`, info: large ? null : `${p}.additionalInfo.value` } }) }
  }
  return null
}
/** One product more in the table, or one less: every line of the table gets or loses its cell. */
export function withProduct(type: string, payload: Record<string, Json>, take: number | null, fresh: Json): Record<string, Json> {
  const table = compareOf(type, payload); if (!table) return payload
  const change = (list: Json[], add: Json) => (take === null ? [...list, add] : list.filter((_, i) => i !== take))
  if (type === 'STANDARD_COMPARISON_TABLE') { const rows = readAt(payload, 'metricRowLabels') as Array<{ position: number }>; return writeAt(payload, 'productColumns', numbered(change(readAt(payload, 'productColumns') as Json[], { ...(fresh as object), highlight: false, metrics: rows.map(r => ({ position: r.position, value: '' })) }))) }
  const wrapper = type === 'PREMIUM_THREE_COLUMN_COMPARISON' ? undefined : 'comparisonProduct', next = writeAt(payload, table.productList, numbered(change(readAt(payload, table.productList) as Json[], fresh), wrapper))
  return table.rows.reduce((p, _, r) => { const path = wrapper ? `${table.rowList}[${r}].comparisonRow.comparisonFields` : `${table.rowList}[${r}].metricValues`, cells = (readAt(p, path) as Json[]) ?? [], first = cells[0]; return writeAt(p, path, numbered(change(cells, wrapper ? { comparisonField: { position: cells.length + 1, value: '' } } : { ...(first as object), metricValue: { textList: [{ value: '' }] } }), wrapper ? 'comparisonField' : undefined)) }, next)
}
export function withRow(type: string, payload: Record<string, Json>, take: number | null): Record<string, Json> {
  const table = compareOf(type, payload); if (!table) return payload
  const rows = (readAt(payload, table.rowList) as Json[]) ?? []
  if (type === 'STANDARD_COMPARISON_TABLE') {
    const labels = rows as Array<{ position: number; value: string }>, next = take === null ? [...labels, { position: labels.length + 1, value: '' }] : labels.filter((_, i) => i !== take)
    const columns = (readAt(payload, 'productColumns') as Array<{ metrics?: Array<{ position: number; value: string }> }>).map(c => ({ ...c, metrics: next.map((l, i) => ({ position: i + 1, value: take === null && i === next.length - 1 ? '' : c.metrics?.find(m => m.position === l.position)?.value ?? '' })) }))
    return { ...payload, metricRowLabels: next.map((l, i) => ({ ...l, position: i + 1 })), productColumns: columns }
  }
  const blank = (value: Json): Json => (typeof value === 'string' ? '' : Array.isArray(value) ? value.map(blank) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'position' || k === 'comparisonType' ? v : blank(v)])) : value)
  return writeAt(payload, table.rowList, numbered(take === null ? [...rows, blank(rows[rows.length - 1])] : rows.filter((_, i) => i !== take), type === 'PREMIUM_THREE_COLUMN_COMPARISON' ? undefined : 'comparisonRow'))
}

// ── Undo ────────────────────────────────────────────────────────────────────────────────────────────
export interface Draft { name: string; modules: Module[]; asins: string[] }
export interface Track { past: Draft[]; now: Draft; next: Draft[]; /** What the last step changed, so letters of one text are one step. */ tag: string | null; at: number }
export const startTrack = (now: Draft): Track => ({ past: [], now, next: [], tag: null, at: 0 })
export function step(track: Track, now: Draft, tag: string | null, at: number): Track {
  const same = tag !== null && tag === track.tag && at - track.at < 1500
  return { past: same ? track.past : [...track.past, track.now].slice(-100), now, next: [], tag, at }
}
export const undo = (t: Track): Track => (t.past.length ? { past: t.past.slice(0, -1), now: t.past[t.past.length - 1], next: [t.now, ...t.next], tag: null, at: 0 } : t)
export const redo = (t: Track): Track => (t.next.length ? { past: [...t.past, t.now], now: t.next[0], next: t.next.slice(1), tag: null, at: 0 } : t)
export const moved = <T,>(list: readonly T[], from: number, to: number): T[] => { const out = [...list], [item] = out.splice(from, 1); out.splice(Math.max(0, Math.min(out.length, to)), 0, item); return out }

/** The short word under a module in the list: what is open there. */
export const openWord = (checks: readonly Check[], module: number): string | null => { const c = checks.find(x => x.module === module && x.tone === 'bad'); return !c ? null : c.fix?.kind === 'alt' ? 'No alt text' : c.fix?.kind === 'word' ? 'Word to avoid' : c.title }
/** What a person calls a module: its first title, else its first text, else its kind. */
export function moduleTitle(kind: Kind | undefined, payload: Json): string {
  const texts: Array<{ title: boolean; text: string }> = []
  const walk = (fields: readonly Field[], value: Json) => { for (const f of fields) { const v = readAt(value, f.name); if (f.kind === 'text') { const t = (v as { value?: string } | undefined)?.value?.trim(); if (t) texts.push({ title: /headline|title|navText/i.test(f.name), text: t }) } else if (f.kind === 'paragraph') { const t = paragraphText(v).trim(); if (t) texts.push({ title: false, text: t }) } else if (f.kind === 'object') walk(f.fields ?? [], v); else if (f.kind === 'list' && Array.isArray(v) && f.of?.fields) v.forEach(item => walk(f.of!.fields!, f.wrapper ? readAt(item, f.wrapper) : item)) } }
  if (kind) walk(kind.fields, payload)
  const best = (texts.find(t => t.title) ?? texts[0])?.text
  return best ? (best.length > 34 ? `${best.slice(0, 33).trimEnd()}…` : best) : kind?.name ?? 'Module'
}
export const PAGE_TITLE: Record<string, string> = { it: 'Descrizione prodotto del produttore', de: 'Produktbeschreibung des Herstellers', fr: 'Description du fabricant', es: 'Descripción del fabricante', en: 'From the manufacturer', nl: 'Beschrijving van de fabrikant', pl: 'Opis producenta', sv: 'Från tillverkaren' }
export const STORY_TITLE: Record<string, string> = { it: 'Dal marchio', de: 'Von der Marke', fr: 'De la marque', es: 'De la marca', en: 'From the brand', nl: 'Van het merk', pl: 'Od marki', sv: 'Från varumärket' }
