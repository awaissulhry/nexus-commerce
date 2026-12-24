import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../flow-words'

/**
 * owr-s2-16b step 6 — look round 2 (LF2/look/S2.md S2-14 "What we make it to") on the office order's Production, as the design (prototype
 * rec.js:466-469): the head counts the lines; the answer is "The design: [Not sent for approval]" (the band's Design state as its chip) with
 * "Design change: open the chat" (the thread's Reply box, for who may write in it); the styles' patterns and the customer's tech pack stay
 * below. A design case keeps today's answer. Written; run by the lead rule (heavy.sh, the changed area).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('What we make it to: the design\'s answer and count', () => {
  const view = read('./MakeToSection.tsx')
  it('the chip by the Design state (none · approved · waits · change), its words in the design\'s', () => {
    expect(view).toContain("const DESIGN_TONE = { NONE: 'neutral', APPROVED: 'success', WAITS: 'info', CHANGE: 'warning', BEFORE: 'warning', BACK: 'warning' } as const")
    // owr-s2-f1: HELP (the designer helps) reads as NONE here, as P's dstate ("Not sent for approval").
    expect(view).toContain("const designKey = designState === null || designState === 'HELP' ? 'NONE' : designState")
    expect(view).toContain("{f('owr.make.design')} <Tag tone={DESIGN_TONE[designKey]}>{f(`owr.make.state.${designKey}`)}</Tag>")
  })
  it('the chat door only for who may write in the thread; the head counts the lines; a design case keeps today\'s answer', () => {
    expect(view).toContain("{mayAsk ? (")
    expect(view).toContain("onClick={() => frame?.compose?.({ messageId: null, mode: 'reply' })}>")
    expect(view).toContain('count={model.flow ? goodsLines(order).length : undefined} answer={designAnswer ?? answer}')
  })
})

describe('words in en AND it', () => {
  it('every new key', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['owr.make.design', 'owr.make.state.NONE', 'owr.make.state.APPROVED', 'owr.make.state.WAITS', 'owr.make.state.CHANGE', 'owr.make.chat']) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
