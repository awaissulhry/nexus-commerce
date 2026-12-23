import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BOX_REFUSALS, BOX_STATES } from '@nexus/factory-domain/shipping/box-receipt/rules'
import type { ApiClient } from '../api/client'
import type { Locale } from '../i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { boxesSchema, sendBoxAct } from './api'
import { longBox, sampleBoxes, sampleReceipt, withCodes, withReceived } from './design-data'
import { focusAfterPress } from './keep-focus'
import { actKey, allButton, BOX_NS, boxCodeOfSegment, boxPath, contentLines, failureOf, heldWords, receivedLine, receivedSentence, rowAct, toComeWords } from './model'
import { BoxList } from './view/BoxList'

const t = (locale: Locale) => createTranslator(locale, CATALOGUE[locale][BOX_NS]!)
const draw = (props: Parameters<typeof BoxList>[0], locale: Locale = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [BOX_NS]) }, createElement(BoxList, props)))

describe('the words of the boxes', () => {
  it('one line for each order and product, the sizes behind it; a garment without a size says its pieces', () => {
    expect(contentLines(sampleBoxes().boxes[1]!, t('en'), 'en')).toEqual(['PO-78. JKT-02 Racing jacket, Black: M 4, L 4', 'PO-81. GLV-07 Summer glove, White: 8 2, 9 2'])
    expect(contentLines({ contents: [{ order: '#4', products: [{ styleCode: 'BAG-1', styleName: 'Bag', colour: '', sizes: [{ size: null, quantity: 3 }] }] }] }, t('en'), 'en')).toEqual(['#4. BAG-1 Bag: 3 pieces'])
    // Made to measure: said in words, never by our short code.
    expect(contentLines({ contents: [{ order: '#4', products: [{ styleCode: 'SUIT-1', styleName: 'Suit', colour: '', sizes: [{ size: 'MTM', quantity: 1 }] }] }] }, t('it'), 'it')).toEqual(['#4. SUIT-1 Suit: su misura 1'])
  })

  it('who and when: a name, "the factory" for the brand, only the time when nobody is known', () => {
    const factory = { at: sampleReceipt().at, by: { name: null, factory: true } }
    expect(receivedLine(sampleReceipt(), 'portal', 'en', t('en'))).toBe('Lia Cliente, 22 Dec 14:02')
    expect(receivedSentence(factory, 'portal', 'en', t('en'))).toBe('22 Dec, 14:02 by the factory')
    expect(receivedLine(factory, 'office', 'en', t('en'))).toBe('22 Dec 14:02')
  })

  it('what is still to come', () => {
    expect(toComeWords(withReceived(sampleBoxes(), [1, 2]), 'en', t('en'))).toBe('Box 3 is still to come.')
    expect(toComeWords(withReceived(sampleBoxes(), [2]), 'en', t('en'))).toBe('Boxes 1 and 3 are still to come.')
    expect(toComeWords(withReceived(sampleBoxes(), [1, 2, 3]), 'it', t('it'))).toBe('Tutti i 3 colli sono ricevuti.')
    const of = (count: number) => withReceived(sampleBoxes({ boxes: sampleBoxes().boxes.slice(0, count) }), [1, 2, 3].slice(0, count))
    expect([1, 2, 3].map((count) => toComeWords(of(count), 'en', t('en')))).toEqual(['The box is received.', 'Both boxes are received.', 'All 3 boxes are received.'])
    expect(toComeWords({ ...of(2), state: 'AT_OUR_WAREHOUSE' }, 'en', t('en'))).toBe('Both boxes are received. The shipment arrived at our warehouse.')
  })

  it('every state and refusal has its words for both doors, in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const state of BOX_STATES) expect(CATALOGUE[locale][BOX_NS]![`state.${state}`], `${locale} ${state}`).toBeTruthy()
      for (const code of BOX_REFUSALS) for (const door of ['office', 'portal']) expect(CATALOGUE[locale][BOX_NS]![`held.${door}.${code}`], `${locale} ${door} ${code}`).toBeTruthy()
    }
  })
})

