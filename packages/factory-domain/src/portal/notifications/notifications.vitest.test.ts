import { describe, expect, it } from 'vitest'
import type { Actor, /* B-PR-16 */ Permission } from '../../core/permissions'
import { EVENT_CATALOGUE } from '../../events/catalogue'
// B-PR-16: the production events on the partner live channel.
import { isMoneyField } from '../../events/define'
import type { EventEnvelope } from '../../events/envelope'
import { liveMessageFor } from '../../events/live'
import { homeCountProblems } from '../home/counts'
import { portalEmailSettingsUrl, portalRecordUrl } from '../home/links'
import { KIND_RULES } from '../tasks/kinds'
import { digestFrequenciesAt, inSummary } from './digest'
import { partnerLiveViewFor, /* B-PR-16 */ PARTNER_LIVE_EVENTS } from './live'
import { composeDigestMail, composeNotificationMail, readUnsubscribeToken, unsubscribeToken, unsubscribeUrl } from './mail'
import { PARTNER_MESSAGE_KEYS, PARTNER_MESSAGE_TEMPLATES, partnerSentence, topicOfNotice } from './messages'
import { allNonEssentialOff, alwaysMailed, changeProblems, frequencyOf, lockedReason, NON_ESSENTIAL_TOPICS, rowsOfChange, settingsOf, topicsFor, topicWords, TRANSACTIONAL_TOPICS, type PartnerEmailFrequency, type PartnerEmailTopic } from './topics'

const T = '00000000-0000-7000-8000-0000000000aa'
const U = '00000000-0000-7000-8000-0000000000bb'
const C1 = '00000000-0000-7000-8000-0000000000c1'
const P1 = '00000000-0000-7000-8000-0000000000d1'
const P2 = '00000000-0000-7000-8000-0000000000d2'
const KEY = Buffer.alloc(32, 7)

