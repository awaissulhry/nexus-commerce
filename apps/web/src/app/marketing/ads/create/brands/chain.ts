/**
 * Sponsored Brands and Display: what the form holds, and how the campaign is made. Pure, but for the `send` that is given in.
 *
 * Amazon takes such a campaign piece by piece: campaign, ad group, banner (or products), words (or who sees it). Each piece is a
 * write of its own with its own key, so:
 *
 *   an answer that got lost   stops here; the same piece is asked for again with the same key, never made twice
 *   a piece that is refused   stops here; what is there stays, nothing is deleted, and "Finish it" makes only what is missing
 *   what is there             stands in the form (`made`), so the draft knows it too and can finish it on another day
 */
import type { AdsStartAt, AdsStartPart } from '@nexus/shared/ads-makers'
import { placeStops, type PlaceFormPart } from '../_makers/common'
import type { Outcome } from '../_makers/launch'
import { amount, bidWhy, dayWhy, type Stop, type Word } from '../_makers/plans'

export type BannerKind = 'manualCollection' | 'productCollection'
/** What Amazon takes in each kind; the server checks the same before anything is made. */
export const BANNER: Readonly<Record<BannerKind, { title: string; says: string; least: number; most: number; letters: number }>> = {
  manualCollection: { title: 'Products I pick', says: 'Logo, title (32 letters) and 3 to 10 products.', least: 3, most: 10, letters: 32 },
  productCollection: { title: 'The older kind', says: 'Logo, headline (50 letters) and up to 3 products. Amazon ends it one day.', least: 1, most: 3, letters: 50 },
}
export const LOOKED = [7, 14, 30, 60, 90] as const

/** The pieces that are at Amazon already. `done`: the products, words and pages of the last pieces, one key for each. */
export interface BrandMade { startId: string | null; campaignId: string; name: string; on: boolean; adGroupId: string | null; adId: string | null; done: string[] }
export interface BrandForm extends PlaceFormPart {
  bid: string; day: string; startAt: AdsStartAt
  kind: BannerKind; text: string; words: Word[]
  who: 'pages' | 'people'; guard: boolean; rivals: string; days: number
  made: BrandMade | null
}
export const brandStart = (): BrandForm => ({ market: '', group: '', portfolio: '', products: [], bid: '', day: '', startAt: 'paused', kind: 'manualCollection', text: '', words: [], who: 'pages', guard: true, rivals: '', days: 30, made: null })

export interface BrandTemplate { brandName: string; logoAssetId?: string; landingType: string; landingUrl?: string; sourceCampaign: string }
export const usable = (t: BrandTemplate | null): t is BrandTemplate => !!t?.brandName && !!t.logoAssetId

