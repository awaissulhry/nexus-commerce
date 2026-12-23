import { describe, expect, it } from 'vitest'
import { receiptMail } from '../approvals-out/mail'
import { composePartnerMail } from '../auth/partners/mail'
import { composePortalMail } from '../auth/portal/mail'
import { attachClock, type CompanyLegal } from '../documents/model'
import { linkFilesMail } from '../links/mail'
import { depositLinkMail } from '../payments/deposit-link'
import { partnerSentence } from '../portal/notifications/messages'
import { appointmentMail } from '../sales/fittings/rules'

/** A mail says its hours on the clock of the company that sends it, never on Italy's when the company stands elsewhere. */

const LAHORE = 'Asia/Karachi'
/** 10:00 in Lahore, 06:00 in Italy. */
const TEN = new Date('2026-12-28T05:00:00.000Z')
const company = attachClock(
  { legalName: 'Seed Lahore Ltd', tradeName: null, address: null, vatNumber: null, fiscalCode: null, reaOffice: null, reaNumber: null, shareCapital: null, currency: 'EUR' } as CompanyLegal,
  LAHORE,
)
const context = { locale: 'en' as const, company, privacyUrl: 'https://factory.example/privacy/x' }

describe('a mail of a company in Lahore', () => {
  it('says the appointment as the window that booked it did', () => {
    const mail = appointmentMail('INVITE', 'en', { kind: 'FITTING', riderName: null, startsAt: TEN, endsAt: new Date(TEN.getTime() + 3_600_000), timeZone: LAHORE, place: 'Seed showroom', withWho: null, garment: null })
    expect(mail.body).toContain('Monday 28 December 2026, 10:00–11:00')
  })

  it('says when an answer was signed as the page does', () => {
    const mail = receiptMail('en', { companyName: 'Seed Lahore', timeZone: LAHORE, kind: 'PROOF', label: 'Seed 1', status: 'APPROVED', typedName: 'Anna Seed', answeredAt: TEN, answer: null })
    expect(mail.body).toContain('signed by Anna Seed at 10:00 on 28 Dec')
  })

  it('says until when an invitation, a code and a link are good, with the clock\'s name', () => {
    const until = '28/12/2026, 10:00 (Asia/Karachi)'
    const link = 'https://factory.example/p/signin'
    expect(composePartnerMail({ template: 'auth.portal_invitation', recipientName: 'Lia', portalName: 'Seed', organisation: 'Seed Brand', invitedBy: 'Anna', roleName: 'Buyer', link, opens: 'SIGN_IN', expiresAt: TEN, accessUntil: null }, context).text).toContain(until)
    expect(composePortalMail({ template: 'auth.portal_sign_in', recipientName: 'Lia', portalName: 'Seed', code: '123456', link, expiresAt: TEN }, context).text).toContain(until)
    expect(linkFilesMail({ locale: 'en', companyName: 'Seed', secure: false, fileNames: ['A.pdf'], expiresAt: TEN, timeZone: LAHORE, uses: 1, password: false, renewal: false, message: null }, 'u').body).toContain(until)
    expect(depositLinkMail({ locale: 'en', quote: null, order: { customerRef: null, customerSeq: 12 }, expiresAt: TEN, timeZone: LAHORE, message: null }, 'u').body).toContain(until)
  })

  it('says the day of a moment on its clock, and a day without an hour as it is written', () => {
    const task = (dueAt: string) => partnerSentence({ messageKey: 'portal.task.reminded', recordLabel: 'Seed 1', params: { kind: 'APPROVE', dueAt } }, 'en', 'Seed', LAHORE)
    expect(task('2026-12-28T20:00:00.000Z')).toContain('by 29 Dec')
    expect(task('2026-12-28T00:00:00.000Z')).toContain('by 28 Dec')
    expect(partnerSentence({ messageKey: 'portal.task.reminded', recordLabel: 'Seed 1', params: { kind: 'APPROVE', dueAt: '2026-12-28T00:00:00.000Z' } }, 'en', 'Seed', 'America/New_York')).toContain('by 28 Dec')
  })
})
