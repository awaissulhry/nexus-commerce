import { describe, expect, it } from 'vitest'
import { customerRefOf } from '../customer-numbers'
import { RETURN_DISPOSITIONS } from '../returns/rules'
import { noticeFrequencyOf, partnerSentence, PARTNER_MESSAGE_TEMPLATES } from '../../portal/notifications/messages'
import type { PartnerEmailFrequency } from '../../portal/notifications/topics'
import { sendBackWords } from './label'
import { DISPOSITION_WORDS, returnOutcomeWords } from './outcome-words'
import { returnNextStep } from './rules'

/** What a customer hears of their return (platform/portal/notifications/rules/returns.ts), word for word in both languages. */
const said = (messageKey: string, params: Record<string, unknown> = {}, locale: 'it' | 'en' = 'en') =>
  partnerSentence({ messageKey, recordLabel: customerRefOf('RETURN', 4)!, params: { yourKind: 'RETURN', yourSeq: 4, ...params } } as never, locale, 'Seed Spa', 'Europe/Rome')

describe('what a customer hears of their return', () => {
  it('our yes, with the last day; without one; when nothing comes back', () => {
    expect(said('portal.return.authorised', { dueAt: '2026-10-30T11:00:00.000Z' })).toBe('We approved your return 4: please send the goods back (by 30 Oct)')
    expect(said('portal.return.authorised', { dueAt: '2026-10-30T11:00:00.000Z' }, 'it')).toBe('Abbiamo approvato il vostro reso 4: rispedite la merce (entro il 30 ott)')
    expect(said('portal.return.authorised', { dueAt: null })).toBe('We approved your return 4: please send the goods back')
    expect(said('portal.return.nothing_back', {}, 'it')).toBe('Abbiamo approvato il vostro reso 4. Non dovete rispedire nulla: vi diciamo noi il prossimo passo')
    expect(said('portal.return.new_day', { dueAt: '2026-11-06T11:00:00.000Z' })).toBe('A new day for your return 4: please send the goods back (by 6 Nov)')
  })

  it('our no with our words, a cancel, a credit without the goods', () => {
    expect(said('portal.return.refused', { reason: 'Outside the days we agreed.' })).toContain('We did not accept your return 4')
    expect(said('portal.return.refused', { reason: 'Outside the days we agreed.' }, 'it')).toContain('il vostro reso 4: «Outside the days we agreed.»')
    expect(said('portal.return.refused', { reason: null }, 'it')).toBe('Non abbiamo accettato il vostro reso 4')
    expect(said('portal.return.cancelled')).toBe('We cancelled your return 4: please do not send the goods')
    expect(said('portal.return.keep_it', {}, 'it')).toBe('Per il vostro reso 4 non dovete rispedire nulla: ricevete una nota di credito')
  })

  it('the order that makes it good names the return', () => {
    const order = (locale: 'it' | 'en', forReturn?: number) => partnerSentence({ messageKey: 'portal.order.confirmed', recordLabel: '#18', params: { yourKind: 'ORDER', yourSeq: 18, ...(forReturn ? { forReturn } : {}) } }, locale, 'Seed Spa', 'Europe/Rome')
    expect(order('en', 4)).toBe('Your order 18 is confirmed: it is for your return 4')
    expect(order('it', 4)).toBe('Il vostro ordine 18 è confermato: è per il vostro reso 4')
    expect(order('en')).toBe('Your order 18 is confirmed')
  })

  it('our last word about sending is no longer true', () => {
    expect(said('portal.return.now_send', { dueAt: '2026-10-30T11:00:00.000Z' })).toBe('A change for your return 4: now please send the goods back (by 30 Oct)')
    expect(said('portal.return.now_send', { dueAt: null }, 'it')).toBe('Una modifica per il vostro reso 4: ora rispedite la merce')
    expect(said('portal.return.now_nothing')).toBe('A change for your return 4: you need to send nothing back any more')
  })

  it('a credit note is named as one, with the invoice it lowers and the return it is for; an invoice says until when it is to pay', () => {
    const paper = (messageKey: string, params: Record<string, unknown>, locale: 'it' | 'en' = 'en') => partnerSentence({ messageKey, recordLabel: 'FT-7', params } as never, locale, 'Seed Spa', 'Europe/Rome')
    expect(paper('portal.credit_note.issued', { ofInvoice: 'FT-4', forReturn: 3 })).toBe('Credit note FT-7 was issued: it lowers invoice FT-4 (your return 3)')
    expect(paper('portal.credit_note.issued', { ofInvoice: 'FT-4', forReturn: null }, 'it')).toBe('È stata emessa la nota di credito FT-7: riduce la fattura FT-4')
    expect(paper('portal.credit_note.issued', { ofInvoice: null, forReturn: 3 })).toBe('Credit note FT-7 was issued: it is for your return 3')
    expect(paper('portal.credit_note.issued', {})).toBe('Credit note FT-7 was issued')
    expect(paper('portal.invoice.issued', { toPay: true, toPayBy: '2026-11-05T22:59:59.999Z' })).toBe('Invoice FT-7 was issued: please pay it by 5 Nov')
    // Who may not pay it is asked for nothing.
    expect(paper('portal.invoice.issued', { toPay: true, toPayBy: '2026-11-05T22:59:59.999Z', pays: false })).toBe('Invoice FT-7 was issued: to be paid by 5 Nov')
    expect(paper('portal.invoice.issued', { toPay: true, toPayBy: null, pays: false })).toBe('Invoice FT-7 was issued: to be paid')
    expect(paper('portal.invoice.issued', { toPay: true, toPayBy: null }, 'it')).toBe('È stata emessa la fattura FT-7: da pagare')
    expect(paper('portal.invoice.issued', {}, 'it')).toBe('È stata emessa la fattura FT-7')
    expect(said('portal.return.called_off')).toBe('We cancelled your return 4')
  })

  it('it is here', () => {
    expect(said('portal.return.here')).toBe('Your return 4 is here: we look at it now')
    expect(said('portal.return.here', {}, 'it')).toBe('Il vostro reso 4 è arrivato: ora lo controlliamo')
  })

  it('the answer after the check: each kind once, in customer words; an unknown one is never shown', () => {
    expect(said('portal.return.answered', { outcomes: ['REPAIR', 'CREDIT_ONLY', 'REPAIR'] })).toBe('We checked your return 4: we repair it and send it back; a credit note')
    expect(said('portal.return.answered', { outcomes: ['RETURN_UNCHANGED'] }, 'it')).toBe('Abbiamo controllato il vostro reso 4: vi viene rispedito com’è arrivato')
    expect(said('portal.return.answered', { outcomes: ['SIZE_EXCHANGE'], sizes: ['XL'] })).toBe('We checked your return 4: the same garment in size XL')
    expect(said('portal.return.answered', { outcomes: ['SIZE_EXCHANGE'], sizes: ['54', null] }, 'it')).toBe('Abbiamo controllato il vostro reso 4: lo stesso capo in taglia 54')
    expect(returnOutcomeWords(['SIZE_EXCHANGE'], 'en')).toBe('the same garment in another size')
    expect(returnOutcomeWords(['NOT_A_WORD'], 'en')).toBe('its page says the result')
    for (const one of RETURN_DISPOSITIONS) for (const locale of ['it', 'en'] as const) expect(returnOutcomeWords([one], locale).toLowerCase()).toBe(DISPOSITION_WORDS[one][locale].toLowerCase())
  })

  it('goes out at once, and no sentence has a place left open', () => {
    const kindTopic = () => 'CLAIMS' as const
    const of = (messageKey: string, frequency: PartnerEmailFrequency | null, kind?: string) =>
      noticeFrequencyOf({ messageKey, recordLabel: '#4', params: { kind } } as never, kindTopic, new Map(frequency ? [['CLAIMS', frequency]] : []))
    // The first visit stores "once a day" for everybody who changes nothing there: our yes with its last day does not wait for the morning.
    for (const chosen of [null, 'DAILY', 'WEEKLY', 'INSTANT'] as const) expect(of('portal.return.authorised', chosen), String(chosen)).toBe('INSTANT')
    expect(of('portal.task.reminded', 'DAILY', 'SEND_GOODS_BACK')).toBe('INSTANT')
    // That it is here asks nothing of them: it keeps their choice.
    expect(of('portal.return.here', 'DAILY')).toBe('DAILY')
    // Switched off is off; every other notice keeps the person's choice.
    expect(of('portal.return.authorised', 'OFF')).toBe('OFF')
    expect(of('portal.claim.sent', 'DAILY')).toBe('DAILY')
    expect(of('portal.task.reminded', 'DAILY', 'ANSWER_QUESTIONNAIRE')).toBe('DAILY')
    for (const key of Object.keys(PARTNER_MESSAGE_TEMPLATES).filter((entry) => entry.startsWith('portal.return.'))) for (const locale of ['it', 'en'] as const) expect(said(key, { outcomes: ['REPLACE'], reason: 'x' }, locale), key).not.toMatch(/[{}]|undefined|\bnull\b/)
  })

  it('the mail says what goes in the parcel, where to and what to write on it', () => {
    const one = { language: 'en' as const, number: '#4', sendTo: { name: 'Seed Works', address: 'Via Esempio 12, 50100 Firenze (FI)' }, lines: [{ description: 'Jacket', size: '52', quantity: 1 }, { description: 'Gloves', size: null, quantity: 2 }] }
    expect(sendBackWords(one)).toBe('What goes in the parcel:\n• 1 × Jacket, size 52\n• 2 × Gloves\n\nSend to: Seed Works\nVia Esempio 12, 50100 Firenze (FI)\n\nWrite #4 clearly on the parcel. The page has the paper to print.')
    expect(sendBackWords({ ...one, language: 'it', sendTo: { name: 'Seed Works', address: null } })).toContain('Indirizzo da concordare: scriveteci prima di spedire.')
    // The invoice's words say the size already: once is enough.
    expect(sendBackWords({ ...one, lines: [{ description: 'Race suit ST-0007, size 52 (made up)', size: '52', quantity: 1 }] })).toContain('• 1 × Race suit ST-0007, size 52 (made up)\n')
    expect(sendBackWords({ ...one, lines: [{ description: 'Race suit ST-0052', size: '52', quantity: 1 }] })).toContain('• 1 × Race suit ST-0052, size 52\n')
    const many = sendBackWords({ ...one, lines: Array.from({ length: 11 }, (_, at) => ({ description: `Piece ${at + 1}`, size: null, quantity: 1 })) })
    expect(many).toContain('Piece 8\nand 3 more: the page lists them all')
    expect(many).not.toContain('Piece 9')
  })

  it('the page: "send it back" until they said it is on its way', () => {
    const facts = { status: 'AUTHORISED' as const, goodsDueBy: null, answerBy: null, rejectReason: null, openTask: false, dispositions: [] }
    expect(returnNextStep(facts)).toMatchObject({ forYou: true, code: 'SEND_IT_BACK' })
    expect(returnNextStep({ ...facts, saidSent: true })).toMatchObject({ forYou: false, code: 'ON_ITS_WAY' })
    expect(returnNextStep({ ...facts, status: 'INSPECTED', dispositions: ['SIZE_EXCHANGE'], exchangeSizes: ['XL'] }).words.en).toBe('Inspected: the same garment in size XL.')
    expect(returnNextStep({ ...facts, status: 'RECEIVED', saidSent: true })).toMatchObject({ code: 'WE_INSPECT' })
  })
})
