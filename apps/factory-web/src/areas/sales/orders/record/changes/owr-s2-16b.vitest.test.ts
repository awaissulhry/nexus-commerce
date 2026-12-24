import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../flow-words'

/**
 * owr-s2-16b step 4 — look round 2 (LF2/look/S2.md M-48 "Customer's agreement") on the office order's Changes, as the design (prototype
 * rec.js:578-585 agreementOf, :592 the card): ONE chip and ONE sentence in the design's words, the head's doors (Ask <customer> to accept ·
 * Send the design for approval), THEIR ORDER | OUR CONFIRMATION side by side; the confirmation's own card (the legal paper's doors) kept
 * under them. What changed's columns are the base's ONE log view (shared-asks 02:40, BASE). Written; run by the lead rule.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('Customer\'s agreement: the design face', () => {
  const section = read('./view/AgreementSection.tsx')
  const design = section.slice(section.indexOf('function DesignAgreement('))
  it('the design face takes over on the real page (model.flow); a design case keeps today\'s card', () => {
    expect(section).toContain('if (model.flow) return <DesignAgreement order={order} model={model} actions={actions} state={state} title={title} info={info} askButton={buttons?.[0] ?? null} answer={answer} />')
    expect(section).toContain('<Section id="confirmation" {...sectionMarkOf(model.flow, \'confirmation\')} title={title} answer={answer} info={info} buttons={buttons}>')
  })
  it('THEIR ORDER: an order made of a quote names the customer\'s yes to it, also when they had sent an order before', () => {
    const theirs = design.slice(design.indexOf('const theirs ='))
    expect(theirs.indexOf("t('changesTab.agreement.accepted'")).toBeGreaterThan(0)
    expect(theirs.indexOf("t('changesTab.agreement.accepted'")).toBeLessThan(theirs.indexOf("f('owr.agree.sentBy'"))
  })
  it('the chip and the sentence: waiting · not confirmed · agreed (or the design waits); the other states keep today\'s words', () => {
    expect(design).toContain("state.kind === 'waiting'\n      ? { tag: f('owr.agree.tag.waiting'), tone: 'warning', sentence: f('owr.agree.waiting') }")
    expect(design).toContain("{ tag: f('owr.agree.tag.notConfirmed'), tone: 'neutral', sentence: f('owr.agree.notConfirmed') }")
    expect(design).toContain("{ tag: f('owr.agree.tag.design'), tone: 'info', sentence: `${f('owr.agree.agreed')} ${f('owr.agree.designWaits')}` }")
    expect(design).toContain("{ tag: f('owr.agree.tag.agreed'), tone: 'success', sentence: f('owr.agree.agreed') }")
    expect(design).toContain(': (\n    answer\n  )')
  })
  it('the head: Ask <customer> to accept, then Send the design for approval (its bare button); a refusal said in the card', () => {
    expect(design).toContain('buttons={[askButton, send, proof].filter((door) => door !== null)}')
    expect(design).toContain('<SendDesignDoor key="send-design" design={flow.design} onSend={actions?.flow?.onSendDesign} bare />')
    expect(design).toContain("title={f(flow.design.problem) /* gh-s1-words-2 (E8): always a key of ours */}") // gh-s1-words-2: every refusal is a key
  })
  it('THEIR ORDER | OUR CONFIRMATION in the design\'s two columns; the confirmation\'s card kept; the revision\'s Ask door while never asked', () => {
    const at = ['<dl className="fw-flow-kv">', "f('owr.agree.theirs')", "f('owr.agree.ours')", '<ConfirmationCard'].map((part) => design.indexOf(part))
    expect(at.every((value) => value > -1)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(design).toContain("{state.kind === 'notAsked' ? <TheirYes order={order} model={model} actions={actions} /> : null}")
    // never an amount: the two facts are names, days and versions
    expect(design).not.toMatch(/money\(|formatLegalMoney|grossAmount|netAmount/)
  })
})

describe('words in en AND it', () => {
  it('every new key', () => {
    const keys = ['owr.agree.tag.waiting', 'owr.agree.tag.notConfirmed', 'owr.agree.tag.design', 'owr.agree.tag.agreed', 'owr.agree.waiting', 'owr.agree.notConfirmed', 'owr.agree.agreed', 'owr.agree.designWaits', 'owr.agree.theirs', 'owr.agree.ours', 'owr.agree.sentBy', 'owr.agree.sent', 'owr.agree.notYet', 'owr.agree.confirmed']
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
