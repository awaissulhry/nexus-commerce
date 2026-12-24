import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normalisePpe, ppeProblems } from '@nexus/factory-domain/product/styles/rules'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { CAN, demoStyle, recordModel, REV, StyleDesign } from '../demo/fixtures'
import type { StyleView } from '../api'
import { classChipsOf, classFamilyOf, classPatchOf, classWordsOf, complianceAnswerOf, levelOf } from './face-model'

/**
 * owr-s4-8 step 1 (G4, walks 64–65; design prototype prod.js, the compliance branch) — the Compliance tab's face: the answer line, the
 * chips of the product's own standard, what a press sends (the server's own PPE rules accept it), the Label, the lock line, the closed
 * "More" with today's parts, and the walls (no price on the tab; a reader without the right presses nothing). Written, not run (Owner
 * rule: checks at the end).
 */

type Ppe = Pick<StyleView, 'productType' | 'ppeCategory' | 'ppeStandard' | 'ppeClass'>
const jacket = (ppeStandard: string | null, ppeClass: string | null, ppeCategory: Ppe['ppeCategory'] = 'CATEGORY_II'): Ppe => ({ productType: 'JACKET', ppeCategory, ppeStandard, ppeClass })
const gloves = (ppeStandard: string | null, ppeClass: string | null): Ppe => ({ productType: 'GLOVES', ppeCategory: 'CATEGORY_II', ppeStandard, ppeClass })
const hoodie: Ppe = { productType: 'OTHER', ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null }

describe('step 1 — the family, the answer line and the chips follow the product’s own standard', () => {
  it('not PPE: no family; EN 17092 and EN 13594 by their standard; none yet: gloves EN 13594, the rest EN 17092; Category I or another standard: typed in Product facts', () => {
    expect(classFamilyOf(hoodie)).toBe('NONE')
    expect(classFamilyOf(jacket('EN 17092-4:2020', 'A'))).toBe('EN_17092')
    expect(classFamilyOf(jacket('EN 17092', null))).toBe('EN_17092')
    expect(classFamilyOf(gloves('EN 13594:2015', '2KP'))).toBe('EN_13594')
    expect(classFamilyOf(jacket(null, null))).toBe('EN_17092')
    expect(classFamilyOf(gloves(null, null))).toBe('EN_13594')
    expect(classFamilyOf(jacket(null, null, 'CATEGORY_I'))).toBe('OTHER')
    expect(classFamilyOf(jacket('EN 1621-1:2012', '1'))).toBe('OTHER')
  })
  it('the answer line: slate not protective, emerald with its class (a glove’s level), yellow with none', () => {
    expect(complianceAnswerOf(hoodie)).toEqual({ tone: 'slate', key: 'compliance.answer.notPpe' })
    expect(complianceAnswerOf(jacket('EN 17092-3', 'AA'))).toEqual({ tone: 'emerald', key: 'compliance.answer.class', params: { class: 'AA' } })
    expect(complianceAnswerOf(gloves('EN 13594', '2KP'))).toEqual({ tone: 'emerald', key: 'compliance.answer.level', params: { level: '2' } })
    expect(complianceAnswerOf(jacket(null, null))).toEqual({ tone: 'yellow', key: 'compliance.answer.none' })
    // A class, and something stops: never green over red.
    expect(complianceAnswerOf(jacket('EN 17092-3', 'AA'), 2)).toEqual({ tone: 'yellow', key: 'compliance.answer.class', params: { class: 'AA' } })
  })
  it('EN 17092: Class AAA · AA · A · B · C, the product’s own pressed; gloves: Level 1 · Level 2 (KP kept aside); none for another standard', () => {
    const chips = classChipsOf(jacket('EN 17092-3:2020', 'AA'))
    expect(chips.map((chip) => chip.value)).toEqual(['AAA', 'AA', 'A', 'B', 'C'])
    expect(chips.filter((chip) => chip.pressed).map((chip) => chip.value)).toEqual(['AA'])
    expect(chips.every((chip) => chip.key === 'compliance.class.chip')).toBe(true)
    const levels = classChipsOf(gloves('EN 13594', '1KP'))
    expect(levels.map((chip) => [chip.value, chip.pressed])).toEqual([['1', true], ['2', false]])
    expect(levelOf('2KP')).toBe('2')
    expect(levelOf('AA')).toBeNull()
    expect(classChipsOf(hoodie)).toEqual([])
    expect(classChipsOf(jacket('EN 1621-1:2012', '1'))).toEqual([])
  })
  it('the label says the class in words: AA as written, a glove’s level with its KP', () => {
    expect(classWordsOf(jacket('EN 17092-3', 'AA'))).toEqual({ text: 'AA' })
    expect(classWordsOf(gloves('EN 13594', '2KP'))).toEqual({ key: 'compliance.class.levelKp', params: { level: '2' } })
    expect(classWordsOf(gloves('EN 13594', '1'))).toEqual({ key: 'compliance.class.level', params: { level: '1' } })
    expect(classWordsOf(jacket(null, null))).toBeNull()
  })
})

