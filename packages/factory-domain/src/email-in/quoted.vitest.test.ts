import { describe, expect, it } from 'vitest'
import { paymentNoticeMail } from '../receivables/notices/notices'
import { withoutQuotedSums } from './quoted'

const MAIL = { inTheChat: 'Dear Made-up & Sons,\n\nwe received your payment of 12 Dec 2026.\n- INV-2026-0001', inTheMail: 'Dear Made-up & Sons,\n\nwe received your payment of €1,234.56 of 12 Dec 2026.\n- INV-2026-0001: €1,000.00', answered: false }
const quoted = MAIL.inTheMail.split('\n').map((line) => `> ${line}`).join('\n')

describe('what an answer quotes of a mail that said more than its message', () => {
  it('leaves out the figures only the mail named, below our first line; the writer’s own words, days and numbers stay', () => {
    const said = withoutQuotedSums(`Thank you, 1,234.56 is right.\n\nOn 12 Dec 2026 Made-up wrote:\n${quoted}`, [MAIL])
    expect(said).toContain('Thank you, 1,234.56 is right.')
    expect(said).toContain('> we received your payment of €… of 12 Dec 2026.\n> - INV-2026-0001: €…')
  })

  it('does so in the html, where the name is written otherwise', () => {
    expect(withoutQuotedSums('<p>Ok</p><blockquote>Dear Made-up &amp; Sons,<br>€1,234.56 of 12 Dec 2026</blockquote>', [MAIL])).toBe('<p>Ok</p><blockquote>Dear Made-up &amp; Sons,<br>€… of 12 Dec 2026</blockquote>')
  })

  it('finds our words where a mail program broke the line, cut the greeting, quoted them twice or made a link of a number', () => {
    for (const [answer, said] of [
      ['Ok\n> Dear Made-up\n> & Sons,\n> we received your payment of\n> 1,234.56\u00a0€', 'Ok\n> Dear Made-up\n> & Sons,\n> we received your payment of\n> …\u00a0€'],
      ['1,234.56 is right\n-----\nFrom: Made-up\nwe received your payment of €1,234.56 of 12 Dec 2026', '1,234.56 is right\n-----\nFrom: Made-up\nwe received your payment of €… of 12 Dec 2026'],
      [`${quoted}\n>> we received your payment of €1,234.56`, `${quoted.replace('1,234.56', '…').replace('1,000.00', '…')}\n>> we received your payment of €…`],
      ['<p>Dear <b>Made-up</b> &amp; Sons,</p><a href="tel:1,234.56">1,234.56</a>', '<p>Dear <b>Made-up</b> &amp; Sons,</p><a href="tel:…">…</a>'],
    ] as const)
      expect(withoutQuotedSums(answer, [MAIL])).toBe(said)
  })

  it('touches no mail that quotes nothing of ours, and looks through the whole of one that answers ours without our words', () => {
    const own = 'We pay 1,000.00 tomorrow.'
    expect(withoutQuotedSums(own, [MAIL])).toBe(own)
    expect(withoutQuotedSums('Ok\n| payment of €1,234.56 of 12 Dec 2026', [{ ...MAIL, answered: true }])).toBe('Ok\n| payment of €… of 12 Dec 2026')
    expect(withoutQuotedSums('1,234.567 and 21,234.56', [{ ...MAIL, answered: true }])).toBe('1,234.567 and 21,234.56')
  })

  it('does so with the notice of a payment as it is, in both languages: what stays is what the conversation says already', () => {
    for (const language of ['it', 'en'] as const) {
      const notice = paymentNoticeMail({ language, companyName: 'Test Atelier', customerName: 'Rossi & Figli S.r.l.', receivedOn: '2026-11-14', currency: 'EUR', amount: 123450, placed: [{ number: 'FT-2026-00001', amount: 120000 }], unplaced: 3450 })
      const mail = { inTheChat: notice.body, inTheMail: notice.textWithSums, answered: false }
      for (const quote of [notice.textWithSums, notice.textWithSums.split('\n').map((line) => `> ${line}`).join('\n'), notice.textWithSums.replaceAll(' ', '\u202f')]) {
        const said = withoutQuotedSums(`OK\n\n${quote}`, [mail])
        expect(said).not.toMatch(/1[.,]234|1[.,]200|34[.,]50/)
        expect(said).toContain('FT-2026-00001')
        expect(said).toContain('2026')
      }
    }
  })

  it('is quick on a long mail that repeats our first word', () => {
    const long = 'Dear & '.repeat(60_000)
    const from = performance.now()
    expect(withoutQuotedSums(long, [MAIL])).toBe(long)
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})
