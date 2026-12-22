import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { stepUpStartFailed } from '../../../../portal/shared/account/words'
import { invitedNotice, resendNotice } from './mail-off'

/**
 * Glitch hunt C1–C3 (2026-12-07; api platform/auth/partners/hand-link.ts): a portal with no mail (an own server before its
 * mail). The office's invite never says "sent" when no mail went, and shows the portal sign-in link ONCE to give by hand; a
 * person who joined gets "Sign-in link…"; the sign-in page says no code can come and whom to ask; "Confirm it's you" says
 * why no code comes. Made-up names and example.com only.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it', ns: string): Record<string, any> => JSON.parse(read(`../../../../../messages/${locale}/${ns}.json`)) as Record<string, any>
const invitation = { id: 'i1', userId: 'u1', email: 'sara@moda-demo.example.com', expiresAt: '2026-12-14T10:00:00.000Z', roleKeys: ['customer-buyer'], accessUntil: null, version: 1 }
const LINK = 'https://factory.example.com/p/welcome#token=made-up'
const who = { name: 'Sara Demo', email: 'sara@moda-demo.example.com' }

describe('the invite says what the API answered', () => {
  it('sent · not sent · the link once · a repeat', () => {
    expect(invitedNotice({ invitation, delivery: 'sent' }, who)).toEqual({ key: 'done.invited', tone: 'success', params: who })
    expect(invitedNotice({ invitation, delivery: 'already_sent' }, who).key).toBe('done.invited')
    expect(invitedNotice({ invitation, delivery: 'not_sent' }, who)).toEqual({ key: 'done.invitedNotSent', tone: 'warning', params: who })
    expect(invitedNotice({ invitation, delivery: 'link', link: LINK }, who)).toEqual({ key: 'done.invitedLink', tone: 'warning', params: who, links: [{ name: 'Sara Demo', link: LINK }] })
    expect(invitedNotice({ invitation, delivery: 'sent', link: LINK }, who)).toEqual({ key: 'done.invitedSentLink', tone: 'success', params: who, links: [{ name: 'Sara Demo', link: LINK }] })
    expect(invitedNotice({ invitation, delivery: 'not_sent', link: LINK }, who)).toEqual({ key: 'done.invitedNotSent', tone: 'warning', params: who, links: [{ name: 'Sara Demo', link: LINK }] })
    expect(invitedNotice({ invitation, delivery: 'link_given' }, who)).toEqual({ key: 'done.linkGiven', tone: 'warning', params: who })
  })

  it('"the invitation again": the links to give by hand, or how many mails did not go; else the run as before', () => {
    const plain = { key: 'done.resend', tone: 'success' as const, params: { count: 2 } }
    expect(resendNotice(plain, [{ name: 'A', answer: { invitation, delivery: 'sent' } }])).toBe(plain)
    expect(resendNotice(plain, [{ name: 'A', answer: { invitation, delivery: 'not_sent' } }, { name: 'B', answer: { invitation, delivery: 'sent' } }])).toEqual({ ...plain, key: 'done.resendNotSent', tone: 'warning', params: { count: 1 } })
    expect(resendNotice(plain, [{ name: 'A', answer: { invitation, delivery: 'link', link: LINK } }])).toEqual({ ...plain, key: 'done.resendLinks', tone: 'warning', params: { count: 1 }, links: [{ name: 'A', link: LINK }] })
  })
})

describe('the screens', () => {
  it('the Portal access tab: "Sign-in link…" for an active person only while no mail can go; the links with the ONE CopyLink', () => {
    const card = read('./view/PeopleCard.tsx')
    expect(card).toContain("...(data.status === 'ACTIVE' && access.mailReady === false ? [signInLink] : []),")
    expect(card).toContain('onSelect: () => void actions?.onSignInLink?.(data)')
    const parts = read('./view/parts.tsx')
    expect(parts).toContain("import { CopyLink } from '../../../../admin/users/view/CopyLink'")
    expect(parts).toContain("<WithMessages namespaces={['admin']}>")
    const tab = read('./PortalAccess.tsx')
    expect(tab).toContain("guard('stepUp.sentence.signInLink', () => give(api, party.id, person.id, newIdempotencyKey()))")
    // A customer's person never gets a link into the account as it stands: they choose a new password.
    expect(tab).toContain("person.kind === 'CUSTOMER' ? ([portalPasswordLink, 'done.passwordLink'] as const) : ([portalSignInLink, 'done.signInLink'] as const)")
    expect(tab).toContain('(answer) => invitedNotice(answer as Invited, { name: draft.name.trim(), email: draft.email.trim() })')
  })

  it('the sign-in page says no code can come by mail, and whom to ask', () => {
    expect(read('../../../../portal/signin/PortalSignIn.tsx')).toContain('mailOff: head.mailReady === false, // glitch hunt C1')
    const view = read('../../../../portal/signin/view/PortalSignInView.tsx')
    // On the code step a line says it; on the first step no button for a code is drawn, and the one link asks for a new link.
    expect(view.match(/<MailOffLine brand=\{model\.brand\} \/>/g)).toHaveLength(1)
    expect(view).toContain("t(mailOff ? 'password.forgotOrNone' : 'password.forgot')")
    expect(view).toContain("t('mailOff.withContact', { company: brand.name, contact: brand.contactEmail })")
  })

  it('"Confirm it\'s you": a 503 not_ready says mail is off; anything else as before', () => {
    const t = (key: string) => key
    expect(stepUpStartFailed(new ApiError('unavailable', 503, 'not_ready', 'x'), t)).toBe('stepUp.mailOff')
    expect(stepUpStartFailed(new ApiError('unavailable', 503, 'busy', 'x'), t)).toBe('stepUp.sendFailed')
    expect(stepUpStartFailed(new ApiError('rate_limited', 429, 'rate_limited', 'x'), t)).toBe('stepUp.wait')
    expect(stepUpStartFailed(new Error('x'), t)).toBe('stepUp.sendFailed')
  })

  it('the accountant access: never "the sign-in page went" when no mail went; the link once', () => {
    const page = read('../../../finance/accounting/guest/AccountantAccess.tsx')
    expect(page).toContain("if (answer.delivery === 'link' && answer.link) setNotice({ key: 'office.done.invitedLink', params, tone: 'warning', link: answer.link })")
    expect(page).toContain("else if (answer.delivery === 'not_sent') setNotice({ key: 'office.done.invitedNotSent', params, tone: 'warning' })")
  })
})

describe('the words, en + it', () => {
  it('every new key has words in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const access = words(locale, 'portal-access')
      for (const key of ['invitedLink', 'invitedSentLink', 'invitedNotSent', 'linkGiven', 'signInLink', 'resendLinks_one', 'resendLinks_other', 'resendNotSent_one', 'resendNotSent_other']) expect(access.done[key], `${locale} done.${key}`).toBeTruthy()
      expect(access.row.signInLink, `${locale} row.signInLink`).toBeTruthy()
      expect(access.notice.linkFor, `${locale} notice.linkFor`).toContain('{name}')
      expect(access.stepUp.sentence.signInLink, `${locale} stepUp.sentence.signInLink`).toBeTruthy()
      const signin = words(locale, 'portal-signin')
      expect(signin.mailOff.line).toContain('{company}')
      expect(signin.mailOff.withContact).toContain('{contact}')
      const account = words(locale, 'portal-account')
      expect(account.stepUp.mailOff).toBeTruthy()
      expect(account.receipt.invitedNotSent).toContain('{email}')
      expect(account.team.receipt.notSent).toContain('{names}')
      const accountant = words(locale, 'portal-accountant')
      for (const key of ['invitedLink', 'invitedNotSent', 'linkGiven', 'linkFor']) expect(accountant.office.done[key], `${locale} office.done.${key}`).toBeTruthy()
    }
    for (const key of ['invitedLink', 'invitedSentLink', 'resendLinks_one', 'resendLinks_other']) {
      expect(words('en', 'portal-access').done[key], key).toContain('works once, for 7 days.')
      expect(words('it', 'portal-access').done[key], key).toContain('funziona una volta, per 7 giorni.')
    }
  })

  // gh-c C16 (lead 43, 12-07): the 15-minute sign-in link (a person who joined) is right; the accountant gets the invitation's own link, 7 days as every first visit; each window says it works once, how long, AND that the office can
  // make a new one at any time (so a link that ran out is never a stop).
  it('every hand link says once, how long it works, and that a new one can be made at any time', () => {
    const lines = (locale: 'en' | 'it') => {
      const access = words(locale, 'portal-access').done
      return [access.signInLink, words(locale, 'portal-accountant').office.done.invitedLink] as string[]
    }
    const long = { en: ['15 minutes', '7 days'], it: ['15 minuti', '7 giorni'] } as const
    for (const [index, line] of lines('en').entries()) {
      expect(line).toMatch(new RegExp(`works once, for ${long.en[index]}\\.`))
      expect(line).toMatch(/You can make (a new one|new ones) at any time\.$/)
    }
    for (const [index, line] of lines('it').entries()) {
      expect(line).toMatch(new RegExp(`una volta, per ${long.it[index]}\\.`))
      expect(line).toMatch(/(Puoi|Potete) crearne (uno nuovo|di nuovi) in qualsiasi momento\.$/)
    }
  })
})