describe('partner e-mail settings (B-W2b-167, COL-063)', () => {
  it('locks order, delivery and invoice mail on as it happens; messages as it happens and everything else a daily summary until changed', () => {
    const stored = new Map<PartnerEmailTopic, PartnerEmailFrequency>([['ORDERS', 'OFF'], ['DATES', 'WEEKLY']])
    expect(TRANSACTIONAL_TOPICS).toEqual(['ORDERS', 'SHIPPED', 'INVOICES'])
    expect(frequencyOf('ORDERS', stored)).toBe('INSTANT')
    expect(frequencyOf('DATES', stored)).toBe('WEEKLY')
    // B-TH-045 (Owner decision 5): messages as it happens until the person changes it; the other non-essential topics daily.
    expect(frequencyOf('MESSAGES', stored)).toBe('INSTANT')
    expect(frequencyOf('DOCUMENTS', stored)).toBe('DAILY')
    expect(frequencyOf('MESSAGES', new Map([['MESSAGES', 'DAILY']]))).toBe('DAILY')
    // The accountant hears of a month that was handed over at once; what they choose themselves wins.
    expect(frequencyOf('DOCUMENTS', stored, true)).toBe('INSTANT')
    expect(frequencyOf('DATES', stored, true)).toBe('WEEKLY')
    expect(frequencyOf('REMINDERS', stored, true)).toBe('DAILY')
    expect(frequencyOf('DOCUMENTS', rowsOfChange({ nonEssential: 'OFF' }), true)).toBe('OFF')
    expect(settingsOf(stored, 'GUEST').find((entry) => entry.topic === 'DOCUMENTS')).toEqual({ topic: 'DOCUMENTS', frequency: 'INSTANT', locked: false, stored: false })
    // They have no orders, goods or claims: their list holds only what can reach them, in their words, and "all off" asks only for those.
    expect(settingsOf(stored, 'GUEST').map((entry) => entry.topic)).toEqual(['DOCUMENTS', 'MESSAGES', 'REMINDERS'])
    expect([topicWords('DOCUMENTS', 'GUEST').en, topicWords('DOCUMENTS').en, topicWords('MESSAGES', 'GUEST').en]).toEqual(['Accounting files ready', 'Documents ready', 'Messages'])
    const quiet = new Map([['DOCUMENTS', 'OFF'], ['MESSAGES', 'OFF'], ['REMINDERS', 'OFF']] as const)
    expect([allNonEssentialOff(quiet, 'GUEST'), allNonEssentialOff(quiet)]).toEqual([true, false])
    expect(frequencyOf('MESSAGES', rowsOfChange({ nonEssential: 'OFF' }))).toBe('OFF')
    expect(settingsOf(stored).find((entry) => entry.topic === 'MESSAGES')).toEqual({ topic: 'MESSAGES', frequency: 'INSTANT', locked: false, stored: false })
    expect(settingsOf(stored).find((entry) => entry.topic === 'SHIPPED')).toEqual({ topic: 'SHIPPED', frequency: 'INSTANT', locked: true, stored: false })
  })

  it('shows a supplier and a workshop only what can reach them, by their own names; their orders are ours, and no invoice or delivery mail stays', () => {
    const none = new Map<PartnerEmailTopic, PartnerEmailFrequency>()
    for (const kind of ['SUPPLIER', 'SUBCONTRACTOR']) expect(settingsOf(none, kind).map((entry) => entry.topic)).toEqual(['ORDERS', 'CLAIMS', 'DOCUMENTS', 'MESSAGES', 'REMINDERS'])
    expect([topicWords('ORDERS', 'SUPPLIER').en, topicWords('ORDERS', 'SUBCONTRACTOR').en, topicWords('DOCUMENTS', 'SUPPLIER').en, topicWords('CLAIMS', 'SUPPLIER').en, topicWords('MESSAGES', 'SUPPLIER').en]).toEqual(['Purchase orders', 'Jobs', 'Documents we ask for', 'Claims', 'Messages'])
    expect([alwaysMailed('SUPPLIER'), alwaysMailed('GUEST'), alwaysMailed('CUSTOMER'), alwaysMailed(null)]).toEqual([['ORDERS'], [], ['ORDERS', 'SHIPPED', 'INVOICES'], ['ORDERS', 'SHIPPED', 'INVOICES']])
    expect([lockedReason('SUPPLIER').en, lockedReason('CUSTOMER').en, lockedReason().it]).toEqual(['Needed to run our orders.', 'Needed to run your orders.', 'Servono per gestire i vostri ordini.'])
    // "All off" asks a supplier only for the four they may turn off; every request we can make of them has its topic in their list.
    expect(allNonEssentialOff(new Map([['CLAIMS', 'OFF'], ['DOCUMENTS', 'OFF'], ['MESSAGES', 'OFF'], ['REMINDERS', 'OFF']] as const), 'SUPPLIER')).toBe(true)
    for (const kind of ['CONFIRM_PO', 'UPLOAD_DOCUMENT', 'ANSWER_QUESTIONNAIRE', 'APPROVE', 'ANSWER_MESSAGE', 'CONFIRM_KIT', 'REPORT_PROGRESS'] as const) expect(topicsFor('SUPPLIER')).toContain(KIND_RULES[kind].topic)
    for (const key of ['portal.order.sent', 'portal.claim.sent', 'portal.job.order_changed', 'portal.message.posted', 'portal.task.reminded'] as const) expect(topicsFor('SUBCONTRACTOR')).toContain(PARTNER_MESSAGE_TEMPLATES[key].topic)
  })

  it('refuses a transactional topic set to anything but as it happens; one switch turns all non-essential mail off', () => {
    expect(changeProblems({ topics: [{ topic: 'INVOICES', frequency: 'OFF' }] })[0]?.path).toBe('body/topics/0/frequency')
    expect(changeProblems({ topics: [{ topic: 'INVOICES', frequency: 'INSTANT' }] })).toEqual([])
    expect(changeProblems({ topics: [{ topic: 'DATES', frequency: 'OFF' }, { topic: 'DATES', frequency: 'DAILY' }] })[0]?.path).toBe('body/topics/1/topic')
    expect(changeProblems({})[0]?.path).toBe('body')
    const rows = rowsOfChange({ nonEssential: 'OFF', topics: [{ topic: 'MESSAGES', frequency: 'INSTANT' }, { topic: 'ORDERS', frequency: 'INSTANT' }] })
    expect([...rows.keys()].sort()).toEqual([...NON_ESSENTIAL_TOPICS].sort())
    expect(rows.get('MESSAGES')).toBe('INSTANT')
    expect(rows.get('DATES')).toBe('OFF')
    expect(allNonEssentialOff(rowsOfChange({ nonEssential: 'OFF' }))).toBe(true)
  })
})

