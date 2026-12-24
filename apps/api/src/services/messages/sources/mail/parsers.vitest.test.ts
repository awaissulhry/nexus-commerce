/**
 * Messages › mail — the pure parts: who sent it, the words, the order. Every mail here is made up from what help desks and
 * the channels write about their mails; the real layouts must be seen before the switch goes on.
 */
import { describe, expect, it } from 'vitest'
import { htmlToPlain, tidy } from '../plain-text.js'
import { amazonDomain, buyerWords, parseAmazon } from './amazon.js'
import { parseEtsy } from './etsy.js'
import { parseMail } from './handle-mail.js'
import { cutQuoted, plainOf, shopNumbersOf } from './mail-text.js'
import { NOT_CHECKED, notUnderstood, type MailInput } from './parsed-mail.js'
import { mailOf } from './resend-read.js'
import { organisationOf, personOf, proofOf, type Proof } from './sender-check.js'
import { contactForm, NOT_PROVEN, parseShop } from './shop.js'

const input = (over: { from: string; subject?: string; text?: string; html?: string; replyTo?: string; headers?: Record<string, string>; proof?: Proof }): MailInput => {
  const mail = mailOf('mail-1', { from: over.from, subject: over.subject ?? '', text: over.text ?? null, html: over.html ?? null, reply_to: over.replyTo, headers: over.headers ?? {}, message_id: '<m1@example.test>' })
  return { mail, from: personOf(over.from)!, proof: over.proof ?? 'proven', plain: plainOf(mail), own: new Set(['answers@shop.example.test']) }
}

describe('who sent it', () => {
  it.each([
    ['"Anna R. - Amazon Marketplace" <x1+a@marketplace.amazon.it>', { name: 'Anna R. - Amazon Marketplace', address: 'x1+a@marketplace.amazon.it', domain: 'marketplace.amazon.it' }],
    ['ANNA@Example.Test', { name: null, address: 'anna@example.test' }],
    ['"real@amazon.it" <evil@bad.example>', { name: 'real@amazon.it', address: 'evil@bad.example' }],
  ])('%s', (value, person) => expect(personOf(value)).toMatchObject(person))
  it.each(['', 'no address', 'a@b', 'a@b.example, c@d.example', '<a@b.example> <c@d.example>x'])('no whole address: "%s"', (value) => expect(personOf(value)).toBeNull())

  it('Amazon’s domains and the ones that only look like it', () => {
    expect([amazonDomain('marketplace.amazon.co.uk'), amazonDomain('amazon.de'), amazonDomain('bounces.amazon.com.be')]).toEqual([{ market: 'UK', buyers: true }, { market: 'DE', buyers: false }, { market: 'BE', buyers: false }])
    for (const domain of ['amazon.it.evil.example', 'myamazon.it', 'amazon.evil', 'marketplace-amazon.it', 'amazon', 'xmarketplace.amazon.example']) expect(amazonDomain(domain), domain).toBeNull()
    expect([organisationOf('mail.marketplace.amazon.co.uk'), organisationOf('amazon.it')]).toEqual(['amazon.co.uk', 'amazon.it'])
  })

  const SES = 'amazonses.com; '
  it.each<[string, string[], string, Proof]>([
    ['DKIM of the same organisation', [`${SES}spf=fail (x) client-ip=1.2.3.4; envelope-from=a@forwarder.example; helo=x; dkim=pass header.i=@amazon.it; dmarc=none header.from=amazon.it;`], 'marketplace.amazon.it', 'proven'],
    ['SPF of the same organisation', [`${SES}spf=pass (spfCheck: domain of bounces.amazon.it designates 1.2.3.4 as permitted sender) client-ip=1.2.3.4; envelope-from=b@bounces.amazon.it; helo=x;`], 'amazon.it', 'proven'],
    ['both pass, but for the forger’s own domain', [`${SES}spf=pass client-ip=1.2.3.4; envelope-from=a@evil.example; helo=evil.example; dkim=pass header.i=@evil.example; dmarc=fail header.from=amazon.it;`], 'amazon.it', 'failed'],
    ['nothing passed', [`${SES}spf=softfail; dkim=none; dmarc=fail header.from=amazon.it`], 'amazon.it', 'failed'],
    ['no result at all', [], 'amazon.it', 'unknown'],
    ['only another server says so', ['mx.evil.example; dkim=pass header.i=@amazon.it'], 'amazon.it', 'unknown'],
    ['the forger wrote a result into the mail himself', [`${SES}dkim=pass header.i=@amazon.it`, `${SES}spf=pass envelope-from=a@evil.example; dkim=none`], 'amazon.it', 'failed'],
    ['a result hidden in a comment', [`${SES}spf=pass (dkim=pass header.i=@amazon.it) envelope-from=a@evil.example`], 'amazon.it', 'failed'],
    ['a result hidden in the sender’s name', [`${SES}spf=pass envelope-from=dmarc=pass/header.from=amazon.it@evil.example; helo=x`], 'amazon.it', 'failed'],
    ['a result hidden in quotes', [`${SES}spf=pass envelope-from="a; dkim=pass header.i=@amazon.it ;"@evil.example; helo=x`], 'amazon.it', 'failed'],
  ])('%s', (_name, results, domain, proof) => expect(proofOf(results, domain)).toBe(proof))
})

