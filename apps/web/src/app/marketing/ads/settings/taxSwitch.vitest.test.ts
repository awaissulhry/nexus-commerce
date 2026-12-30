/** The switches "take the tax out of what ads may cost" and their window, as they are drawn. Made-up names and numbers. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { taxOffSays, type AdsTaxLook, type AdsTaxLookAnswer, type AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import { serverWords } from '../_shared/serverWords'

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => '/w/business_a/marketing/ads/settings', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => undefined, replace: () => undefined }), useParams: () => ({}) }))
vi.mock('@/design-system/components', async (original) => ({ ...(await original<typeof import('@/design-system/components')>()), Modal: (p: { title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) => createElement('section', null, p.title as never, p.subtitle as never, p.children as never, p.footer as never) }))
const { RatesNote, SwitchRow, TaxLook } = await import('./TaxSwitch'), { doneSays, doneTitle } = await import('./taxWords')

const nothing = () => undefined
const line = (id: string, withTax: number, withoutTax: number) => ({ id, name: `Lamp ${id}`, code: `L-${id}`, market: 'IT', limitTax: { withTax, withoutTax, held: null } })
const on: AdsTaxLook = {
  shop: 'AMAZON', to: 'on', seen: 's1', raises: false, counts: { down: 14, up: 0, toZero: 1, waits: 2 }, most: [line('a', 52, 41.6), line('b', 30, 14.6)], movers: [{ kind: 'rule', id: 'r', name: 'Bid to what it earns', mode: 'auto' }, { kind: 'brain', id: null, name: 'Nexus Brain', mode: 'stopped', campaigns: 3 }],
  markets: [{ market: 'DE', state: 'not_proven', taxPct: 19, down: 0, up: 0, same: 2 }, { market: 'IT', state: 'works', taxPct: 22, down: 14, up: 0, same: 1 }, { market: 'FR', state: 'no_rate', taxPct: null, down: 0, up: 0, same: 4 }], says: ['A target that you set for a product, a campaign or a word stays as it is.'],
}
const off: AdsTaxLook = {
  ...on, shop: 'EBAY', to: 'off', raises: true, counts: { down: 0, up: 3, toZero: 0, waits: 0, ratesOverNow: 2, ratesOverThen: 1 }, most: [{ ...line('a', 55.4, 37.4), ratePct: 45, firstRatePct: null }], movers: [{ kind: 'rule', id: 'r', name: 'To the limit', mode: 'auto', lifts: true }],
  markets: [{ market: 'IT', state: 'works', taxPct: 22, down: 0, up: 3, same: 0 }], lowered: { count: 1, lines: [{ id: 'x', item: '1001', name: 'Lamp a', fromPct: 60, toPct: 45, at: '2026-12-20T10:00:00.000Z' }] },
}
const draw = (look: AdsTaxLook, o: Partial<AdsTaxLookAnswer> = {}) => renderToStaticMarkup(createElement(TaxLook, { answer: { look, needs: null, who: [], ...o }, onAgain: nothing, onClose: nothing, onDone: nothing, onUnsure: nothing }))
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const button = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>)[^])*Yes, (?:take|put)[^<]*<\/button>/)![0]

it('🔴 an exchange rate that is missing: the page names the currency, and says nothing while all is well', () => {
  const draws = (rates?: string[]) => text(renderToStaticMarkup(createElement(RatesNote, { rates })))
  expect(draws(['Nexus has no exchange rate for SEK (Amazon Sweden).'])).toMatch(/An exchange rate is missing or too old.*no exchange rate for SEK \(Amazon Sweden\)/); expect(draws(['a', 'b'])).toContain('Exchange rates are missing or too old'); expect([draws(), draws([])]).toEqual(['', ''])
})

describe('the window before the tax goes out', () => {
  it('names the numbers: how many go down, and for each market how many go down, up, or stay, and why one keeps its number', () => {
    const t = text(draw(on))
    expect(t).toContain('Ads may cost less: 14 products get a lower number, biggest fall: Lamp a, 52% → 42%.')
    expect(t).toMatch(/Italy 22% tax goes out of the number 14 0 1/)
    expect(t).toMatch(/Germany Keeps the number of today: not proven yet that Amazon counts ad sales there without the tax 0 0 2/)
    expect(t).toMatch(/France Keeps the number of today: the tax rate is not known 0 0 4/)
    expect(t).toMatch(/The 2 products that change most, of 14/)
    expect(t).toMatch(/Lamp a L-a IT 52% 42%/)
    expect(t).toMatch(/Bid to what it earns Rule Alone Nexus Brain Bids for 3 campaigns Stands still now/)
  })
  it('🔴 it marks what goes down because of a loss, and names the product that loses', () => {
    const at = (id: string, withTax: number, withoutTax: number, names: string[], more = 0) => ({ id, campaign: 'Lamps', group: `Group ${id}`, market: 'IT', limitTax: { withTax, withoutTax, held: null, loses: names.length + more }, products: names.map((n) => ({ id: n, name: `Lamp ${n}`, code: `L-${n}` })), more })
    const one = text(draw({ ...on, losses: { count: 1, lines: [at('g1', 20, 0, ['b'])] } }))
    expect(one).toContain('One ad group goes down because of a loss'); expect(one).toContain('When one of them loses money, today that loss does not count. After this it does, so ads may cost less there.'); expect(one).toContain('Lamps · Group g1 Lamp b (L-b) loses money IT 20% 0%')
    const many = text(draw({ ...on, losses: { count: 12, lines: [at('g1', 20, 0, ['b', 'c', 'd'], 2), at('g2', 30, 12, ['b', 'c'])] } }))
    expect(many).toContain('12 ad groups go down because of a loss. The 2 that move most'); expect(many).toContain('Lamp b (L-b), Lamp c (L-c), Lamp d (L-d) and 2 more lose money'); expect(many).toContain('Lamp b (L-b) and Lamp c (L-c) lose money')
    expect(text(draw({ ...on, counts: { down: 0, up: 0, toZero: 0, waits: 14 }, losses: { count: 1, lines: [at('g1', 20, 0, ['b'])] } }))).toContain('One ad group would go down because of a loss, once its market is proven')
    const back = text(draw({ ...on, to: 'off', raises: true, counts: { down: 0, up: 14, toZero: 0, waits: 0 }, losses: { count: 1, lines: [at('g1', 20, 0, ['b'])] } })); expect(back).toContain('One ad group goes up because of a loss'); expect(back).toMatch(/loses money IT 0% 20%/)
    expect(text(draw(on))).not.toContain('because of a loss')
  })
  it('🔴 a market that got ready later: its own button, and a window that shows only what changes there', () => {
    const s: AdsTaxSwitch = { shop: 'AMAZON', on: true, since: '2026-12-20T10:00:00.000Z', by: 'Ann', last: null, says: ['On, but Amazon Germany keeps the number of today.'], markets: [{ market: 'DE', state: 'waits', taxPct: 19 }, { market: 'IT', state: 'works', taxPct: 22 }] }
    const row = (o: Partial<AdsTaxSwitch> = {}) => text(renderToStaticMarkup(createElement(SwitchRow, { s: { ...s, ...o }, onPress: nothing })))
    expect(row()).toContain('Take it out in Germany too…'); expect(row()).toContain('Switch off…'); expect(row({ markets: [s.markets[0]!, { ...s.markets[0]!, market: 'FR' }] })).toContain('Take it out in 2 more markets…')
    expect(row({ markets: [s.markets[1]!] })).not.toContain('Take it out'); expect(row({ on: false })).not.toContain('Take it out')
    const t = text(draw({ ...on, counts: { down: 2, up: 0, toZero: 0, waits: 0 }, markets: [{ market: 'DE', state: 'works', taxPct: 19, down: 2, up: 0, same: 0 }, { market: 'IT', state: 'works', taxPct: 22, down: 0, up: 0, same: 14, already: true }] }))
    expect(t).toContain('Amazon: take the tax out in more markets?'); expect(t).toMatch(/Germany 19% tax goes out of the number 2 0 0/); expect(t).toMatch(/Italy Counts without the tax already 0 0 14/)
  })
  it('it only takes away: no tick, and the button is open', () => { const html = draw(on); expect(html).not.toContain('type="checkbox"'); expect(button(html)).not.toMatch(/disabled/) })
  it('no market is proven: it says that no limit goes down now, and which would', () => {
    const t = text(draw({ ...on, counts: { down: 0, up: 0, toZero: 0, waits: 14 } }))
    expect(t).toContain('No limit goes down now.'); expect(t).toContain('These would change most, once their market is proven'); expect(t).toMatch(/Now Then/)
  })
})
describe('the window before the tax comes back', () => {
  it('🔴 ads may cost more again: how many, the highest rise, the rule that can raise at once, the rates that stay down; the tick is asked', () => {
    const html = draw(off), t = text(html)
    expect(t).toContain('Ads may cost more again: 3 numbers go up, highest rise: Lamp a, 37% → 55%.')
    expect(t).toMatch(/Italy 22% tax comes back into the number 0 3 0/)
    expect(t).toContain('To the limit Rule. It can raise a rate up to the limit in one step Alone')
    expect(t).toMatch(/Lamp a 1001 60\.0% 45\.0%/)
    expect(html).toContain('I understand: ads may cost more after this.')
    expect(button(html)).toMatch(/disabled/)
  })
  it('🔴 without the right to raise the button is there and closed, with the reason and who can do it', () => {
    const html = draw(off, { needs: 'raise', who: ['Ann', 'Olga'] })
    expect(text(html)).toContain('To let ads cost more needs the right to raise limits. These people can do it: Ann and Olga.')
    expect(button(html)).toMatch(/disabled/)
  })
  it('🔴 a long list of lowered rates: it says how many more there are, and can show them', () => {
    const lines = Array.from({ length: 240 }, (_, i) => ({ ...off.lowered!.lines[0]!, id: `x${i}`, item: `${1000 + i}` })), t = text(draw({ ...off, lowered: { count: 240, lines } }))
    expect(t).toContain('240 rates that rules lowered while this was on'); expect(t).toContain('And 215 more: show all'); expect(t).toContain('1024'); expect(t).not.toContain('1025')
    expect(text(draw(off))).toContain('One rate that a rule lowered while this was on'); expect(text(draw(off))).not.toContain('show all')
  })
  it('a list that cannot be read is said, and can be asked again', () => {
    const t = text(draw({ ...off, unread: true, markets: [], movers: [], most: [], lowered: undefined, counts: { down: 0, up: 0, toZero: 0, waits: 0 } }))
    expect(t).toContain('Ads may cost more again. Nexus could not read how many numbers go up.'); expect(t).toContain('Try again'); expect(t).toContain('Nexus could not read how much')
  })
})
describe('who may not see the numbers', () => {
  it('reads no number of a product, and why the button is closed', () => {
    const t = text(draw({ ...on, most: on.most.map(({ limitTax: _, ...x }) => x) }, { needs: 'money', who: [] }))
    expect(t).not.toMatch(/52%|42%|Lamp a/); expect(t).toContain('You need the permission to see margins: you must see what you switch. Ask the owner of the business.')
  })
})
describe('the row', () => {
  const s: AdsTaxSwitch = { shop: 'AMAZON', on: false, since: null, by: null, last: null, markets: [], says: [] }, row = (x: Partial<AdsTaxSwitch>) => text(renderToStaticMarkup(createElement(SwitchRow, { s: { ...s, ...x }, onPress: nothing })))
  it('off, on since when and by whom, and why a market waits', () => {
    expect(row({})).toContain('Off: it changes nothing now. Nobody has switched it on yet.')
    const t = row({ on: true, since: '2026-12-20T10:00:00.000Z', by: 'Ann', says: ['On, but Amazon Germany keeps the number of today: not proven yet.'] })
    expect(t).toMatch(/On since .*, by Ann\./); expect(t).toContain('On, but Amazon Germany keeps the number of today'); expect(t).toContain('Switch off…')
    expect(row({ last: { on: false, at: '2026-12-20T10:00:00.000Z', by: 'Ann' } })).toContain('Off: it changes nothing now. Ann switched it off:')
  })
})
it('after a press: switched on with no market ready never reads as "counts without the tax now"', () => {
  const m = (state: 'works' | 'not_proven' | 'no_rate') => ({ market: 'IT', state, taxPct: 22 })
  expect(doneTitle({ shop: 'AMAZON', on: true, markets: [m('not_proven'), m('no_rate')] })).toBe('Amazon: switched on, but no bid and no limit changes yet'); expect(doneTitle({ shop: 'EBAY', on: true, markets: [{ ...m('no_rate'), taxPct: null }] })).toBe('eBay: switched on, but nothing changes yet')
  expect(doneTitle({ shop: 'EBAY', on: true, markets: [m('works'), m('no_rate')] })).toBe('eBay: counts without the tax now')
  expect(doneTitle({ shop: 'EBAY', on: false, markets: [m('works')] })).toBe('eBay: counts with the tax again')
})
it('after a press: under the title stands only what the row does not say already', () => {
  const row = 'On, but Amazon Germany keeps the number of today: not proven yet.', at = (on: boolean, state: 'works' | 'not_proven', says: string[]): AdsTaxSwitch => ({ shop: 'AMAZON', on, since: null, by: null, last: null, markets: [{ market: 'IT', state, taxPct: 22 }], says })
  expect(doneSays({ switch: at(true, 'works', [row]), says: [row] })).toEqual([])
  expect(doneSays({ switch: at(true, 'works', [row]), says: ['The limits could not be written now.', row] })).toEqual(['The limits could not be written now.'])
  const back = taxOffSays('AMAZON'); expect(doneSays({ switch: at(false, 'works', []), says: back })).toEqual(back)
  expect(doneSays({ switch: at(false, 'not_proven', []), says: back })).toEqual(back.slice(0, 2))
})
it('no market was ready: the window before the tax comes back does not speak of bids that climb', () => {
  const look = (state: 'works' | 'not_proven') => text(draw({ ...on, to: 'off', raises: true, markets: [{ market: 'IT', state, taxPct: 22, down: 0, up: 0, same: 3 }], says: taxOffSays('AMAZON') }))
  expect(look('not_proven')).toContain('The profit on the pages goes up again at once'); expect(look('not_proven')).not.toContain('Bids do not jump back'); expect(look('works')).toContain('Bids do not jump back')
})
it('the refusals of the server are read as they are', () => {
  for (const w of ['Something changed since you read what this does. Look at it again, then switch it off.', 'Ads may cost more after this. Tick that you know it, then switch it off.', 'To let ads cost more needs the right to raise limits. These people can do it: Ann and Olga.']) expect(serverWords(w, { status: 409 })).toContain(w.replace(/\.$/, ''))
})