describe('partner notifications (B-W2b-167, PLT-148)', () => {
  it('says each key in Italian and English, with the request of a task kind and its due date; never a key left in the words', () => {
    for (const messageKey of PARTNER_MESSAGE_KEYS) {
      for (const locale of ['it', 'en'] as const) {
        const words = partnerSentence({ messageKey, recordLabel: 'SO-2026-0042', params: { kind: 'CONFIRM_PO', dueAt: '2026-11-05T11:00:00.000Z' } }, locale, 'Factory Spa', 'Europe/Rome')
        expect(words).not.toMatch(/[{}]/)
        expect(words.length).toBeGreaterThan(5)
      }
    }
    expect(partnerSentence({ messageKey: 'portal.task.opened', recordLabel: 'PO-1', params: { kind: 'CONFIRM_PO' } }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('Factory Spa asks you: Confirm order PO-1')
    expect(partnerSentence({ messageKey: 'portal.task.reminded', recordLabel: 'PO-1', params: { kind: 'CONFIRM_PO', dueAt: '2026-11-05T11:00:00.000Z' } }, 'it', 'Factory Spa', 'Europe/Rome')).toBe("Promemoria: Confermate l'ordine PO-1 (entro il 5 nov)")
  })

  it('tells the accountant which month was handed over, and in which export it changed', () => {
    const said = (messageKey: string, recordLabel: string, params: Record<string, unknown>, locale: 'it' | 'en') => partnerSentence({ messageKey, recordLabel, params }, locale, 'Factory Spa', 'Europe/Rome')
    expect(said('portal.accounting.ready', 'October 2026', {}, 'en')).toBe('October 2026 is ready: the accounting files of Factory Spa')
    expect(said('portal.accounting.ready', 'ottobre 2026', {}, 'it')).toBe('È pronto ottobre 2026: i file contabili di Factory Spa')
    expect(said('portal.accounting.changed', 'October 2026', { number: 'EXP-2026-0014' }, 'en')).toBe('Something changed in October 2026: the new files of Factory Spa are in EXP-2026-0014')
    expect(said('portal.accounting.changed', 'ottobre 2026', { number: 'EXP-2026-0014' }, 'it')).toBe('Qualcosa è cambiato in ottobre 2026: i nuovi file di Factory Spa sono in EXP-2026-0014')
    expect(said('portal.accounting.more', 'October 2026', { number: 'EXP-2026-0014' }, 'en')).toBe('There are more files for October 2026: Factory Spa added them in EXP-2026-0014')
  })

  // Next round PR-6 (D5): "Reminder: Accept quote — (by 13 Nov)" — the API labels a record with no number of its own "—"; the bell
  // leaves it out as the portal Home does, in both languages, for every kind; a real label is still named.
  it('a reminder of a record with no number of its own ("—" or no label) names no dash', () => {
    const reminder = (recordLabel: string, kind = 'ACCEPT_QUOTE') => ({ messageKey: 'portal.task.reminded', recordLabel, params: { kind, dueAt: '2026-11-13T17:00:00.000Z' } })
    expect(partnerSentence(reminder('—'), 'en', 'Factory Spa', 'Europe/Rome')).toBe('Reminder: Say yes or no to quote (by 13 Nov)')
    expect(partnerSentence(reminder('—'), 'it', 'Factory Spa', 'Europe/Rome')).toBe("Promemoria: Rispondete all'offerta (entro il 13 nov)")
    expect(partnerSentence(reminder(''), 'en', 'Factory Spa', 'Europe/Rome')).toBe('Reminder: Say yes or no to quote (by 13 Nov)')
    expect(partnerSentence(reminder(' — '), 'en', 'Factory Spa', 'Europe/Rome')).toBe('Reminder: Say yes or no to quote (by 13 Nov)')
    expect(partnerSentence({ messageKey: 'portal.task.opened', recordLabel: '—', params: { kind: 'ACCEPT_QUOTE' } }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('Factory Spa asks you: Say yes or no to quote')
    for (const kind of Object.keys(KIND_RULES)) {
      for (const locale of ['it', 'en'] as const) {
        const words = partnerSentence(reminder('—', kind), locale, 'Factory Spa', 'Europe/Rome')
        expect(words, `${kind} ${locale}`).not.toContain('—')
        expect(words, `${kind} ${locale}`).not.toMatch(/\s{2}|[{}]/)
      }
    }
    // A real label is named as before.
    expect(partnerSentence(reminder('#4'), 'en', 'Factory Spa', 'Europe/Rome')).toBe('Reminder: Say yes or no to quote #4 (by 13 Nov)')
  })

  // th2-backend step 7 (threads plan §0.5, counts do not leak): a customer's request, quote or order by its OWN number.
  it("names a customer's request, quote or order by its own number in the reader's language, never the office's series", () => {
    const order = { recordLabel: '#12', params: { yourKind: 'ORDER', yourSeq: 12 } }
    expect(partnerSentence({ messageKey: 'portal.order.confirmed', ...order }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('Your order 12 is confirmed')
    expect(partnerSentence({ messageKey: 'portal.order.confirmed', ...order }, 'it', 'Factory Spa', 'Europe/Rome')).toBe('Il vostro ordine 12 è confermato')
    // A price the customer had not read when it sent the order: it hears that it is there, never how much.
    const told = (prices: string) => partnerSentence({ messageKey: 'portal.order.confirmed', ...order, params: { ...order.params, prices } }, 'en', 'Factory Spa', 'Europe/Rome')
    expect([told('NOW'), told('LATER'), told('other')]).toEqual(['Your order 12 is confirmed. Its price is on the order now', 'Your order 12 is confirmed. Its price follows', 'Your order 12 is confirmed'])
    expect(partnerSentence({ messageKey: 'portal.order.received', ...order }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('We received your order 12: it is waiting for our approval')
    expect(partnerSentence({ messageKey: 'portal.order.dates_changed', recordLabel: '#12', params: { ...order.params, dueAt: '2026-12-12T11:00:00.000Z' } }, 'it', 'Factory Spa', 'Europe/Rome')).toBe('Nuova data di consegna per il vostro ordine 12 (entro il 12 dic)')
    const request = { recordLabel: '#7', params: { yourKind: 'REQUEST', yourSeq: 7 } }
    expect(partnerSentence({ messageKey: 'portal.request.received', ...request }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('We received your request 7')
    expect(partnerSentence({ messageKey: 'portal.request.need_info', ...request }, 'it', 'Factory Spa', 'Europe/Rome')).toBe('Ci serve qualcosa da voi per la vostra richiesta 7')
    expect(partnerSentence({ messageKey: 'portal.request.declined', ...request }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('Your request 7 was declined')
    // A request notice made before (yourSeq only) still reads as a request; a supplier's record keeps its label.
    expect(partnerSentence({ messageKey: 'portal.request.received', recordLabel: '#7', params: { yourSeq: 7 } }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('We received your request 7')
    expect(partnerSentence({ messageKey: 'portal.message.posted', recordLabel: '#3', params: { yourKind: 'QUOTE', yourSeq: 3 } }, 'it', 'Factory Spa', 'Europe/Rome')).toBe('Nuovo messaggio da Factory Spa per la vostra offerta 3')
    expect(partnerSentence({ messageKey: 'portal.message.posted', recordLabel: 'PO-2026-0007', params: {} }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('New message from Factory Spa on PO-2026-0007')
    for (const messageKey of ['portal.order.confirmed', 'portal.request.received', 'portal.order.change_accepted'] as const) {
      for (const locale of ['it', 'en'] as const) expect(partnerSentence({ messageKey, ...order }, locale, 'Factory Spa', 'Europe/Rome')).not.toMatch(/SO-|INQ-|QT-/)
    }
  })

  it("takes a new request's e-mail topic from its kind, every other from its key", () => {
    const kindTopic = (kind: string) => KIND_RULES[kind as keyof typeof KIND_RULES]?.topic ?? null
    expect(topicOfNotice({ messageKey: 'portal.task.opened', recordLabel: 'x', params: { kind: 'PAY_INVOICE' } }, kindTopic)).toBe('INVOICES')
    expect(topicOfNotice({ messageKey: 'portal.task.reminded', recordLabel: 'x', params: { kind: 'PAY_INVOICE' } }, kindTopic)).toBe('REMINDERS')
    expect(topicOfNotice({ messageKey: 'portal.shipment.shipped', recordLabel: 'x', params: {} }, kindTopic)).toBe('SHIPPED')
    expect(topicOfNotice({ messageKey: 'notifications.mention', recordLabel: 'x', params: {} }, kindTopic)).toBeNull()
  })

  it('every mail carries Manage e-mails and the unsubscribe link, says what keeps coming, and escapes the words', () => {
    const footer = { text: '-- Factory Spa', html: '<div>Factory Spa</div>' }
    const links = { manage: portalEmailSettingsUrl('https://web.example', 'P0001'), unsubscribe: unsubscribeUrl('https://web.example', unsubscribeToken(KEY, T, U)) }
    const item = { sentence: 'New message from <Factory> on PO-1', link: portalRecordUrl('https://web.example', 'P0001', 'PurchaseOrder', U, `message:${U}`) }
    const one = composeNotificationMail({ recipientName: 'Anna', item, links, footer, locale: 'en' })
    expect(one.subject).toBe(item.sentence)
    expect(one.text).toContain('Manage e-mails: https://web.example/p/P0001?dialog=email-settings')
    expect(one.text).toContain('https://web.example/p/unsubscribe#token=pu1.')
    expect(one.text).toContain('Order, delivery and invoice mail keeps coming')
    // The accountant has no orders: their mail says nothing of them, and the two links stay.
    const theirs = composeNotificationMail({ recipientName: 'Anna', item, links, footer, locale: 'en', guest: true })
    expect(`${theirs.text}${theirs.html}`).not.toContain('needed to run your orders')
    expect(theirs.text).toContain('Unsubscribe from non-essential mail: https://web.example/p/unsubscribe#token=pu1.')
    expect(one.html).toContain('&lt;Factory&gt;')
    expect(one.html).not.toContain('<Factory>')
    const digest = composeDigestMail({ recipientName: 'Anna', company: 'Factory Spa', weekly: false, items: [item, item], more: 3, links, footer, locale: 'it' })
    expect(digest.subject).toBe('Il riepilogo di oggi: 5 novità')
    expect(digest.text).toContain('e altre 3 nel portale.')
    expect(digest.text).toContain('Disiscriviti dalle e-mail non essenziali')
    expect(() => composeNotificationMail({ recipientName: 'Anna', item: { ...item, link: 'javascript:alert(1)' }, links, footer, locale: 'en' })).toThrow()
  })

  // B-TH-080 (threads plan TH-6, thread-G11): the shared message the notice is about, quoted and escaped; none, nothing extra.
  it('quotes the shared message under its sentence (one mail and the summary), escaped; without one, the mail is as before', () => {
    const footer = { text: '-- Factory Spa', html: '<div>Factory Spa</div>' }
    const links = { manage: portalEmailSettingsUrl('https://web.example', 'P0001'), unsubscribe: unsubscribeUrl('https://web.example', unsubscribeToken(KEY, T, U)) }
    const plain = { sentence: 'New message from Factory Spa on Q-1', link: portalRecordUrl('https://web.example', 'P0001', 'Quote', U, `message:${U}`) }
    const quoted = { ...plain, quote: 'Your jackets <AX-100> ship on Monday.' }
    const one = composeNotificationMail({ recipientName: 'Anna', item: quoted, links, footer, locale: 'en' })
    expect(one.text).toContain('“Your jackets <AX-100> ship on Monday.”')
    expect(one.html).toContain('“Your jackets &lt;AX-100&gt; ship on Monday.”')
    expect(one.subject).toBe(plain.sentence)
    const digest = composeDigestMail({ recipientName: 'Anna', company: 'Factory Spa', weekly: false, items: [quoted, plain], more: 0, links, footer, locale: 'en' })
    expect(digest.text).toContain('• New message from Factory Spa on Q-1\n  “Your jackets <AX-100> ship on Monday.”\n  https://web.example/')
    expect(digest.html).toContain('<em>“Your jackets &lt;AX-100&gt; ship on Monday.”</em>')
    expect(composeNotificationMail({ recipientName: 'Anna', item: plain, links, footer, locale: 'en' })).toEqual(composeNotificationMail({ recipientName: 'Anna', item: { ...plain, quote: null }, links, footer, locale: 'en' }))
    expect(composeNotificationMail({ recipientName: 'Anna', item: plain, links, footer, locale: 'en' }).html).not.toContain('blockquote')
  })

  it('reads back only an unsubscribe token it made, for that tenant and person', () => {
    const token = unsubscribeToken(KEY, T, U)
    expect(readUnsubscribeToken(KEY, token)).toEqual({ tenantId: T, userId: U })
    expect(readUnsubscribeToken(Buffer.alloc(32, 8), token)).toBeNull()
    expect(readUnsubscribeToken(KEY, token.replace(U, P1))).toBeNull()
    expect(readUnsubscribeToken(KEY, `${token}x`)).toBeNull()
    expect(readUnsubscribeToken(KEY, 42)).toBeNull()
  })

  it('sends the summary from 08:00 on working days, the weekly topics on Monday, once a day', () => {
    expect(digestFrequenciesAt({ weekday: 2, clock: '07:59' }, false)).toEqual([])
    expect(digestFrequenciesAt({ weekday: 2, clock: '08:00' }, false)).toEqual(['DAILY'])
    expect(digestFrequenciesAt({ weekday: 1, clock: '09:15' }, false)).toEqual(['DAILY', 'WEEKLY'])
    expect(digestFrequenciesAt({ weekday: 6, clock: '09:15' }, false)).toEqual([])
    expect(digestFrequenciesAt({ weekday: 3, clock: '09:15' }, true)).toEqual([])
  })

  it('carries what was left behind when a person changed from a summary to "as it happens"; never what is off, or what is mailed right now', () => {
    const now = new Date('2026-11-03T07:00:00Z')
    const carries = (frequency: PartnerEmailFrequency, hours: number, frequencies: PartnerEmailFrequency[] = ['DAILY'], failed = false) => inSummary({ frequency, failed, createdAt: new Date(now.getTime() - hours * 3_600_000) }, frequencies, now)
    expect([carries('DAILY', 0), carries('WEEKLY', 20), carries('WEEKLY', 20, ['DAILY', 'WEEKLY'])]).toEqual([true, false, true])
    expect([carries('INSTANT', 0.9), carries('INSTANT', 1), carries('INSTANT', 20, [])]).toEqual([false, true, false])
    expect(carries('OFF', 20, ['DAILY', 'WEEKLY'])).toBe(false)
    // A mail with it failed: the next summary carries it, also the weekly one's; never what is off since.
    expect([carries('WEEKLY', 20, ['DAILY'], true), carries('INSTANT', 0.1, ['DAILY'], true), carries('OFF', 20, ['DAILY', 'WEEKLY'], true), carries('WEEKLY', 20, [], true)]).toEqual([true, true, false, false])
  })

  it("a partner session's live channel carries only its own party's portal events, to a viewer who holds Home", () => {
    const viewer: Actor = { audience: 'partner', tenantId: T, partyId: P1, grants: [{ permissions: ['portal.home.view'], companies: [C1], sites: [], parties: [P1] }] }
    const message = { tenantId: T, eventId: U, type: 'partner_task.opened', version: 1, subject: U, companyId: C1, siteId: null, occurredAt: '2026-11-04T10:00:00.000Z', fields: { taskId: U, partyId: P1, kind: 'CONFIRM_PO', recordType: 'PurchaseOrder', recordId: U } }
    expect(partnerLiveViewFor(message, viewer, EVENT_CATALOGUE)?.fields).toEqual({ taskId: U, partyId: P1, kind: 'CONFIRM_PO', recordType: 'PurchaseOrder', recordId: U })
    expect(partnerLiveViewFor({ ...message, fields: { ...message.fields, partyId: P2 } }, viewer, EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor({ ...message, tenantId: P2 }, viewer, EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor({ ...message, type: 'thread.message_posted' }, viewer, EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message, { ...viewer, grants: [] }, EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message, { ...viewer, audience: 'office' }, EVENT_CATALOGUE)).toBeNull()
  })

  it('N16: a step by hand wakes the customer only when it was shown, or took the place of a shown one; the order id only, its own party only', () => {
    const viewer = (partyId: string): Actor => ({ audience: 'partner', tenantId: T, partyId, grants: [{ permissions: ['portal.salesOrders.view'], companies: [C1], sites: [], parties: [partyId] }] })
    const message = (type: string, fields: Record<string, unknown>) => ({ tenantId: T, eventId: U, type, version: 1, subject: U, companyId: C1, siteId: null, occurredAt: '2026-12-17T10:00:00.000Z', partyIds: [P1], fields: { orderId: U, number: 'SO-1', ...fields } }) as never
    const set = (shown: boolean, customerReads: boolean) => message('sales_order.step_set', { step: 'SHIPPED', shown, customerReads })
    expect(partnerLiveViewFor(set(true, true), viewer(P1), EVENT_CATALOGUE)?.fields).toEqual({ orderId: U })
    expect(partnerLiveViewFor(set(false, true), viewer(P1), EVENT_CATALOGUE)?.fields).toEqual({ orderId: U })
    expect(partnerLiveViewFor(set(false, false), viewer(P1), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(set(true, true), viewer(P2), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message('sales_order.step_undone', { shown: false }), viewer(P1), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message('sales_order.step_undone', { shown: true }), viewer(P1), EVENT_CATALOGUE)?.fields).toEqual({ orderId: U })
  })

  it('refuses home counts without a good key, kinds or words', () => {
    expect(homeCountProblems([{ key: 'tasks.open', area: 'home', kinds: ['CUSTOMER'], words: { it: 'a', en: 'b' } }])).toEqual([])
    expect(homeCountProblems([{ key: 'Tasks', area: 'home', kinds: [], words: { it: '', en: 'b' } }])).toHaveLength(3)
  })
})

describe('our check of a delivery address the person added (B-W2b-F15)', () => {
  const label = 'Seed warehouse two, Via Esempio 12, 40100 Bologna'

  it('says the decision in Italian and English with the address in short, a refusal with the reason; orders mail it at once', () => {
    expect(partnerSentence({ messageKey: 'portal.address.approved', recordLabel: label, params: {} }, 'en', 'Factory Spa', 'Europe/Rome')).toBe(`Your delivery address ${label} was checked: your orders can use it`)
    expect(partnerSentence({ messageKey: 'portal.address.approved', recordLabel: label, params: {} }, 'it', 'Factory Spa', 'Europe/Rome')).toBe(`Il vostro indirizzo di consegna ${label} è stato verificato: i vostri ordini possono usarlo`)
    const refused = { messageKey: 'portal.address.refused', recordLabel: label, params: { reason: ' We do not deliver to private garages. ' } }
    expect(partnerSentence(refused, 'en', 'Factory Spa', 'Europe/Rome')).toBe(`Your delivery address ${label} was not accepted: “We do not deliver to private garages.”`)
    expect(partnerSentence(refused, 'it', 'Factory Spa', 'Europe/Rome')).toBe(`Il vostro indirizzo di consegna ${label} non è stato accettato: «We do not deliver to private garages.»`)
    expect(partnerSentence({ ...refused, params: {} }, 'en', 'Factory Spa', 'Europe/Rome')).toBe(`Your delivery address ${label} was not accepted`)
    const kindTopic = () => null
    expect(topicOfNotice({ messageKey: 'portal.address.approved', recordLabel: label, params: {} }, kindTopic)).toBe('ORDERS')
    expect(topicOfNotice(refused, kindTopic)).toBe('ORDERS')
  })

  it('puts free text in as written: a "$&" in the address or the reason is never a replacement pattern', () => {
    expect(partnerSentence({ messageKey: 'portal.address.refused', recordLabel: 'Via $& 1', params: { reason: "Not $' here" } }, 'en', 'Factory Spa', 'Europe/Rome')).toBe("Your delivery address Via $& 1 was not accepted: “Not $' here”")
  })
})

// ── B-TH-006 (L2-G06) ─────────────────────────────────────────────────────────────────────────────────────────────────
describe('an order that waits for our yes (B-TH-006)', () => {
  it('is received, waiting for our approval, never confirmed; it is mailed at once as order news', () => {
    // th2-backend step 7 (§0.5): the order by the customer's own number.
    const order = { recordLabel: '#42', params: { yourKind: 'ORDER', yourSeq: 42 } }
    expect(partnerSentence({ messageKey: 'portal.order.received', ...order }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('We received your order 42: it is waiting for our approval')
    expect(partnerSentence({ messageKey: 'portal.order.received', ...order }, 'it', 'Factory Spa', 'Europe/Rome')).toBe('Abbiamo ricevuto il vostro ordine 42: è in attesa della nostra approvazione')
    for (const locale of ['it', 'en'] as const) expect(partnerSentence({ messageKey: 'portal.order.received', recordLabel: 'SO-1', params: {} }, locale, 'Factory Spa', 'Europe/Rome')).not.toMatch(/confirm|conferm/i)
    expect(topicOfNotice({ messageKey: 'portal.order.received', recordLabel: 'SO-1', params: {} }, () => null)).toBe('ORDERS')
  })
})
// ── end B-TH-006 ──────────────────────────────────────────────────────────────────────────────────────────────────────

// ── th3b follow-up 5 (threads plan §0.5, counts do not leak) ───────────────────────────────────────────────────────────────
describe('a delivery that shipped (th3b follow-up 5)', () => {
  it("names the customer's own order, never the office's shipment or order series", () => {
    const shipped = { messageKey: 'portal.shipment.shipped' as const, recordLabel: '#12', params: { yourKind: 'ORDER', yourSeq: 12 } }
    expect(partnerSentence(shipped, 'en', 'Factory Spa', 'Europe/Rome')).toBe('A delivery of your order 12 has shipped')
    expect(partnerSentence(shipped, 'it', 'Factory Spa', 'Europe/Rome')).toBe('È stata spedita una consegna per il vostro ordine 12')
    for (const locale of ['it', 'en'] as const) expect(partnerSentence(shipped, locale, 'Factory Spa', 'Europe/Rome')).not.toMatch(/SH-|SO-/)
    expect(topicOfNotice(shipped, () => null)).toBe('SHIPPED')
  })
})
// ── end th3b follow-up 5 ────────────────────────────────────────────────────────────────────────────────────────────────────

// ── B-PR-16 (production plan §6; PW-P07, PW-15 events part; R-41, R-48) ───────────────────────────────────────────────────
describe("a customer's production on its live channel (B-PR-16, PW-P07)", () => {
  const O1 = '00000000-0000-7000-8000-0000000000e1'
  const O2 = '00000000-0000-7000-8000-0000000000e2'
  const BATCH = '00000000-0000-7000-8000-0000000000f1'
  const OFFICE_PERSON = '00000000-0000-7000-8000-0000000000f2'
  const OTHER_PERSON = '00000000-0000-7000-8000-0000000000f3'
  const WO = '00000000-0000-7000-8000-0000000000f4'
  const SITE = '00000000-0000-7000-8000-0000000000f5'
  /** One payload of brand P1 per production event (each parses in the catalogue: the first test). */
  const OF_P1: Readonly<Record<string, Record<string, unknown>>> = {
    'brand_production.stage_reached': { orderId: O1, partyId: P1, stage: 'CUTTING', previous: 'PREPARING' },
    'brand_production.health_changed': { orderId: O1, partyId: P1, health: 'AT_RISK', previous: 'ON_TRACK', byNote: true },
    'brand_production.urgency_changed': { partyId: P1, orderIds: [O1, O2], urgency: 'URGENT', by: 'FACTORY', change: 'MARK', locked: false, undo: false, asked: true, batchId: BATCH },
    'brand_production.hold_changed': { orderId: O1, partyId: P1, held: true, kind: 'QUALITY' },
    'brand_production.supervisor_changed': { partyId: P1, orderIds: [O1, O2], supervisorId: OFFICE_PERSON, previousIds: [OTHER_PERSON], backupId: null, scope: 'ORDER', batchId: BATCH },
    'production_issue.raised': { issueId: U, partyId: P1, recordType: 'SalesOrder', recordId: O1, source: 'BRAND', batchId: BATCH },
    'production_issue.answered': { issueId: U, partyId: P1, source: 'BRAND', salesOrderId: O1, batchId: BATCH, answeredInOrderId: O2 },
    'production_issue.escalated': { issueId: U, partyId: P1, batchId: BATCH, step: 1 },
    'work_order_hold.placed': { holdId: U, workOrderId: WO, number: 'WO-2026-0001', siteId: SITE, partyId: P1, kind: 'BRAND', requestId: O2 },
    'work_order_hold.lifted': { holdId: U, workOrderId: WO, number: 'WO-2026-0001', siteId: SITE, partyId: P1, kind: 'PRODUCTION', requestId: null },
  }
  /** What brand P1's sessions receive of each: its own stage, health, urgency and hold, ids and states only. */
  const PARTNER_SEES: Readonly<Record<string, Record<string, unknown>>> = {
    'brand_production.stage_reached': { orderId: O1, partyId: P1, stage: 'CUTTING' },
    'brand_production.health_changed': { orderId: O1, partyId: P1, health: 'AT_RISK' },
    'brand_production.urgency_changed': { partyId: P1, orderIds: [O1, O2], urgency: 'URGENT', by: 'FACTORY', change: 'MARK', locked: false, batchId: BATCH },
    'brand_production.hold_changed': { orderId: O1, partyId: P1, held: true },
  }
  const NEVER_TO_A_PARTNER = Object.keys(OF_P1).filter((type) => !(type in PARTNER_SEES))

  const envelopeOf = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
    eventId: U,
    type,
    version: 1,
    context: EVENT_CATALOGUE.get(type, 1).context,
    tenantId: T,
    companyId: C1,
    siteId: null,
    subject: O1,
    correlationId: 'req-1',
    causationId: null,
    source: 'test',
    occurredAt: '2026-11-17T10:00:00.000Z',
    payload,
  })
  const messageOf = (type: string, payload: Record<string, unknown> = OF_P1[type]!) => liveMessageFor(envelopeOf(type, payload), EVENT_CATALOGUE.get(type, 1))!
  const sessionOf = (partyId: string, permissions: Permission[] = ['portal.production.view']): Actor => ({ audience: 'partner', tenantId: T, partyId, grants: [{ permissions, companies: [C1], sites: [], parties: [partyId] }] })
  /** Every portal permission there is: a partner holding them all still never receives an office-only event. */
  const everything = (partyId: string) => sessionOf(partyId, ['portal.production.view', 'portal.production.urgency', 'portal.home.view', 'portal.salesOrders.view', 'portal.comment'])

  it('every sample is a valid payload of its declared event (the strict schema), and each one has a live rule', () => {
    for (const [type, payload] of Object.entries(OF_P1)) {
      expect(() => EVENT_CATALOGUE.parse(type, 1, payload), type).not.toThrow()
      expect(EVENT_CATALOGUE.get(type, 1).live, type).not.toBeNull()
    }
  })

  it.each(Object.keys(PARTNER_SEES))("%s reaches brand P1's own sessions with its ids and states only, never brand P2's", (type) => {
    const message = messageOf(type)
    const own = partnerLiveViewFor(message, sessionOf(P1), EVENT_CATALOGUE)
    expect(own?.fields).toEqual(PARTNER_SEES[type])
    expect(own).not.toHaveProperty('partyIds')
    expect(own?.siteId).toBeNull()
    // A P2 session drops every P1 message, whatever it holds.
    expect(partnerLiveViewFor(message, sessionOf(P2), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message, everything(P2), EVENT_CATALOGUE)).toBeNull()
    // P2's own reaches P2.
    expect(partnerLiveViewFor(messageOf(type, { ...OF_P1[type], partyId: P2 }), sessionOf(P2), EVENT_CATALOGUE)?.fields).toMatchObject({ partyId: P2 })
    // A P1 person without My production, another tenant, an office viewer: nothing.
    expect(partnerLiveViewFor(message, sessionOf(P1, ['portal.home.view']), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor({ ...message, tenantId: P2 }, sessionOf(P1), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message, { ...sessionOf(P1), audience: 'office' }, EVENT_CATALOGUE)).toBeNull()
  })

  it('supervisor_changed, production_issue.* and work_order_hold.* never reach a partner, not even the party they name', () => {
    expect(NEVER_TO_A_PARTNER.sort()).toEqual([
      'brand_production.supervisor_changed',
      'production_issue.answered',
      'production_issue.escalated',
      'production_issue.raised',
      'work_order_hold.lifted',
      'work_order_hold.placed',
    ])
    for (const type of NEVER_TO_A_PARTNER) {
      expect(Object.hasOwn(PARTNER_LIVE_EVENTS, type), type).toBe(false)
      expect(partnerLiveViewFor(messageOf(type), everything(P1), EVENT_CATALOGUE), type).toBeNull()
    }
    expect(Object.keys(PARTNER_LIVE_EVENTS).filter((type) => type.startsWith('production_issue.') || type.startsWith('work_order_hold.'))).toEqual([])
  })

  it('no partner rule of production lets money, an office person, an urgent place or a count through, nor more than the office rule copies', () => {
    const production = Object.entries(PARTNER_LIVE_EVENTS).filter(([type]) => type.startsWith('brand_production.'))
    expect(production.map(([type]) => type).sort()).toEqual(Object.keys(PARTNER_SEES).sort())
    for (const [type, rule] of production) {
      expect(rule).toMatchObject({ permission: 'portal.production.view', party: 'partyId' })
      const office = EVENT_CATALOGUE.get(type, 1).live!.fields
      for (const field of rule.fields) {
        expect(isMoneyField(field), `${type}.${field}`).toBe(false)
        expect(field, `${type}.${field}`).not.toMatch(/ById$|supervisor|backup|previous|rank|count|used|max|note|reason|undo|asked/i)
        expect(office, `${type}.${field} is copied by the office rule`).toContain(field)
      }
    }
  })
})
// ── end B-PR-16 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('a package of the customer that moved reaches its own pages at once', () => {
  const PACK = '00000000-0000-7000-8000-0000000000c1'
  const envelope: EventEnvelope = {
    eventId: U, type: 'package.moved', version: 1, context: EVENT_CATALOGUE.get('package.moved', 1).context, tenantId: T, companyId: C1, siteId: null, subject: PACK, correlationId: 'req-1', causationId: null, source: 'test', occurredAt: '2026-12-22T10:00:00.000Z',
    payload: { packageId: PACK, stepId: U, kind: 'YES', side: 'OFFICE', from: 'ASKED', to: 'CONFIRMED', partyId: P1 },
  }
  const session = (partyId: string, permissions: Permission[] = ['portal.salesOrders.view']): Actor => ({ audience: 'partner', tenantId: T, partyId, grants: [{ permissions, companies: [C1], sites: [], parties: [partyId] }] })

  it("only this customer's, and it says nothing but that something moved", () => {
    const message = liveMessageFor(envelope, EVENT_CATALOGUE.get('package.moved', 1))!
    const own = partnerLiveViewFor(message, session(P1), EVENT_CATALOGUE)
    expect(own?.fields).toEqual({})
    expect(JSON.stringify(own)).not.toMatch(/YES|OFFICE|CONFIRMED/)
    expect(partnerLiveViewFor(message, session(P2), EVENT_CATALOGUE)).toBeNull()
    expect(partnerLiveViewFor(message, session(P1, ['portal.home.view']), EVENT_CATALOGUE)).toBeNull()
  })
})