describe('the words', () => {
  it('HTML becomes lines; scripts, styles, hidden parts, addresses of links and tags are gone', () => {
    expect(htmlToPlain('<html><head><title>T</title><style>.a{}</style></head><body><p>Ciao&nbsp;a tutti &amp; grazie<br>Anna</p><script>steal()</script><ul><li>uno</li><li>due</li></ul><a href="https://evil.example/x">Clicca</a><img src=x onerror=alert(1)></body></html>')).toBe('Ciao a tutti & grazie\nAnna\n\n• uno\n• due\n\nClicca')
    expect(htmlToPlain('&lt;script&gt;alert(1)&lt;/script&gt; 5 &lt; 6 &#8364; &#x1F600; &unknown;')).toBe('<script>alert(1)</script> 5 < 6 € 😀 &unknown;')
    expect(htmlToPlain('<p>taglia <L e poi altro</p>')).toContain('altro')
  })
  it('hidden signs go, and a very long mail is cut and says so', () => {
    expect(tidy('a\u0000b\u202ec\u200b d\r\n\r\n\r\n\r\ne')).toBe('abc d\n\ne')
    expect(tidy('x'.repeat(60_000))).toMatch(/x\n\n\[Nexus cut this message here/)
  })
  it('a hostile mail costs no time', () => {
    const started = Date.now()
    htmlToPlain('<script'.repeat(50_000)); htmlToPlain('<!--'.repeat(50_000)); htmlToPlain(`<p ${'a='.repeat(200_000)}`); cutQuoted(`Il ${'a '.repeat(50_000)}`); buyerWords('Message:\n'.repeat(20_000)); shopNumbersOf('ordine '.repeat(30_000)); proofOf([`amazonses.com; ${'('.repeat(20_000)}`], 'amazon.it')
    expect(Date.now() - started).toBeLessThan(3_000)
  })
  it.each([
    ['Sì, va bene.\n\nIl giorno gio 24 dic 2026 alle 10:00 Negozio <a@b.example> ha scritto:\n> Buongiorno', 'Sì, va bene.'],
    ['Ja!\nAm 24.12.2026 um 10:00 schrieb Shop:\n> Hallo', 'Ja!'],
    ['Yes\n\nOn Thu, 24 Dec 2026 at 10:00, Shop <a@b.example>\nwrote:\nold', 'Yes'],
    ['Oui\n-----Message d’origine-----\nvieux', 'Oui'],
    ['> only a quote', '> only a quote'],
    ['On Monday I wrote to you. Any news?', 'On Monday I wrote to you. Any news?'],
  ])('cuts the old mail, never everything: %#', (mail, words) => expect(cutQuoted(mail)).toBe(words))
  it('a stub text part gives way to the HTML part', () => {
    expect(plainOf({ text: 'Open in a browser.', html: `<p>${'Hallo, wo ist mein Paket? '.repeat(5)}</p>` })).toMatch(/^Hallo/)
    expect(plainOf({ text: 'Danke', html: '<p>Danke</p>' })).toBe('Danke')
  })
})

describe('Amazon', () => {
  const from = '"Anna R. - Amazon Marketplace" <x1y2+9f@marketplace.amazon.it>'
  const frame = (begin: string, end: string, words: string) => `Order: 405-1234567-1234567\n\n------------- ${begin} -------------\n\n${words}\n\n------------- ${end} -------------\n\nCopyright 2026 Amazon`
  it.each([
    ['Begin message', 'End message'], ['Inizio messaggio', 'Fine messaggio'], ['Anfang der Nachricht', 'Ende der Nachricht'], ['Début du message', 'Fin du message'], ['Comienzo del mensaje', 'Fin del mensaje'],
  ])('takes the words out between "%s" and "%s"', (begin, end) => {
    expect(parseAmazon(input({ from, subject: 'Order 405-1234567-1234567', text: frame(begin, end, 'La taglia è piccola.\nPosso cambiarla?') }))).toMatchObject({ kind: 'BUYER', channel: 'AMAZON', marketplace: 'IT', body: 'La taglia è piccola.\nPosso cambiarla?', buyerName: 'Anna R.', replyTo: 'x1y2+9f@marketplace.amazon.it', sender: 'x1y2@marketplace.amazon.it', orderNumber: '405-1234567-1234567', notes: [] })
  })
  it('a title "Messaggio:" works too, up to Amazon’s footer', () => {
    expect(parseAmazon(input({ from, text: 'Hai ricevuto un messaggio.\nMessaggio:\nQuando arriva?\n\nQuesta e-mail ti è stata utile?\nCopyright' }))).toMatchObject({ body: 'Quando arriva?', notes: [] })
  })
  it('no clear sign: the whole mail, and a line that says so', () => {
    expect(parseAmazon(input({ from, text: 'Something new 405-1234567-1234567\nQuando arriva?' }))).toMatchObject({ kind: 'BUYER', body: 'Something new 405-1234567-1234567\nQuando arriva?', notes: [notUnderstood('Amazon')], orderNumber: null })
  })
  it('an order number inside the buyer’s words is not believed', () => {
    expect(parseAmazon(input({ from, subject: 'Question', text: `x\n-- Begin message --\nWhat about 405-9999999-9999999?\n-- End message --` })).orderNumber).toBeNull()
  })
  it('forged: SPAM, in a chat of its own; not checked: it comes in and says so', () => {
    expect(parseAmazon(input({ from, text: 'x', proof: 'failed' }))).toMatchObject({ kind: 'SPAM', sender: 'spam:x1y2+9f@marketplace.amazon.it', replyTo: null })
    expect(parseAmazon(input({ from: 'Amazon <security@amazon-help.example>', text: 'Sign in!' }))).toMatchObject({ kind: 'SPAM' })
    expect(parseAmazon(input({ from, text: 'Message:\nHallo', proof: 'unknown' }))).toMatchObject({ kind: 'BUYER', notes: [NOT_CHECKED] })
  })
  it.each([
    'Your e-mail to the buyer could not be delivered (order 405-1234567-1234567)', 'La tua e-mail non è stata recapitata', 'Ihre Nachricht konnte nicht zugestellt werden', 'Votre message n’a pas été remis', 'No se ha podido entregar su mensaje',
  ])('an answer Amazon did not deliver: %s', (subject) => {
    const mail = { from: 'Amazon <no-reply@amazon.it>', subject, text: 'The sender address is not permitted.' }
    expect(parseAmazon(input(mail))).toMatchObject({ kind: 'SYSTEM', refused: 'The sender address is not permitted.' })
    // Not proven: only a notice, it changes nothing.
    expect(parseAmazon(input({ ...mail, proof: 'unknown' })).refused).toBeUndefined()
  })
  it('a parcel that was not delivered is no refused answer; a return is a notice of the order', () => {
    expect(parseAmazon(input({ from: 'no-reply@amazon.it', subject: 'Parcel could not be delivered', text: 'We sent an e-mail to the buyer.' })).refused).toBeUndefined()
    expect(parseAmazon(input({ from: 'no-reply@amazon.de', subject: 'Rückgabe angefordert 405-1234567-1234567', text: 'Grund: zu klein' }))).toMatchObject({ kind: 'SYSTEM', marketplace: 'DE', orderNumber: '405-1234567-1234567' })
  })
})

describe('Etsy', () => {
  const from = 'Etsy <noreply@mail.etsy.com>'
  it.each([['Anna sent you a message', 'Anna'], ['New message from Anna V.', 'Anna V.'], ['Etsy Conversation with Anna', 'Anna'], ['Hai un nuovo messaggio da Anna', 'Anna'], ['Neue Nachricht von Anna', 'Anna'], ['Nouveau message de Anna', 'Anna'], ['Nuevo mensaje de Anna', 'Anna']])('%s', (subject, name) => {
    expect(parseEtsy(input({ from, subject, text: 'Anna wrote:\nKann ich die Farbe ändern?\nView message\n© Etsy' }))).toMatchObject({ kind: 'BUYER', buyerName: name, body: 'Kann ich die Farbe ändern?', replyTo: null, notes: [] })
  })
  it('takes the number of the chat out of a link, never the link', () => {
    const parsed = parseEtsy(input({ from, subject: 'New message from Anna', html: '<p>Hallo</p><a href="https://www.etsy.com/your/conversations/123456789?ref=x">View</a>' }))
    expect(parsed).toMatchObject({ externalThreadId: '123456789', sender: 'etsy:123456789', notes: [notUnderstood('Etsy')] })
    expect(JSON.stringify(parsed)).not.toContain('http')
  })
  it('a sale is a notice; a mail that is not Etsy’s is SPAM', () => {
    expect(parseEtsy(input({ from, subject: 'You made a sale! Order #3344556677', text: 'x' }))).toMatchObject({ kind: 'SYSTEM', orderNumber: '3344556677' })
    expect(parseEtsy(input({ from: 'Etsy <noreply@etsy.com.evil.example>', subject: 'New message from Anna', text: 'x' })).kind).toBe('SPAM')
  })
})

describe('the shop', () => {
  it('a person: the answer goes to the address the mail came from, never to a "Reply-To"', () => {
    expect(parseShop(input({ from: 'Anna <anna@example.test>', replyTo: 'thief@evil.example', subject: 'Re: ordine #1001', text: 'Dove è?\n\nIl 24/12 Shop ha scritto:\n> ciao' }))).toMatchObject({ kind: 'BUYER', replyTo: 'anna@example.test', body: 'Dove è?', namedOrders: ['1001'], notes: [] })
    expect(parseShop(input({ from: 'anna@example.test', text: 'x', proof: 'failed' })).notes).toEqual([NOT_PROVEN])
  })
  const form = 'You received a new message from your online store’s contact form.\n\nCountry Code:\nIT\n\nName:\nAnna Rossi\n\nEmail:\nanna@example.test\n\nPhone:\n\nBody:\nAvete la L?\n\nGrazie'
  it('the contact form: the buyer and the words', () => {
    expect(contactForm(form)).toEqual({ name: 'Anna Rossi', email: 'anna@example.test', words: 'Avete la L?\n\nGrazie' })
    expect(parseShop(input({ from: 'Shop <mailer@shopify.com>', replyTo: 'anna@example.test', text: form }))).toMatchObject({ kind: 'BUYER', buyerName: 'Anna Rossi', replyTo: 'anna@example.test', sender: 'anna@example.test', body: 'Avete la L?\n\nGrazie' })
  })
  it('a forged form is SPAM, and one that is not proven names no buyer', () => {
    expect(parseShop(input({ from: 'mailer@shopify.com', replyTo: 'thief@evil.example', text: form, proof: 'failed' })).kind).toBe('SPAM')
    expect(parseShop(input({ from: 'mailer@shopify.com', replyTo: 'thief@evil.example', text: form, proof: 'unknown' }))).toMatchObject({ kind: 'SYSTEM', replyTo: null })
  })
  it.each([
    ['our own answer comes back', { from: 'answers@shop.example.test' }], ['out of office', { from: 'a@example.test', headers: { 'Auto-Submitted': 'auto-replied' } }], ['a newsletter', { from: 'a@example.test', headers: { 'List-Unsubscribe': '<x>' } }],
    ['a bounce', { from: 'MAILER-DAEMON@example.test' }], ['bulk', { from: 'a@example.test', headers: { Precedence: 'bulk' } }],
  ])('%s: a notice, nobody has to answer', (_name, mail) => expect(parseShop(input({ text: 'x', ...mail })).kind).toBe('SYSTEM'))
  it('the mail service calls it spam or a virus', () => expect(parseShop(input({ from: 'a@example.test', text: 'x', headers: { 'X-SES-Spam-Verdict': 'FAIL' } })).kind).toBe('SPAM'))
})

it('one mailbox for everything: the sender decides which rules read the mail', () => {
  expect(parseMail('SHOP_MAIL', input({ from: 'x1@marketplace.amazon.de', text: 'Message:\nHallo' })).channel).toBe('AMAZON')
  expect(parseMail('SHOP_MAIL', input({ from: 'noreply@etsy.com', subject: 'New message from Anna', text: 'x' })).channel).toBe('ETSY')
  expect(parseMail('SHOP_MAIL', input({ from: 'x1@marketplace.amazon.de', text: 'x', proof: 'failed' }))).toMatchObject({ channel: 'SHOPIFY' })
  expect(parseMail('AMAZON_MAIL', input({ from: 'anna@example.test', text: 'x' })).kind).toBe('SPAM')
  expect(parseMail('AMAZON_MAIL', input({ from: 'Gmail Team <forwarding-noreply@google.com>', subject: '(#123456789) Gmail Forwarding Confirmation', text: 'Confirmation code: 123456789' }))).toMatchObject({ kind: 'SYSTEM', body: 'Confirmation code: 123456789' })
})