describe('step 1 — a press sends what the server keeps (Q-w7: the EN 17092 part follows the class)', () => {
  it('a part sets the class: the part of the class pressed, the edition kept; none yet: the part alone; a bare EN 17092: the class only', () => {
    expect(classPatchOf(jacket('EN 17092-4:2020', 'A'), 'AA')).toEqual({ ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA' })
    expect(classPatchOf(jacket(null, null), 'AAA')).toEqual({ ppeStandard: 'EN 17092-2', ppeClass: 'AAA' })
    expect(classPatchOf(jacket('EN 17092', null), 'B')).toEqual({ ppeClass: 'B' })
    expect(classPatchOf(jacket('EN 17092-6', 'C'), 'C')).toBeNull()
    expect(classPatchOf(jacket('EN 17092-6', 'C'), 'X')).toBeNull()
  })
  it('gloves: the level, the knuckle protection kept; no standard yet → EN 13594; another standard sends nothing', () => {
    expect(classPatchOf(gloves('EN 13594:2015', '1KP'), '2')).toEqual({ ppeClass: '2KP' })
    expect(classPatchOf(gloves(null, null), '1')).toEqual({ ppeStandard: 'EN 13594', ppeClass: '1' })
    expect(classPatchOf(gloves('EN 13594', '2'), '2')).toBeNull()
    expect(classPatchOf(jacket('EN 1621-1:2012', '1'), 'AA')).toBeNull()
    expect(classPatchOf(hoodie, 'AA')).toBeNull()
  })
  it('wall: every patch a chip sends passes the server’s own PPE rules (factory-domain ppeProblems), never a refusal after the press', () => {
    const cases: Array<[Ppe, string]> = [
      [jacket('EN 17092-4:2020', 'A'), 'AAA'],
      [jacket('EN 17092-4:2020', 'A'), 'C'],
      [jacket(null, null), 'AA'],
      [jacket('EN 17092', null), 'B'],
      [gloves('EN 13594:2015', '1KP'), '2'],
      [gloves(null, null), '1'],
    ]
    for (const [style, value] of cases) {
      const patch = classPatchOf(style, value)!
      const next = normalisePpe({ ppeStandard: patch.ppeStandard !== undefined ? patch.ppeStandard : style.ppeStandard, ppeClass: patch.ppeClass ?? null })
      expect(ppeProblems({ productType: style.productType, ppeCategory: style.ppeCategory, ...next }), `${style.ppeStandard} → ${value}`).toEqual([])
    }
  })
})

describe('step 1 — the face on the page', () => {
  const draft = { revisionId: REV.r3 }
  const released = { revisionId: REV.r2 }
  it('a draft: the answer line, Protection class with five chips to press, Label side by side, the closed More last', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'compliance', ...draft }), 'en')
    const text = textOf(html)
    expect(text).toContain('CE class A. The label goes on each piece.')
    expect(text).toContain('Protection class')
    for (const chip of ['Class AAA', 'Class AA', 'Class A', 'Class B', 'Class C']) expect(text).toContain(chip)
    const classPart = html.slice(html.indexOf('id="pd-cp-class"'), html.indexOf('id="pd-cp-label"'))
    expect(classPart).not.toContain('disabled=""')
    expect(classPart).toContain('aria-pressed="true"')
    expect(text).toContain('Label')
    for (const field of ['Standard', 'Made by', 'Product', 'EN 17092-4:2020', 'Giacca Touring Demo']) expect(text).toContain(field)
    expect(html.indexOf('id="pd-cp-class"')).toBeLessThan(html.indexOf('id="pd-cp-more"'))
    expect(html).toContain('<details')
    expect(text).toContain('Show more')
    expect(text).not.toContain('Version 3 is released')
  })
  it('a released revision: the lock line, the chips pressed but disabled; the frozen banner of the record is gone', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'compliance', ...released }), 'en')
    const text = textOf(html)
    expect(text).toContain('Version 2 is released: it is frozen.')
    const classPart = html.slice(html.indexOf('id="pd-cp-class"'), html.indexOf('id="pd-cp-label"'))
    expect(classPart).toContain('disabled=""')
    expect(text).not.toContain('is released and frozen: work orders use it exactly as it is')
  })
  it('owr-s4-11 (look SP-19, SP-20): Made by = the factory; the Label in the design\'s facts grid; the shield with its check; the pressed chip of a released revision stays clear', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'compliance', ...draft, factoryName: 'Demo Factory S.r.l.' }), 'en')
    const label = html.slice(html.indexOf('id="pd-cp-label"'), html.indexOf('id="pd-cp-more"'))
    expect(textOf(label)).toContain('Made by')
    expect(textOf(label)).toContain('Demo Factory S.r.l.')
    expect(label).toContain('fw-pd-kv')
    expect(label).not.toContain('sentence')
    expect(textOf(renderView(StyleDesign, recordModel('owner', { tab: 'compliance', ...draft }), 'en'))).toContain('Made by')
    const view = readFileSync(new URL('./view/ComplianceTab.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<ShieldCheck size={16} />')
    expect(view).not.toContain('documents.maker?.makerName ??')
    const css = readFileSync(new URL('../record/product.css', import.meta.url), 'utf8')
    expect(css).toContain(".fw-pd-chips .nds-fchip[aria-pressed='true']:disabled { opacity: 1; }")
  })
  it('no class yet: yellow "No CE class yet. Choose one before release."; not protective: no sections, More stays', () => {
    const none = textOf(renderView(StyleDesign, recordModel('owner', { tab: 'compliance', ...draft, style: { status: 'ready', value: demoStyle({ ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null } }) } }), 'en'))
    expect(none).toContain('No CE class yet. Choose one before release.')
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'compliance', ...draft, style: { status: 'ready', value: demoStyle({ ppe: { ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null } }) } }), 'en')
    expect(textOf(html)).toContain('No protection class. This product is not protective clothing.')
    expect(html).not.toContain('id="pd-cp-class"')
    expect(html).not.toContain('id="pd-cp-label"')
    expect(html).toContain('id="pd-cp-more"')
  })
  it('no certificate: the red list has its button, for who keeps them; nobody else sees a press they may not do', () => {
    const lacking = (role: 'owner' | 'sales') => {
      const model = recordModel(role, { tab: 'compliance', ...draft })
      if (model.compliance.status !== 'ready') throw new Error('the case reads its compliance')
      const checks = [{ ...model.compliance.value.checks[0]!, code: 'CERTIFICATE', state: 'BLOCKED', blocks: ['PRODUCTION'] }] as typeof model.compliance.value.checks
      return renderView(StyleDesign, { ...model, compliance: { ...model.compliance, value: { ...model.compliance.value, checks } } }, 'en')
    }
    expect(lacking('owner')).toMatch(/href="[^"]*\/compliance\/status\/missing\?certificate=[^"]+"[^>]*>.*?Add the certificate…/s)
    expect(lacking('sales')).not.toContain('Add the certificate…')
  })
  it('Sales reads the face and presses nothing (chips held with why); no price on the tab (money wall)', () => {
    const html = renderView(StyleDesign, recordModel('sales', { tab: 'compliance', ...draft }), 'en')
    const classPart = html.slice(html.indexOf('id="pd-cp-class"'), html.indexOf('id="pd-cp-label"'))
    expect(classPart).toContain('disabled=""')
    expect(classPart).toContain('Read only: the class changes on a draft')
    expect(textOf(html.slice(html.indexOf('id="pd-cp-class"'), html.indexOf('id="pd-cp-more"')))).not.toMatch(/€/)
  })
  it('the designer edits the class of a draft (product.drafts.edit), never of a released one', () => {
    const can = { ...CAN.designer, complianceTab: true }
    const draftHtml = renderView(StyleDesign, recordModel('designer', { tab: 'compliance', can, ...draft, compliance: { status: 'loading' } }), 'en')
    expect(draftHtml.slice(draftHtml.indexOf('id="pd-cp-class"'), draftHtml.indexOf('id="pd-cp-label"'))).not.toContain('disabled=""')
    const releasedHtml = renderView(StyleDesign, recordModel('designer', { tab: 'compliance', can, ...released, compliance: { status: 'loading' } }), 'en')
    expect(releasedHtml.slice(releasedHtml.indexOf('id="pd-cp-class"'), releasedHtml.indexOf('id="pd-cp-label"'))).toContain('disabled=""')
  })
  it('while the tab’s read is on its way the face draws at once; "Reading compliance…" waits inside More', () => {
    const html = renderView(StyleDesign, recordModel('sales', { tab: 'compliance', compliance: { status: 'loading' } }), 'en')
    const more = html.slice(html.indexOf('id="pd-cp-more"'))
    expect(textOf(html)).toContain('Protection class')
    expect(textOf(more)).toContain('Reading compliance')
  })
})

describe('step 1 — every word of the face in it and en', () => {
  const KEYS = [
    'more.title', 'more.open', 'more.close',
    'compliance.answer.notPpe', 'compliance.answer.class', 'compliance.answer.level', 'compliance.answer.none', 'compliance.lock',
    'compliance.class.title', 'compliance.class.info', 'compliance.class.infoGloves', 'compliance.class.group', 'compliance.class.chip', 'compliance.class.level', 'compliance.class.levelKp', 'compliance.class.readOnly', 'compliance.class.other', 'compliance.class.noStandard',
    'compliance.label.title', 'compliance.label.info', 'compliance.label.standard', 'compliance.label.class', 'compliance.label.madeBy', 'compliance.label.product',
    'compliance.more.answer', 'compliance.more.info',
  ]
  it('products-overview', () => {
    for (const locale of LOCALES) {
      const dictionary = CATALOGUE[locale]['products-overview'] ?? {}
      expect(KEYS.filter((key) => !(key in dictionary)), locale).toEqual([])
    }
  })
})
