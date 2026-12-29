import { describe, expect, it } from 'vitest'
import { aplusChecks, checkDraft, openChecks, type CheckInput } from './aplus-checks.js'
import { aplusModuleTable, emptyPayload, withoutEmpty, APLUS_MODULE_TYPES, checkAplusDocument } from './aplus-modules.js'
import { inAmazonModules } from './aplus-old-modules.js'
import { placeAplusMessages } from './aplus-client.js'
import { aplusSendRefusal } from './aplus-switch.js'

const picture = (altText = 'A jacket', assetId = 'pi_1') => ({ assetId, altText })
const three = (over: Record<string, unknown> = {}) => ({ type: 'STANDARD_THREE_IMAGE_TEXT', payload: { headline: { value: 'Three reasons' }, block1: { image: picture() }, block2: { image: picture('') }, block3: { image: picture() }, ...over } })
const input = (over: Partial<CheckInput> = {}): CheckInput => ({ name: 'Doc', kind: 'APLUS', locale: 'de-DE', modules: [three()], asins: ['B0TEST0001'], pictures: new Map([['pi_1', { url: 'x', width: 1200, height: 1200 }]]), avoid: [], ...over })
const bad = (over: Partial<CheckInput> = {}) => aplusChecks(input(over)).filter(c => c.tone === 'bad')

describe('checks', () => {
  it('a picture without alt text is named with its place, once', () => { expect(bad()).toEqual([expect.objectContaining({ title: '1 picture has no alt text', words: 'Three reasons, picture 2. Amazon refuses it without the text.', module: 0, path: 'block2.image', fix: { kind: 'alt' } })]) })
  it('a word to avoid: the reason, the English word, and the word to use', () => {
    const text = { type: 'STANDARD_TEXT', payload: { headline: { value: 'Schutz' }, body: { textList: [{ value: 'Die sicherste Jacke.' }] } } }
    expect(bad({ modules: [text], avoid: [{ kind: 'AVOID', brand: null, marketplace: 'DE', language: 'de', preferred: 'robuste', avoid: ['sicherste'], context: 'Amazon wants proof for this word', english: 'safest' }] }))
      .toEqual([expect.objectContaining({ title: '“sicherste” (safest)', words: 'Amazon wants proof for this word. It stands in “Schutz”.', fix: { kind: 'word', from: 'sicherste', to: 'robuste' } })])
  })
  it.each(['Nur 199 €', 'Only €99', 'Mehr auf www.example.com', 'Unser Bestseller', 'Spedizione gratuita'])('Amazon refuses "%s"', value => { expect(bad({ modules: [{ type: 'STANDARD_TEXT', payload: { body: { textList: [{ value }] } } }] }).map(c => c.title)[0]).toMatch(/is not allowed/) })
  it.each(['Klasse AAA nach EN 17092', '100% Baumwolle', 'Größe 48', 'Gewicht 1.2 kg.Leicht'])('"%s" is fine', value => { expect(bad({ modules: [{ type: 'STANDARD_TEXT', payload: { body: { textList: [{ value }] } } }] })).toEqual([]) })
  it('too small, too long, missing: said for a person', () => {
    expect(bad({ modules: [three({ block2: { image: picture() } })], pictures: new Map([['pi_1', { url: 'x', width: 200, height: 200 }]]) })[0]).toMatchObject({ title: 'A picture is too small', words: 'Three reasons, picture 1: 200 × 200 px. Amazon needs 300 × 300.' })
    expect(bad({ modules: [{ type: 'STANDARD_TEXT', payload: { headline: { value: 'a'.repeat(170) }, body: { textList: [{ value: 'x' }] } } }] })[0]).toMatchObject({ title: '10 letters too many' })
    expect(bad({ modules: [{ type: 'STANDARD_TEXT', payload: { headline: { value: 'Only a title' }, body: { textList: [{ value: '' }] } } }] })[0]).toMatchObject({ title: 'Text is missing' })
    expect(bad({ modules: [{ type: 'STANDARD_TEXT', payload: emptyPayload('STANDARD_TEXT') }] })).toEqual([expect.objectContaining({ title: 'A module is empty', words: 'Fill “Only text” (module 1), or take it out.' })])
    expect(bad({ modules: [], asins: [] }).map(c => c.title)).toEqual(['There is no module yet', 'It is on no product yet'])
  })
  it('what nobody filled in does not stop a document', () => { const half = { type: 'STANDARD_HEADER_IMAGE_TEXT', payload: { ...emptyPayload('STANDARD_HEADER_IMAGE_TEXT'), headline: { value: 'Hello' } } }; expect(bad({ modules: [half] })).toEqual([]); expect(withoutEmpty(half.type, half.payload)).toEqual({ headline: { value: 'Hello' } }) })
  it('all good: three good points and no open one', () => { const checks = aplusChecks(input({ modules: [three({ block2: { image: picture() } })] })); expect(openChecks(checks)).toBe(0); expect(checks.map(c => c.title)).toEqual(['Pictures are big enough', 'Texts fit', 'No price, link or “best seller”']) })
})