describe('what may be pressed', () => {
  it('"All received" from two boxes still to come', () => {
    expect(allButton(sampleBoxes(), t('en'))).toBe('Mark the other 2 received')
    expect(allButton(withReceived(sampleBoxes(), []), t('en'))).toBe('Mark all 3 received')
    expect(allButton(withReceived(sampleBoxes(), [1, 2]), t('en'))).toBeNull()
    expect(allButton(withReceived(sampleBoxes({ boxes: sampleBoxes().boxes.slice(0, 2) }), []), t('en'))).toBe('Mark both received')
    expect(allButton(sampleBoxes({ may: { receive: false, held: null, undoHeld: null } }), t('en'))).toBeNull()
    expect(allButton(sampleBoxes({ may: { receive: true, held: 'NOT_LEFT', undoHeld: 'NOT_LEFT' } }), t('en'))).toBeNull()
  })

  it('a box: Received, Undo, or nothing with the reason under the list', () => {
    const boxes = sampleBoxes()
    expect(rowAct(boxes, boxes.boxes[0]!)).toEqual({ kind: 'undo', parcelId: boxes.boxes[0]!.parcelId })
    expect(rowAct(boxes, boxes.boxes[1]!)).toEqual({ kind: 'receive', parcelId: boxes.boxes[1]!.parcelId })
    const reader = sampleBoxes({ may: { receive: false, held: 'NOT_LEFT', undoHeld: null } })
    expect(reader.boxes.map((box) => rowAct(reader, box))).toEqual([null, null, null])
    // A person without the right is told so, and whom to ask; nothing once every box arrived.
    expect(heldWords(reader, 'portal', t('en'))).toMatch(/not say that they are here.*in your company/)
    expect(heldWords(reader, 'office', t('it'))).toMatch(/Il tuo ruolo/)
    expect(heldWords(withReceived(reader, [1, 2, 3]), 'office', t('en'))).toBeNull()
    expect(heldWords({ ...reader, may: { ...reader.may, held: 'CANCELLED' } }, 'portal', t('en'))).toBe('The shipment is cancelled.')
    const delivered = { ...withReceived(boxes, [1, 2, 3]), may: { receive: true, held: null, undoHeld: 'DELIVERED' as const } }
    expect(delivered.boxes.map((box) => rowAct(delivered, box))).toEqual([null, null, null])
    expect(heldWords(delivered, 'portal', t('en'))).toMatch(/ask the factory/)
  })

  it('reads the refusal of an API error, else that nothing was saved', () => {
    expect(failureOf([{ path: 'refusal/NOT_LEFT' }])).toBe('NOT_LEFT')
    expect(failureOf([{ path: ['refusal', 'DELIVERED'] }])).toBe('DELIVERED')
    expect(failureOf([{ path: 'refusal/SOMETHING_ELSE' }, { path: 'body/x' }])).toBe('failed')
    expect(failureOf([])).toBe('failed')
  })
})

describe('the box address: <web origin>/box/<encodeURIComponent(code)>', () => {
  it('the code is decoded once; badly encoded is no code', () => {
    for (const code of ['SH-48213-2', 'SH/26-12', 'SH#26-1', 'SH%26-1']) expect(boxCodeOfSegment(encodeURIComponent(code)), code).toBe(code)
    // Encoded twice: decoded once only, so it is another code (the API finds none).
    expect(boxCodeOfSegment(encodeURIComponent(encodeURIComponent('SH/26-1')))).toBe('SH%2F26-1')
    for (const bad of ['%', 'SH-1%', '%E0%A4%A', '', 'a%5Cb-1', 'x'.repeat(300)]) expect(boxCodeOfSegment(bad), bad).toBeNull()
  })

  it('a sign-in returns only to /box/<code>', () => {
    expect(boxPath('/box/SH-48213-2')).toBe('/box/SH-48213-2')
    expect(boxPath('/box/SH%2F26-2')).toBe('/box/SH%2F26-2')
    // The label's own mark stays: the scan still counts after the sign-in.
    expect(boxPath('/box/SH-48213-2?p=seed-a~SCA')).toBe('/box/SH-48213-2?p=seed-a~SCA')
    for (const bad of ['/box/SH-1-1?p=seed-a', '/box/SH-1-1?p=seed-a~SCA&next=//evil.example', '/box/SH-1-1?p=//evil~x', '/box/SH-1-1?p=a~b#x', '/box/', '/box/a/b', '//evil.example/box/SH-1-1', 'https://evil.example/box/SH-1-1', '/box/SH-1-1?next=//evil.example', '/box/SH-1-1#x', '/box/SH 1', '', null, undefined]) expect(boxPath(bad), String(bad)).toBeNull()
  })
})

