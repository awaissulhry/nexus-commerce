import { mailLines, mailLink, mailPage, mailText, mailWords } from './page'
import { describe, expect, it } from 'vitest'
import { compose, formatExpiry } from './compose'
import { attachClock } from '../documents/model'
import { footerOf, legalBlock, privacyNoticeUrl, type CompanyLegal } from './footer'
import { cleanDisplayName, encodeHeaderText, formatAddress, fromLine, mailDate, messageIdFor, replyAddress, replySubject, threadingOf, type IdentityHeaders } from './headers'
import { attachmentName, buildMime } from './mime'
import {
  attachmentSizeProblems,
  canMove,
  MAX_ATTACHMENT_BYTES,
  cleanSubject,
  domainOf,
  failureText,
  identityReady,
  isAddress,
  isNoReplyAddress,
  localeOf,
  normalizeRecipients,
  OUTBOUND_STATUSES,
  recipientProblems,
  statusAfter,
  suppressedRecipients,
  suppressionProblems,
} from './rules'

const COMPANY: CompanyLegal = {
  legalName: 'Pelletteria Esempio S.r.l.',
  address: { line1: 'Via Esempio 1', postalCode: '50100', city: 'Firenze', province: 'FI', country: 'IT' },
  soleShareholder: false,
  inLiquidation: false,
  vatNumber: 'IT00000000000',
  fiscalCode: '00000000000',
  reaOffice: 'FI',
  reaNumber: '123456',
  shareCapital: '10000.00',
  currency: 'EUR',
  pec: 'esempio@pec.example.com',
}
const PRIVACY = privacyNoticeUrl('https://factory.example.com/', '0192f0a0-0000-7000-8000-000000000001')
const IDENTITY: IdentityHeaders = { domain: 'esempio.example.com', fromAddress: 'noreply@esempio.example.com', displayName: 'Esempio', displayNamePolicy: 'PERSON_VIA_COMPANY' }
const decode = (part: string): string => Buffer.from(part.replace(/\r\n/g, ''), 'base64').toString('utf8')