describe('module kinds', () => {
  it('every kind has a name, fields and an empty module that names only what is missing', () => {
    const table = aplusModuleTable(); expect(table).toHaveLength(APLUS_MODULE_TYPES.length)
    for (const kind of table) {
      const answer = checkAplusDocument({ name: 'x', contentType: kind.tier === 'BRAND_STORY' ? 'BrandStory' : 'EBC', locale: 'it-IT', modules: [{ contentModuleType: kind.type, [kind.key]: withoutEmpty(kind.type, kind.empty) }] })
      for (const problem of answer.ok ? [] : (answer as { problems: string[] }).problems) expect(problem, kind.type).not.toMatch(/not a field|must be (?!a number)/)
    }
  })
  it('the old pages’ modules become Amazon’s, every text kept', () => {
    const old = inAmazonModules([{ type: 'image_header_with_text', payload: { headline: 'H', subhead: 'S', imageAssetId: 'https://cdn.example/a.jpg' } }, { type: 'multiple_image_text_panels', payload: { panels: [{ headline: 'A', body: 'a' }, { headline: 'B' }, { headline: 'C' }] } }, { type: 'faq', payload: { items: [{ question: 'Q?', answer: 'Yes.' }] } }, { type: 'comparison_chart_3col', payload: { asins: ['B0TEST0001'], attributes: ['Weight'] } }, { type: 'premium_video', payload: { headline: 'Film' } }])
    expect(old.modules.map(m => m.type)).toEqual(['STANDARD_HEADER_IMAGE_TEXT', 'STANDARD_THREE_IMAGE_TEXT', 'STANDARD_TEXT', 'STANDARD_COMPARISON_TABLE', 'STANDARD_TEXT'])
    expect(JSON.stringify(old.modules)).toMatch(/"H".*"S".*"A".*"B".*"C".*"Q\?".*"Yes\."/); expect(old.lost).toEqual([expect.stringContaining('video')])
    expect(checkDraft({ name: 'x', kind: 'APLUS', locale: 'it-IT', modules: old.modules.slice(1) }).ok).toBe(true)
  })
})

describe('words and door', () => {
  it('Amazon’s messages keep their own words and get their place', () => {
    expect(placeAplusMessages([{ code: 'A', message: 'm', details: 'Request failed validation: x.contentDocument.contentModuleList[2].standardText.body.textList[0].value: It has a price.' }, { code: 'B', message: 'Too many modules.' }]))
      .toEqual([{ words: 'It has a price', module: 2, field: 'body.textList[0].value' }, { words: 'Too many modules', module: null, field: null }])
  })
  it('the switch: not set leaves Claude’s tools as they are and keeps the page shut', () => {
    const at = (value: string | undefined, who: 'page' | 'claude', asins = ['B0TEST0001'], test = '') => aplusSendRefusal(who, asins, { NEXUS_APLUS_SEND: value, NEXUS_APLUS_SEND_TEST_ASINS: test } as never)
    expect([at(undefined, 'claude'), at(undefined, 'page') !== null, at('off', 'claude') !== null, at('on', 'page'), at('on', 'claude')]).toEqual([null, true, true, null, null])
    expect([at('test', 'page', ['B0TEST0001'], 'B0TEST0001'), at('test', 'claude', ['B0TEST0002'], 'B0TEST0001') !== null, at('test', 'claude', [], 'B0TEST0001') !== null, at('test', 'page') !== null]).toEqual([null, true, true, true])
  })
})