/** The product numbers in a text, and the lines that hold none. */
export function asinsIn(text: string): { asins: string[]; lost: string[] } {
  const lines = text.split(/[\n,;]/).map((l) => l.trim()).filter(Boolean), found = lines.map((l) => l.toUpperCase().match(/\bB0[A-Z0-9]{8}\b/g) ?? [])
  return { asins: [...new Set(found.flat())], lost: lines.filter((_, i) => !found[i]!.length) }
}
/** Words that Amazon's own rules for a banner do not take without a proof. Nexus cannot know before; it says so. */
const CLAIMS = /(^|[^\p{L}])(best|no\.? ?1|n\.? ?1|#1|number one|top rated|free|cheapest|100 ?%|guaranteed)(?=$|[^\p{L}])/iu
export const claimIn = (text: string): string | null => CLAIMS.exec(text)?.[2] ?? null

export function brandStops(f: BrandForm, currency: string, display: boolean, template: BrandTemplate | null | undefined): Stop[] {
  const out = placeStops(f, 'who', 'Give the campaign a name'), low = bidWhy(f.bid, currency), day = dayWhy(f.day, currency), b = BANNER[f.kind], text = f.text.trim()
  if (low) out.push({ id: 'bid', step: 'who', words: `The start bid is not right. ${low}` })
  if (day) out.push({ id: 'day', step: 'who', words: `The budget is not right. ${day}` })
  if (display) {
    if (f.who === 'pages' && !f.guard && !asinsIn(f.rivals).asins.length) out.push({ id: 'aim', step: 'aim', words: 'Say who sees it: at least one product' })
    return out
  }
  if (template === null) out.push({ id: 'brand', step: 'banner', words: 'No banner in this market yet: Nexus has no logo to take' })
  if (f.products.length && f.products.length < b.least) out.push({ id: 'few', step: 'products', words: `This banner needs at least ${b.least} products` })
  if (!text) out.push({ id: 'text', step: 'banner', words: 'The banner needs a text' })
  else if (text.length > b.letters) out.push({ id: 'text', step: 'banner', words: `The text of the banner has ${text.length - b.letters} letters too many` })
  if (!f.words.length) out.push({ id: 'words', step: 'words', words: 'No words yet. Add at least one' })
  if (f.words.some((w) => w.bid.trim() && bidWhy(w.bid, currency))) out.push({ id: 'word-bid', step: 'words', words: 'A keyword has no right bid' })
  return out
}

// ── the pieces ───────────────────────────────────────────────────────────────

export const partNames = (display: boolean): string[] => (display ? ['Campaign', 'Ad group', 'Products', 'Who sees it'] : ['Campaign', 'Ad group', 'Banner', 'Words'])
const creative = (f: BrandForm, t: BrandTemplate | null) => ({ creativeType: f.kind, headline: f.text.trim(), asins: f.products.slice(0, BANNER[f.kind].most).map((p) => p.asin).filter(Boolean), brandName: t?.brandName, logoAssetId: t?.logoAssetId, landingType: t?.landingType, landingUrl: t?.landingUrl })
/** The campaign, and with it the names of the pieces that follow. The same body with `dryRun` is the look before it. */
export const campaignBody = (f: BrandForm, display: boolean, t: BrandTemplate | null) => ({
  name: f.group.trim(), type: display ? 'SD' : 'SB', marketplace: f.market, dailyBudgetEur: amount(f.day), startEnabled: f.startAt === 'full',
  ...(display ? { sdTactic: f.who === 'people' ? 'T00030' : 'T00020' } : {}),
  start: { maker: display ? 'sponsored-display' : 'sponsored-brands', parts: partNames(display).slice(1).map((part) => ({ part, state: 'waiting', why: null })), ...(display ? {} : { creative: creative(f, t) }) },
})
interface Item { key: string; says: string; path: string; body: object }
const items = (f: BrandForm, display: boolean, adGroupId: string): Item[][] => {
  const bid = amount(f.bid)
  if (!display) return [f.words.map((w) => ({ key: `w:${w.match}|${w.text.toLowerCase()}`, says: w.text, path: 'keywords/create', body: { adGroupId, keywordText: w.text, matchType: w.match, bidEur: amount(w.bid) ?? bid } }))]
  const target = (value: string, o: object = {}): Item => ({ key: `t:${value}`, says: value === 'exactProduct' ? 'People who looked' : value, path: 'targets/create', body: { adGroupId, kind: 'PRODUCT', value, bidEur: bid, ...o } })
  return [
    f.products.map((p) => ({ key: `p:${p.id}`, says: p.name || p.sku || p.asin, path: 'product-ads/create', body: { adGroupId, sku: p.sku || undefined, asin: p.asin || undefined } })),
    f.who === 'people' ? [target('exactProduct', { kind: 'AUDIENCE', audienceType: 'VIEWS_REMARKETING', lookbackDays: f.days })] : [...new Set([...asinsIn(f.rivals).asins, ...(f.guard ? f.products.map((p) => p.asin).filter(Boolean) : [])])].map((a) => target(a)),
  ]
}

export interface Answer { id?: string | null; externalCampaignId?: string | null; externalAdId?: string | null; startId?: string; reason?: string | null; error?: string; outcome?: string }
/** `limits`: it goes past a limit of the person's own, and waits for "Send anyway". */
export type Sent = Outcome<Answer> | { state: 'refused'; words: string; limits?: boolean }
export type Send = (id: string, path: string, body: object) => Promise<Sent>
export interface Went { made: BrandMade | null; parts: AdsStartPart[]; lost: boolean; /** Everything asked for is there. */ whole: boolean; limits: boolean }
export interface Step { part: number; done: number; of: number }

export async function makeBrand(f: BrandForm, display: boolean, t: BrandTemplate | null, send: Send, on: { made: (m: BrandMade) => void; step: (s: Step) => void }, past = false): Promise<Went> {
  const names = partNames(display), parts: AdsStartPart[] = names.map((part) => ({ part, state: 'waiting', why: null })), say = (i: number, state: AdsStartPart['state'], why: string | null = null) => { parts[i] = { part: names[i]!, state, why } }
  let made = f.made, limits = false
  const keep = (m: BrandMade) => { made = m; on.made(m) }, end = (lost: boolean): Went => ({ made, parts, lost, limits, whole: !lost && parts.every((p) => p.state === 'made' && !p.why) })
  const extra = past ? { confirmOwnLimits: true } : {}, stop = (i: number, r: Exclude<Sent, { state: 'done' }>): Went => {
    if (r.state === 'lost') return end(true)
    limits = 'limits' in r && !!r.limits; say(i, 'refused', r.words)
    for (let j = i + 1; j < parts.length; j++) say(j, 'waiting', j === 2 && display ? 'They need the ad group first' : j > 2 ? `They need the ${display ? 'products' : 'banner'} first` : `It needs the ${names[i]!.toLowerCase()} first`)
    return end(false)
  }
  on.step({ part: 0, done: 0, of: 1 })
  if (!made) {
    const r = await send('campaign', 'campaigns/create', campaignBody(f, display, t))
    if (r.state !== 'done') return stop(0, r)
    if (!r.body.externalCampaignId || !r.body.id) return stop(0, { state: 'refused', words: `${r.body.reason ?? 'Amazon did not take the campaign.'} Nexus keeps its name, so give it another one before you try again.` })
    keep({ startId: r.body.startId ?? null, campaignId: r.body.id, name: f.group.trim(), on: f.startAt === 'full', adGroupId: null, adId: null, done: [] })
  }
  say(0, 'made'); on.step({ part: 1, done: 0, of: 1 })
  if (!made!.adGroupId) {
    const r = await send('adgroup', 'adgroups/create', { campaignId: made!.campaignId, name: `${made!.name} - ad group`, defaultBidEur: amount(f.bid), ...extra })
    if (r.state !== 'done') return stop(1, r)
    if (!r.body.id) return stop(1, { state: 'refused', words: r.body.reason ?? 'Amazon did not take the ad group' })
    keep({ ...made!, adGroupId: r.body.id })
  }
  say(1, 'made')
  if (!display) {
    on.step({ part: 2, done: 0, of: 1 })
    if (!made!.adId) {
      const r = await send('banner', 'sb-creatives/create', { adGroupId: made!.adGroupId, ...creative(f, t) })
      if (r.state !== 'done') return stop(2, r)
      if (!r.body.id) return stop(2, { state: 'refused', words: r.body.reason ?? 'Amazon did not take the banner' })
      keep({ ...made!, adId: r.body.id })
    }
    say(2, 'made')
  }
  const lists = items(f, display, made!.adGroupId!)
  for (let l = 0; l < lists.length; l++) {
    const list = lists[l]!, i = parts.length - lists.length + l, bad: string[] = []
    for (let n = 0; n < list.length; n++) {
      const x = list[n]!
      on.step({ part: i, done: n, of: list.length })
      if (made!.done.includes(x.key)) continue
      const r = await send(x.key, x.path, { ...x.body, ...extra })
      if (r.state === 'lost') return end(true)
      if (r.state === 'refused') { bad.push(`${x.says}: ${r.words}`); if ('limits' in r && r.limits) limits = true; continue }
      keep({ ...made!, done: [...made!.done, x.key] })
    }
    const there = list.length - bad.length, why = bad.length ? `${bad.slice(0, 3).join('; ')}${bad.length > 3 ? `; and ${bad.length - 3} more` : ''}` : null
    if (!there) return stop(i, { state: 'refused', words: why ?? 'Nothing to send', limits })
    say(i, 'made', why && `${there} of ${list.length}. Not taken: ${why}`)
  }
  return end(false)
}
