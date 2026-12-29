import { describe, expect, it } from 'vitest'
import { buyerWords, isCode, isWholePage, plainWords } from './buyerWords'
import { contentRows, IN_A_THEME, takeCells } from './liveReadModel'

const MINE = '<p><strong>Giacca Prova</strong>: per il viaggio.</p><ul><li>Cuciture doppie</li><li>Protezioni</li></ul>'
const live = (description: string) => ({ source: 'ebay-trading-item', content: { description: { state: 'value', value: description } }, variations: null, errors: [] }) as never
const row = (theirs: string, ours: string) => contentRows(live(theirs), { description: ours })[0]

describe('a description as a buyer reads it', () => {
  it('🔴 lines and points, no code, no style, no script; letters with accents', () => {
    expect(buyerWords(MINE)).toBe('Giacca Prova: per il viaggio.\n• Cuciture doppie\n• Protezioni')
    expect(buyerWords('<style>p{color:red}</style><script>alert(1)</script><!-- x --><p>Qualit&agrave; &euro;&nbsp;20<br>5 &lt; 6 &#8211; f&uuml;r&#x20;alle</p>')).toBe('Qualità € 20\n5 < 6 – für alle')
    expect([isCode('a < b and c > d'), isCode('5<6'), isCode('Line one\nLine two'), isCode('x<br/>y')]).toEqual([false, false, false, true])
  })
  it('🔴 the words are compared: other code around the same words is the same', () => {
    expect(row('<div>\n <h2>Giacca  Prova</h2>: per il viaggio.</div><div>Cuciture doppie<br>Protezioni</div>', MINE).state).toBe('same')
    expect(row(MINE.replace('doppie', 'triple'), MINE)).toMatchObject({ state: 'differs', live: 'Giacca Prova: per il viaggio.\n• Cuciture triple\n• Protezioni', code: { nexus: MINE } })
    expect(plainWords('Caffe\u0301')).toBe('Caffé')
  })
  it('🔴 a text inside a page theme: the same when ours stands in it, and never taken over with the theme around it', () => {
    const page = (body: string) => `<style>.x{}</style><div class="x"><h1>Negozio</h1>${body}<p>Spedizione in 2 giorni</p></div>`
    expect(isWholePage(page(''))).toBe(true)
    expect(row(page(MINE), MINE)).toMatchObject({ state: 'same', note: IN_A_THEME })
    const other = page('<p>Altro testo</p>'); expect(row(other, MINE).state).toBe('differs')
    expect(takeCells(live(other), 'description', { description: MINE })).toEqual([])
    expect(takeCells(live('<p>Altro testo</p>'), 'description', { description: MINE })).toEqual([{ colId: 'description', value: '<p>Altro testo</p>' }])
  })
})