describe('addresses and recipients', () => {
  it('takes plain addresses and refuses anything that could carry a header or a second address', () => {
    for (const ok of ['ada@example.com', 'ada.rossi+quotes@sub.example.co.uk', "o'brien@example.com"]) expect(isAddress(ok)).toBe(true)
    for (const bad of ['', 'ada', '@example.com', 'ada@', 'ada@example', 'Ada <ada@example.com>', 'ada@example.com\r\nBcc: x@example.com', 'a@b@example.com', 'ada@exa mple.com', 'a..b@example.com', `${'a'.repeat(65)}@example.com`]) {
      expect(isAddress(bad), bad).toBe(false)
    }
    expect(domainOf(' Mail.Example.COM. ')).toBe('mail.example.com')
    expect(domainOf('not a domain')).toBeNull()
  })

  it('knows an address nobody reads by its part before the @, in any case (glitch hunt V13-P40#3)', () => {
    for (const nobody of ['noreply@example.com', 'NoReply@example.com', 'no-reply@example.com', 'NO_REPLY@example.com', 'donotreply@example.com', 'Do-Not-Reply@example.com']) {
      expect(isNoReplyAddress(nobody), nobody).toBe(true)
    }
    for (const person of ['ordini@example.com', 'noreply.desk@example.com', 'ada@noreply.example.com', 'noreply', '@example.com', '']) expect(isNoReplyAddress(person), person).toBe(false)
  })

  it('normalizes recipients, each address once, to before cc before bcc', () => {
    const recipients = normalizeRecipients({ to: [' Ada@Example.com', 'ada@example.com'], cc: ['ADA@example.com', 'carlo@example.com'], bcc: ['carlo@example.com', 'eva@example.com'] })
    expect(recipients).toEqual({ to: ['ada@example.com'], cc: ['carlo@example.com'], bcc: ['eva@example.com'] })
    expect(recipientProblems(recipients)).toEqual([])
    expect(recipientProblems(normalizeRecipients({ to: [], cc: ['nope'] }))).toEqual([
      { path: 'body/to', message: 'Name at least one recipient.', words: { en: 'Name at least one recipient.', it: 'Scegli almeno un destinatario.' } },
      { path: 'body/cc/0', message: 'Not an email address.', words: { en: 'Not an email address.', it: 'Non è un indirizzo e-mail.' } },
    ])
    expect(recipientProblems(normalizeRecipients({ to: Array.from({ length: 51 }, (_, index) => `p${index}@example.com`) }))[0]?.message).toMatch(/at most 50/)
  })

  it('finds suppressed recipients wherever they are, with their paths', () => {
    const recipients = normalizeRecipients({ to: ['ada@example.com'], cc: ['gone@example.com'], bcc: ['eva@example.com'] })
    expect(suppressedRecipients(recipients, ['gone@example.com'])).toEqual(['gone@example.com'])
    expect(suppressedRecipients(recipients, new Set<string>())).toEqual([])
    expect(suppressionProblems(recipients, new Set(['gone@example.com', 'eva@example.com']))).toEqual([
      { path: 'body/cc/0', message: expect.stringMatching(/bounced or complained/), words: { en: 'This address bounced or complained before; no mail goes to it.', it: 'Questo indirizzo prima ha rifiutato le nostre e-mail: non gli mandiamo niente.' } },
      { path: 'body/bcc/0', message: expect.stringMatching(/bounced or complained/), words: { en: 'This address bounced or complained before; no mail goes to it.', it: 'Questo indirizzo prima ha rifiutato le nostre e-mail: non gli mandiamo niente.' } },
    ])
  })

  it('keeps a subject on one line and a failure without an address', () => {
    expect(cleanSubject(' Quote\r\nBcc: x@example.com\t 12 ')).toBe('Quote Bcc: x@example.com 12')
    expect(failureText('MessageRejected: Email address is not verified: ada@example.com\n  (eu-south-1)')).toBe('MessageRejected: Email address is not verified: [email] (eu-south-1)')
    expect(localeOf('en-GB')).toBe('en')
    expect(localeOf('de')).toBe('it')
  })
})