describe('the calls', () => {
  it('each door posts to its own address; the key names the press', async () => {
    const post = vi.fn(async (_path: string, _options: unknown) => sampleBoxes())
    const api = { post } as unknown as ApiClient
    await sendBoxAct(api, 'portal', 's1', { kind: 'receive', parcelId: 'p1' }, 'k1')
    await sendBoxAct(api, 'portal', 's1', { kind: 'undo', parcelId: 'p1' }, 'k2')
    await sendBoxAct(api, 'office', 's1', { kind: 'all' }, 'k3')
    expect(post.mock.calls.map(([path]) => path)).toEqual(['/portal/shipments/s1/boxes/p1/received', '/portal/shipments/s1/boxes/p1/received/undo', '/shipping/shipments/s1/boxes/received'])
    expect(post.mock.calls[0]![1]).toMatchObject({ body: {}, idempotencyKey: 'k1' })
    expect(actKey('s1', { kind: 'all' })).not.toBe(actKey('s1', { kind: 'receive', parcelId: 'p1' }))
  })

  it('the made-up boxes are an answer the API may give', () => {
    expect(() => boxesSchema.parse(sampleBoxes())).not.toThrow()
  })
})

describe('the list', () => {
  it('draws each box, its contents at once, who received it, the count and the buttons', () => {
    const html = draw({ boxes: sampleBoxes(), door: 'portal' })
    for (const words of ['1 of 3 boxes are here', 'The other 2 are here', 'Box 1', 'PO-78. JKT-02 Racing jacket, Black: S 5, M 5', '10 pieces', 'Lia Cliente, 22 Dec 14:02', 'Undo: box 1 is not here', 'Box 2 is here']) expect(html, words).toContain(words)
    expect(html).not.toContain('Show all')
  })

  it('the office reads the code printed on each box, the brand never; the count stands under the bar; the tick beside a name of any length', () => {
    const html = draw({ boxes: sampleBoxes(), door: 'portal' })
    const office = draw({ boxes: withCodes(sampleBoxes()), door: 'office' })
    for (const code of ['SH-48213-1', 'SH-48213-2', 'SH-48213-3']) expect(office).toContain(code)
    expect(draw({ boxes: withCodes(sampleBoxes()), door: 'portal' })).not.toContain('SH-')
    expect(html.indexOf('fw-box-list-bar')).toBeLessThan(html.indexOf('fw-box-list-count'))
    expect(html).toMatch(/class="fw-box-done"><svg[\s\S]*?<\/svg><span>/)
  })

  it('after a press the focus goes to the button in the pressed one\'s place, else to the result', () => {
    const entry = (dataset: Record<string, string>) => ({ dataset, focus: () => undefined })
    const [undo, other, result] = [entry({ boxAct: 'p1' }), entry({ boxAct: 'p2' }), entry({ boxResult: '' })]
    const root = (acts: unknown[]) => ({ querySelectorAll: (selector: string) => (selector === '[data-box-act]' ? acts : [result]) })
    expect(focusAfterPress(root([other, undo]), 'p1')).toBe(undo)
    expect(focusAfterPress(root([other]), 'p1')).toBe(result)
    expect(focusAfterPress(root([undo, other]), 'all')).toBe(result)
    // The list marks its buttons and its count, held ones too.
    for (const busy of [null, 'x:p1']) {
      const html = draw({ boxes: withReceived(sampleBoxes(), [1]), door: 'portal', busy })
      expect(html.match(/data-box-act=/g)).toHaveLength(4)
      expect(html).toMatch(/tabindex="-1" data-box-result/i)
    }
  })

  it('Italian counts "pezzi", as the label does', () => {
    const html = draw({ boxes: sampleBoxes(), door: 'portal' }, 'it')
    expect(html).toContain('10 pezzi')
    expect(html).not.toMatch(/\bcap[oi]\b/)
  })

  it('folds a box of more than four lines', () => {
    const html = draw({ boxes: sampleBoxes({ boxes: [longBox(1)] }), door: 'office' })
    expect(html).toContain('Show all (6)')
    expect(html).toContain('Team tee, Blue')
    expect(html).not.toContain('Team tee, Green')
  })

  it('says why nothing can be pressed', () => {
    const html = draw({ boxes: { ...withReceived(sampleBoxes(), []), may: { receive: true, held: 'AT_OUR_WAREHOUSE', undoHeld: 'AT_OUR_WAREHOUSE' } }, door: 'portal' }, 'it')
    expect(html).toContain('magazzino della fabbrica')
    expect(html).not.toContain('<button')
  })
})
