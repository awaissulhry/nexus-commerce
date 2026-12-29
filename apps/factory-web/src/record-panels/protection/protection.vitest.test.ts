import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { maySayProtection, saidWords, SAY_PROTECTION_NS, undoneWords, untickedAtFirst } from './model'
import { ManyProtection, type AskedProduct } from './view/ManyProtection'
import { ProtectionQuestion } from './view/ProtectionQuestion'

const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [SAY_PROTECTION_NS]) }, element))
const t = createTranslator('en', messagesFor('en', [SAY_PROTECTION_NS])[SAY_PROTECTION_NS]!)
const named = (...names: string[]) => names.map((name) => ({ id: name, code: name.toUpperCase(), name, version: 2 }))
const asked = (name: string, began = false): AskedProduct => ({ id: name, code: name.toUpperCase(), name, began, group: 'HARMLESS' })

describe('"does it protect the rider?"', () => {
  it('has two answers for who may edit products; anybody else reads who answers', () => {
    expect([maySayProtection(['product.styles.manage']), maySayProtection(['product.drafts.edit']), maySayProtection(['product.styles.view'])]).toEqual([true, true, false])
    const html = draw(createElement(ProtectionQuestion, { model: { may: true, busy: false, problem: null } }))
    for (const words of ['Does it protect the rider?', 'Yes, it protects', '>No<']) expect(html).toContain(words)
    expect(draw(createElement(ProtectionQuestion, { model: { may: true, busy: false, problem: null, asked: true } }), 'it')).not.toContain('<b>')
    const reader = draw(createElement(ProtectionQuestion, { model: { may: false, busy: false, problem: null } }))
    expect(reader).toContain('Who may edit products answers this.')
    expect(reader).not.toContain('<button')
  })

  it('says what was answered, and names what stays open and why', () => {
    expect(saidWords({ said: named('Tee'), left: [] }, false, t)).toBe('Tee does not protect the rider.')
    expect(saidWords({ said: named('Tee', 'Cap'), left: [{ id: 'x', code: 'X', name: 'Polo', because: 'DECLARATIONS' }] }, false, t)).toMatch(/^2 products do not protect the rider\. Who keeps the declarations of conformity answers for: Polo\.$/)
    expect(saidWords({ said: [], left: named('A', 'B', 'C', 'D', 'E').map((row) => ({ ...row, because: 'SAID' as const })) }, true, t)).toBe('Answered already: A, B, C and 2 more.')
    expect(undoneWords({ open: named('Tee'), stands: [], kept: [] }, t)).toBe('The question is open again.')
    expect(undoneWords({ open: named('Tee'), stands: [], kept: named('Cap') }, t)).toContain('Cap')
    // The Undo of a second "no": no question is open, the product counts as not protective again.
    expect(undoneWords({ open: [], stands: named('Boots'), kept: [] }, t)).toBe('The first answer stands again: “Boots” does not protect. Please look at it once more.')
    expect(undoneWords({ open: named('Tee'), stands: named('Boots', 'Hat'), kept: [] }, t)).toBe('The question is open again. The first answers stand again: these 2 do not protect: Boots, Hat. Please look at them once more.')
    expect(undoneWords({ open: [], stands: [], kept: named('Cap') }, t)).toBe('Not taken back: Cap. Answer there again.')
  })

  it('no tick stands by itself on what sounds like protection; one product alone is the question itself', () => {
    const boots = { id: 'b', group: 'PROTECTS' as const }
    expect([...untickedAtFirst([{ id: 'j', group: 'RIDING' }, boots, { id: 'x', group: 'UNSURE' }, { id: 'm', group: 'HARMLESS' }])]).toEqual(['b', 'x'])
    expect(untickedAtFirst([boots]).size).toBe(0)
    // Nor on a "no" from before, whatever it is called.
    expect([...untickedAtFirst([{ id: 'j', group: 'RIDING', saidNo: true }, { id: 'k', group: 'RIDING' }])]).toEqual(['j'])
  })

  it('many: every name before the press, the number on both answers, and what running work means', () => {
    const products = [asked('Tee'), asked('Cap'), asked('Polo', true)]
    const window = (ticked: readonly string[]) => createElement(ManyProtection, { model: { products, ticked: new Set(ticked), busy: false, problem: null } })
    // The DS window is drawn over the page (a portal), so the static page holds nothing of it: only that it is drawn without an error.
    expect(() => draw(window(['Tee', 'Polo']))).not.toThrow()
    // One product ticked: said of it, not "1 of them".
    expect(t('many.declareIt')).toMatch(/^It usually protects, or it was ordered, made or sold before\./)
    expect([t('many.no', { count: 2 }), t('many.yes', { count: 2 }), t('many.declare', { count: 1 })]).toEqual(['These 2 do not protect', 'These 2 protect', expect.stringContaining('with a reason')])
  })
})
