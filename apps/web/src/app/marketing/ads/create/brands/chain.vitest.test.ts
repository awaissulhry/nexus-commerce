/** Sponsored Brands and Display: what holds the start, and the pieces one after the other. Made-up names. */
import { describe, expect, it } from 'vitest'
import { asinsIn, brandStart, brandStops, campaignBody, claimIn, makeBrand, type Answer, type BrandForm, type BrandMade, type Send, type Sent } from './chain'

const p = (n: number) => ({ id: `p${n}`, name: `Alfa ${n}`, sku: `A-${n}`, asin: `B0ALFA000${n}`, imageUrl: null, parentId: null, stock: 1 })
const form = (o: Partial<BrandForm> = {}): BrandForm => ({ ...brandStart(), market: 'IT', group: 'Alfa banner', bid: '0.50', day: '20', products: [p(1), p(2), p(3)], text: 'Cool days', words: [{ text: 'alfa', match: 'EXACT', bid: '' }, { text: 'beta', match: 'PHRASE', bid: '0.70' }], ...o })
const T = { brandName: 'Alfa', logoAssetId: 'l', landingType: 'url', landingUrl: 'https://x.example', sourceCampaign: 'Old banner' }
const shop = (say: (id: string) => Sent | undefined = () => undefined) => {
  const sent: Array<{ id: string; path: string; body: Record<string, unknown> }> = []
  const send: Send = async (id, path, body) => { sent.push({ id, path, body: body as Record<string, unknown> }); return say(id) ?? { state: 'done', body: { id: `new-${id}`, externalCampaignId: 'x1', startId: 's1' } as Answer } }
  return { sent, send, ids: () => sent.map((x) => x.id) }
}
const run = async (f: BrandForm, display: boolean, s: ReturnType<typeof shop>, past = false) => { let made: BrandMade | null = f.made; const went = await makeBrand(f, display, T, s.send, { made: (m) => { made = m }, step: () => undefined }, past); return { ...went, kept: made } }