describe('the status machine', () => {
  it('moves only forward, and a notification only makes a sent mail worse', () => {
    expect(canMove('QUEUED', 'SENDING')).toBe(true)
    expect(canMove('SENDING', 'QUEUED')).toBe(true)
    expect(canMove('SENT', 'QUEUED')).toBe(false)
    expect(canMove('FAILED', 'QUEUED')).toBe(false)
    expect(canMove('COMPLAINED', 'BOUNCED')).toBe(false)
    // B-TH-038: taken back only while it waits.
    expect(OUTBOUND_STATUSES.filter((status) => canMove(status, 'WITHDRAWN'))).toEqual(['QUEUED'])
    expect(OUTBOUND_STATUSES.filter((status) => canMove('WITHDRAWN', status))).toEqual([])
    expect(OUTBOUND_STATUSES.filter((status) => canMove(status, 'DELIVERED'))).toEqual(['SENT'])
    expect(statusAfter('SENT', 'DELIVERED')).toBe('DELIVERED')
    expect(statusAfter('BOUNCED', 'DELIVERED')).toBe('BOUNCED')
    expect(statusAfter('DELIVERED', 'COMPLAINED')).toBe('COMPLAINED')
    expect(statusAfter('QUEUED', 'DELIVERED')).toBe('QUEUED')
    expect(identityReady({ status: 'ACTIVE', verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS' })).toBe(true)
    expect(identityReady({ status: 'ACTIVE', verificationStatus: 'SUCCESS', dkimStatus: 'PENDING' })).toBe(false)
    expect(identityReady({ status: 'DISABLED', verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS' })).toBe(false)
  })
})

describe('headers', () => {
  it('names the sender as the identity says (COL-024)', () => {
    const ada = { name: 'Ada Esempio', email: 'ada.esempio@esempio.example.com' }
    expect(fromLine(IDENTITY, ada)).toEqual({ name: 'Ada Esempio via Esempio', address: 'noreply@esempio.example.com' })
    expect(fromLine({ ...IDENTITY, displayNamePolicy: 'COMPANY' }, ada)).toEqual({ name: 'Esempio', address: 'noreply@esempio.example.com' })
    expect(fromLine({ ...IDENTITY, displayNamePolicy: 'PERSON_ADDRESS' }, ada)).toEqual({ name: 'Ada Esempio', address: 'ada.esempio@esempio.example.com' })
    // Not at the verified domain: SES would refuse it, so the company's address with the person's name.
    expect(fromLine({ ...IDENTITY, displayNamePolicy: 'PERSON_ADDRESS' }, { name: 'Ada Esempio', email: 'ada@other.example.com' })).toEqual({ name: 'Ada Esempio via Esempio', address: 'noreply@esempio.example.com' })
    expect(fromLine(IDENTITY, null)).toEqual({ name: 'Esempio', address: 'noreply@esempio.example.com' })
  })

  it('never lets a name add a header', () => {
    expect(cleanDisplayName('Ada\r\nBcc: eve@example.com "x" <y>')).toBe('Ada Bcc: eve@example.com x y')
    expect(formatAddress({ name: 'Ada "the boss"', address: 'a@example.com' })).toBe('"Ada the boss" <a@example.com>')
    const encoded = formatAddress({ name: 'Niccolò Società Àèìòù '.repeat(3), address: 'n@example.com' })
    expect(encoded).toMatch(/^=\?UTF-8\?B\?/)
    for (const word of encoded.replace(' <n@example.com>', '').split('\r\n ')) expect(word.length).toBeLessThanOrEqual(75)
    expect(encodeHeaderText('Plain subject')).toBe('Plain subject')
  })

  it('threads a reply: In-Reply-To the latest mail, References the first and the latest ones', () => {
    expect(threadingOf([])).toEqual({ inReplyTo: null, references: [] })
    expect(threadingOf(['<a@x.example>', '<b@x.example>'])).toEqual({ inReplyTo: '<b@x.example>', references: ['<a@x.example>', '<b@x.example>'] })
    const many = Array.from({ length: 14 }, (_, index) => `<m${index}@x.example>`)
    const { inReplyTo, references } = threadingOf(many)
    expect(inReplyTo).toBe('<m13@x.example>')
    expect(references).toEqual(['<m0@x.example>', ...many.slice(5)])
    expect(threadingOf(['not-an-id', '<ok@x.example>']).references).toEqual(['<ok@x.example>'])
    expect(replyAddress('abcdefghijklmnopqrstuvwxyz', 'reply.esempio.example.com')).toBe('r-abcdefghijklmnopqrstuvwxyz@reply.esempio.example.com')
    expect(messageIdFor('0192f0a0-0000-7000-8000-000000000002', 'esempio.example.com')).toBe('<0192f0a0-0000-7000-8000-000000000002@esempio.example.com>')
    expect(replySubject('Re: Quote 12')).toBe('Re: Quote 12')
    expect(replySubject(' Quote 12 ')).toBe('Re: Quote 12')
    expect(mailDate(new Date('2026-10-28T09:00:00Z'))).toBe('Wed, 28 Oct 2026 09:00:00 +0000')
  })
})

describe('the footer (c.c. art. 2250, GDPR art. 13-14)', () => {
  it('prints the legal block as the company documents do (documents/legal.ts), in Italian and English', () => {
    expect(legalBlock(COMPANY, 'it')).toEqual([
      'Pelletteria Esempio S.r.l.',
      'Sede legale: Via Esempio 1, 50100 Firenze (FI)',
      'P. IVA IT00000000000 · C.F. 00000000000',
      'Registro Imprese di FI n. 00000000000 · REA FI-123456',
      'Capitale sociale versato € 10.000,00',
      'PEC: esempio@pec.example.com',
    ])
    expect(legalBlock(COMPANY, 'en')).toContain('Paid-up share capital €10,000.00')
    // c. 3 and c. 4: a company in liquidation says so after its name; one with a single shareholder says that too.
    const winding = legalBlock({ ...COMPANY, soleShareholder: true, inLiquidation: true }, 'it')
    expect(winding[0]).toBe('Pelletteria Esempio S.r.l. in liquidazione')
    expect(winding).toContain('Capitale sociale versato € 10.000,00 · Società con socio unico')
    expect(legalBlock({ ...COMPANY, soleShareholder: true, inLiquidation: true }, 'en')[0]).toBe('Pelletteria Esempio S.r.l. in liquidation')
    // A sole trader: no capital, no register line; only what exists.
    expect(legalBlock({ legalName: 'Mario Esempio', vatNumber: 'IT11111111111', address: null, fiscalCode: null, reaOffice: null, reaNumber: null, shareCapital: null, currency: 'EUR' }, 'it')).toEqual(['Mario Esempio', 'P. IVA IT11111111111'])
  })

  it('links the company privacy notice in text and HTML, escaped', () => {
    const footer = footerOf({ ...COMPANY, legalName: 'A <b>&</b> B' }, PRIVACY, 'it')
    expect(PRIVACY).toBe('https://factory.example.com/privacy/0192f0a0-0000-7000-8000-000000000001')
    expect(footer.text).toContain(`Informativa privacy (artt. 13-14 GDPR): ${PRIVACY}`)
    expect(footer.html).toContain(`<a href="${PRIVACY}"`)
    expect(footer.html).toContain('A &lt;b&gt;&amp;&lt;/b&gt; B')
    expect(footer.html).not.toContain('<b>')
    expect(() => footerOf(COMPANY, 'javascript:alert(1)', 'it')).toThrow(/http/)
  })
})

describe('compose', () => {
  const context = { locale: 'it' as const, company: COMPANY, privacyUrl: PRIVACY }

  it('a thread message: the person text, their signature, the shared files, the footer; HTML escaped', () => {
    const mail = compose(
      { template: 'thread.message', link: null, body: 'Buongiorno,\necco l\'offerta.\n\n<script>alert(1)</script>', senderName: 'Ada Esempio', companyName: 'Esempio', attachmentNames: ['Offerta <12>.pdf'] },
      context,
    )
    expect(mail.subject).toBeNull()
    expect(mail.text).toContain('Buongiorno,\necco l\'offerta.')
    expect(mail.text).toContain('Ada Esempio\nEsempio')
    expect(mail.text).toContain('Allegati:\n- Offerta <12>.pdf')
    expect(mail.text).toContain('Registro Imprese di FI')
    expect(mail.text).toContain(PRIVACY)
    expect(mail.html).not.toContain('<script>')
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(mail.html).toContain('Offerta &lt;12&gt;.pdf')
    expect(mail.html).toContain('Buongiorno,<br>ecco l&#39;offerta.')
  })

  it('an invitation carries its link (http(s) only), its expiry and the footer, in the reader language', () => {
    const expiresAt = new Date('2026-10-31T09:00:00Z')
    const link = 'https://factory.example.com/accept-invitation#token=abc%2Edef'
    const it_ = compose({ template: 'auth.invitation', recipientName: 'Eva', inviterName: 'Ada Esempio', tenantName: 'Gruppo Esempio', link, expiresAt }, context)
    expect(it_.subject).toBe('Invito a Gruppo Esempio su Nexus Factory')
    expect(it_.text).toContain(link)
    expect(it_.text).toContain('Ada Esempio ti ha invitato')
    expect(it_.text).toContain(formatExpiry(expiresAt, 'it', 'Europe/Rome'))
    // A company in Lahore writes its own hour, and names it.
    const lahore = compose({ template: 'auth.password_reset', recipientName: 'Eva', link, expiresAt }, { ...context, locale: 'en', company: attachClock({ ...context.company }, 'Asia/Karachi') })
    expect(lahore.text).toContain('14:00 (Asia/Karachi)')
    expect(it_.html).toContain(`href="${link}"`)
    const en = compose({ template: 'auth.password_reset', recipientName: 'Eva', link, expiresAt }, { ...context, locale: 'en' })
    expect(en.subject).toBe('New password for Nexus Factory')
    expect(en.text).toContain('Privacy notice (GDPR art. 13-14)')
    expect(() => compose({ template: 'auth.password_reset', recipientName: 'Eva', link: 'javascript:alert(1)', expiresAt }, context)).toThrow(/http/)
    expect(formatExpiry(expiresAt, 'it', 'Europe/Rome')).toBe('31/10/26, 10:00 (ora italiana)')
    expect(formatExpiry(expiresAt, 'en', 'Europe/Rome')).toMatch(/ \(Italian time\)$/)
    expect(formatExpiry(expiresAt, 'en', 'America/New_York')).toMatch(/ \(America\/New_York\)$/)
  })
})

describe('the MIME message', () => {
  const base = {
    id: '0192f0a0-0000-7000-8000-000000000002',
    from: { name: 'Ada Esempio via Esempio', address: 'noreply@esempio.example.com' },
    to: ['buyer@example.com'],
    cc: ['boss@example.com'],
    replyTo: 'r-abcdefghijklmnopqrstuvwxyz@reply.esempio.example.com',
    subject: 'Offerta – giacche',
    messageId: '<0192f0a0-0000-7000-8000-000000000002@esempio.example.com>',
    inReplyTo: '<prev@example.com>',
    references: ['<first@example.com>', '<prev@example.com>'],
    date: new Date('2026-10-28T09:00:00Z'),
    text: 'Testo con àccenti',
    html: '<p>Testo</p>',
    automatic: false,
  }

  it('writes the headers, both parts in base64, and never the bcc', () => {
    const raw = buildMime(base)
    const head = raw.split('\r\n\r\n')[0]!
    expect(head).toContain('From: "Ada Esempio via Esempio" <noreply@esempio.example.com>')
    expect(head).toContain('To: buyer@example.com')
    expect(head).toContain('Cc: boss@example.com')
    expect(head).toContain('Reply-To: r-abcdefghijklmnopqrstuvwxyz@reply.esempio.example.com')
    expect(head).toContain('Message-ID: <0192f0a0-0000-7000-8000-000000000002@esempio.example.com>')
    expect(head).toContain('In-Reply-To: <prev@example.com>')
    expect(head).toContain('References: <first@example.com>\r\n <prev@example.com>')
    expect(head).toMatch(/Subject: =\?UTF-8\?B\?/)
    expect(head).not.toMatch(/Bcc|Auto-Submitted/)
    expect(raw).toContain('boundary="=_alt_0192f0a0000070008000000000000002"')
    const part = (type: string) => new RegExp(`Content-Type: ${type}; charset=UTF-8\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`).exec(raw)?.[1] ?? ''
    expect(decode(part('text/plain'))).toBe('Testo con àccenti')
    expect(decode(part('text/html'))).toBe('<p>Testo</p>')
    expect(raw.endsWith('--=_alt_0192f0a0000070008000000000000002--\r\n')).toBe(true)
    expect(raw.split('\r\n').every((line) => line.length <= 998)).toBe(true)
  })

  it('marks system mail as automatic and has no Reply-To without a reply address', () => {
    const raw = buildMime({ ...base, replyTo: null, inReplyTo: null, references: [], automatic: true })
    expect(raw).toContain('Auto-Submitted: auto-generated')
    expect(raw).not.toContain('Reply-To')
    expect(raw).not.toContain('In-Reply-To')
  })

  it('attaches files: a multipart/mixed around the text and HTML, each file in base64 with a safe name', () => {
    const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0xff, 0x00])
    const raw = buildMime({ ...base, attachments: [{ filename: 'Preventivo giacche.pdf', contentType: 'application/pdf', content: pdf }, { filename: '../Prezzi\r\n"città".csv', contentType: 'text/csv; x', content: Buffer.from('a;b') }] })
    expect(raw).toContain('Content-Type: multipart/mixed; boundary="=_mix_0192f0a0000070008000000000000002"')
    expect(raw).toContain('--=_mix_0192f0a0000070008000000000000002\r\nContent-Type: multipart/alternative; boundary="=_alt_0192f0a0000070008000000000000002"')
    expect(raw).toContain('Content-Type: application/pdf; name="Preventivo giacche.pdf"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="Preventivo giacche.pdf"\r\n\r\n' + Buffer.from(pdf).toString('base64'))
    expect(raw).toContain(`Content-Type: application/octet-stream; name="Prezzi citt_ .csv"`)
    expect(raw).toContain(`filename*=UTF-8''Prezzi%20citt%C3%A0%20.csv`)
    expect(raw.endsWith('--=_mix_0192f0a0000070008000000000000002--\r\n')).toBe(true)
    expect(attachmentName('C:\\tmp\\a.pdf')).toBe('a.pdf')
    expect(attachmentName('\r\n')).toBe('attachment')
  })

  it('caps the attachments of one mail at 10 MB together', () => {
    expect(attachmentSizeProblems([MAX_ATTACHMENT_BYTES - 1, 1])).toEqual([])
    expect(attachmentSizeProblems([MAX_ATTACHMENT_BYTES, 1])).toEqual([{ path: 'body/attachments', message: expect.stringMatching(/hold 10\.1 MB together; a mail carries at most 10 MB/), words: { en: 'The attachments hold 10.1 MB together; a mail carries at most 10 MB. Share the larger files by link instead.', it: 'Gli allegati insieme sono 10.1 MB; una e-mail porta al massimo 10 MB. I file più grandi condividili con un link.' } }])
  })

  it('refuses a line break smuggled into a header value', () => {
    expect(() => buildMime({ ...base, to: ['a@example.com\r\nBcc: eve@example.com'] })).toThrow(/line break/)
  })
})

describe('one look for every mail (./page)', () => {
  const url = 'https://portal.example.com/l#token=abc'
  const words = (body: string, own = url) => mailWords(body, { url: own, label: 'Open the page' })
  it('the line that is the mail’s own link is the button, its address small below; the words around it stay', () => {
    const html = words(`Hello,\n\nOpen the link by 28 Dec:\n${url}\n\nThank you.`)
    expect(html).toBe(mailText('Hello,') + mailText('Open the link by 28 Dec:') + mailLink(url, 'Open the page') + mailText('Thank you.'))
    expect(html.match(/<a /g)).toHaveLength(1)
  })
  it('words and that link on one line: the words are the button', () => {
    expect(words(`Answer in the portal: ${url}`)).toBe(mailLink(url, 'Answer in the portal'))
  })
  it('nobody can put a button of theirs into it: any other link stays words, also one of our own site', () => {
    const others = ['https://evil.example.net/l', 'Press here: https://portal.example.com/l#token=other', 'https://portal.example.com/p/orders', 'https://portal.example.com\\@evil.example.net/x', `- Q-1: ${url}`, `${url} b`]
    for (const body of others) expect(words(body), body).toBe(mailText(body))
    expect(mailWords(url, null)).toBe(mailText(url))
  })
  it('the button holds the address as a browser reads it, never the typed text; a mail whose own link is no web address has none', () => {
    expect(words('https://portal.example.com\\@evil.example.net/x', 'https://portal.example.com\\@evil.example.net/x')).toContain('href="https://portal.example.com/@evil.example.net/x"')
    expect(words('javascript:alert(1)', 'javascript:alert(1)')).toBe(mailText('javascript:alert(1)'))
  })
  it('every character is escaped, in the words, the button and the address', () => {
    const odd = 'https://portal.example.com/l?a=1&b="x"'
    expect(words(`<b>Look</b>: ${odd}`, odd)).not.toMatch(/<b>|&b=|"x"/)
  })
  it('the mail of a question has its own words on the button; a mail without a link of its own has no button', () => {
    const mail = (link: string | null) => compose({ template: 'thread.message', body: `Hello,\n${url}`, link, senderName: null, companyName: 'Seed A', attachmentNames: [], linkLabel: 'Look and answer' }, { company: COMPANY, locale: 'en', privacyUrl: 'https://portal.example.com/privacy/1' })
    expect(mail(url).html).toContain('>Look and answer</a>')
    expect(mail(url).text).toContain(url)
    expect(mail(null).html).not.toContain('Look and answer')
  })
})

describe('how every mail looks', () => {
  const page = mailPage(mailText('Hello,'))

  it('names its own ground and letters on the elements, so a mail program that drops the style sheet or darkens the page leaves it readable', () => {
    const bare = page.replace(/<style>.*?<\/style>/, '')
    expect(bare).toMatch(/<div class="m-page" style="[^"]*background:#ffffff;color:#222222/)
    expect(page).toContain('prefers-color-scheme:dark')
    expect(page).toContain('width=device-width')
  })

  it('a button is high enough for a finger, and a long word goes on in a second line', () => {
    const style = /<a class="m-button"[^>]*style="([^"]*)"/.exec(mailLink('https://factory.example/l', 'Open'))![1]!
    const [, padding] = /padding:(\d+)px/.exec(style)!
    const [, line] = /line-height:(\d+)px/.exec(style)!
    expect(Number(padding) * 2 + Number(line)).toBeGreaterThanOrEqual(44)
    expect(page).toContain('overflow-wrap:break-word')
  })

  it('a sum and its currency stay together; lines with a mark are a list, their words escaped', () => {
    expect(mailText('Total: € 1.234.567,89, or 12,50 EUR and 40 %.')).toContain('€\u00a01.234.567,89, or 12,50\u00a0EUR and 40\u00a0%.')
    expect(mailText('Papers:\n- Invoice\n- <b>List</b>\nThank you.')).toBe(
      '<p style="margin:0 0 4px">Papers:</p><ul style="margin:0 0 12px;padding-left:20px"><li style="margin:0 0 4px">Invoice</li><li style="margin:0 0 4px">&lt;b&gt;List&lt;/b&gt;</li></ul><p style="margin:0 0 12px">Thank you.</p>',
    )
  })

  it('a row of a list is a way only when the sender made its address; a stranger’s address in a row stays words', () => {
    const ours = 'https://factory.example/l/approve#key=a'
    const html = mailWords(`Two wait:\n- PO-1: ${ours}\n- PO-2: https://evil.example/x`, null, [ours])
    expect(html).toContain(`<a class="m-way" href="${ours}"`)
    expect(html).toContain('>PO-1</a>')
    expect(html).not.toContain('href="https://evil.example')
  })

  it('a summary: the line with the door is the one button, how to stop it stands small at the end, and no other line can be either', () => {
    const at = { door: 'https://factory.example/w/A/home/today', stop: 'https://factory.example/w/A/home/notifications' }
    const html = mailLines(['Yesterday.', '', '• Shipped: 4', 'Order of: https://evil.example/x', `Open Today: ${at.door}`, `Change or stop this e-mail: ${at.stop}`], at)
    expect(html.match(/<a /g)).toHaveLength(2)
    expect(html).toContain('>Open Today</a>')
    expect(html.indexOf(at.stop)).toBeGreaterThan(html.indexOf(at.door))
    expect(html).toContain('>Change or stop this e-mail</a>')
    expect(html).not.toContain('href="https://evil.example')
  })

  it('is signed once: words that end with the company’s name get no second signature', () => {
    const sign = (body: string) => compose({ template: 'thread.message', body, senderName: 'Anna Esempio', companyName: 'Officina Demo', attachmentNames: [], link: null }, { locale: 'en', company: COMPANY, privacyUrl: PRIVACY }).text
    expect(sign('The invoice.\n\nAnna Esempio\nOfficina Demo').match(/Officina Demo/g)!.length).toBe(sign('x').match(/Officina Demo/g)!.length)
    expect(sign('The invoice.')).toContain('Anna Esempio\nOfficina Demo')
  })
})