describe('what holds the start', () => {
  it('a banner needs its brand, 3 products, a text that fits and a word', () => {
    expect(brandStops(form(), 'EUR', false, T)).toEqual([]); expect(brandStops(form(), 'EUR', false, undefined)).toEqual([])
    expect(brandStops(form({ products: [p(1)], text: 'x'.repeat(40), words: [] }), 'EUR', false, null).map((s) => s.id)).toEqual(['brand', 'few', 'text', 'words'])
    expect(brandStops(form({ products: [p(1)], text: 'x'.repeat(40), kind: 'productCollection' }), 'EUR', false, T)).toEqual([])
  })
  it('Display needs somebody who sees it', () => {
    expect(brandStops(form({ text: '', words: [] }), 'EUR', true, undefined)).toEqual([]); expect(brandStops(form({ guard: false }), 'EUR', true, undefined).map((s) => s.id)).toEqual(['aim'])
    expect(brandStops(form({ guard: false, rivals: 'x B0RIVAL001' }), 'EUR', true, undefined)).toEqual([]); expect(brandStops(form({ guard: false, who: 'people' }), 'EUR', true, undefined)).toEqual([])
  })
  it('product numbers are found in a text, and the lines without one are named', () => expect(asinsIn('b0rival001\nsome jacket\nB0RIVAL002, B0RIVAL001')).toEqual({ asins: ['B0RIVAL001', 'B0RIVAL002'], lost: ['some jacket'] }))
  it('a claim is seen as a word of its own', () => { expect([claimIn('The best jacket'), claimIn('Nr. 1'), claimIn('Bestial freedom')]).toEqual(['best', null, null]); expect(claimIn('100% wool')).toBe('100%') })
})
describe('the pieces', () => {
  it('Brands: campaign, ad group, banner, each word with its own bid; paused unless the person says on', async () => {
    const s = shop(), r = await run(form(), false, s)
    expect(s.ids()).toEqual(['campaign', 'adgroup', 'banner', 'w:EXACT|alfa', 'w:PHRASE|beta']); expect(r).toMatchObject({ whole: true, lost: false }); expect(r.parts.map((x) => x.state)).toEqual(Array(4).fill('made'))
    expect(s.sent[0]!.body).toMatchObject({ type: 'SB', startEnabled: false, dailyBudgetEur: 20 }); expect(s.sent[0]!.body).not.toHaveProperty('biddingStrategy'); expect(s.sent[2]!.body).toMatchObject({ creativeType: 'manualCollection', brandName: 'Alfa', asins: ['B0ALFA0001', 'B0ALFA0002', 'B0ALFA0003'] })
    expect(s.sent.slice(3).map((x) => x.body.bidEur)).toEqual([0.5, 0.7]); expect(campaignBody(form({ startAt: 'full' }), false, T).startEnabled).toBe(true)
  })
  it('Display: products, then the pages, its own ones too; or the people who looked', async () => {
    const s = shop(); await run(form({ rivals: 'B0RIVAL001' }), true, s); expect(s.ids()).toEqual(['campaign', 'adgroup', 'p:p1', 'p:p2', 'p:p3', 't:B0RIVAL001', 't:B0ALFA0001', 't:B0ALFA0002', 't:B0ALFA0003']); expect(s.sent[0]!.body).toMatchObject({ type: 'SD', sdTactic: 'T00020' })
    const w = shop(); await run(form({ who: 'people', days: 14 }), true, w); expect(w.sent.at(-1)!.body).toMatchObject({ kind: 'AUDIENCE', value: 'exactProduct', audienceType: 'VIEWS_REMARKETING', lookbackDays: 14 }); expect(w.sent[0]!.body).toMatchObject({ sdTactic: 'T00030' })
  })
  it('a banner that is refused stops it; to finish it makes only what is missing', async () => {
    const s = shop((id) => (id === 'banner' ? { state: 'refused', words: 'the picture is too small' } : undefined)), r = await run(form(), false, s)
    expect(r.parts).toEqual([{ part: 'Campaign', state: 'made', why: null }, { part: 'Ad group', state: 'made', why: null }, { part: 'Banner', state: 'refused', why: 'the picture is too small' }, { part: 'Words', state: 'waiting', why: 'They need the banner first' }])
    const again = shop(), x = await run(form({ made: r.kept, group: 'Another name' }), false, again)
    expect(again.ids()).toEqual(['banner', 'w:EXACT|alfa', 'w:PHRASE|beta']); expect(x.whole).toBe(true)
  })
  it('a lost answer stops there; asked again, the campaign is not made a second time by this page', async () => {
    const s = shop((id) => (id === 'w:EXACT|alfa' ? { state: 'lost' } : undefined)), r = await run(form(), false, s); expect(r).toMatchObject({ lost: true, whole: false }); expect(s.ids().at(-1)).toBe('w:EXACT|alfa')
    const again = shop(); await run(form({ made: r.kept }), false, again); expect(again.ids()).toEqual(['w:EXACT|alfa', 'w:PHRASE|beta'])
  })
  it('some words are not taken: it runs with the others and says which; past an own limit it waits for a yes', async () => {
    const s = shop((id) => (id === 'w:PHRASE|beta' ? { state: 'refused', words: 'over your highest bid', limits: true } : undefined)), r = await run(form(), false, s)
    expect(r).toMatchObject({ whole: false, limits: true }); expect(r.parts[3]).toEqual({ part: 'Words', state: 'made', why: '1 of 2. Not taken: beta: over your highest bid' })
    const yes = shop(); await run(form({ made: r.kept }), false, yes, true); expect(yes.sent).toMatchObject([{ id: 'w:PHRASE|beta', body: { confirmOwnLimits: true } }])
  })
  it('a campaign that Amazon did not take makes nothing else', async () => {
    const s = shop(() => ({ state: 'done', body: { id: 'c', externalCampaignId: null, reason: 'Not sent to Amazon: stopped' } })), r = await run(form(), false, s)
    expect(s.ids()).toEqual(['campaign']); expect(r.kept).toBeNull(); expect(r.parts[0]).toMatchObject({ state: 'refused', why: expect.stringMatching(/stopped.*another one/) })
  })
})
