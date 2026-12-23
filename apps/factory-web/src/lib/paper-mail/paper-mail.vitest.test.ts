import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import type { PaperMail } from './api'
import { PaperMailLine } from './view/PaperMailLine'

/** Beside "sent" on a record: nothing while it is true, and the reason when the mail waits or did not go. */

const draw = (mail: Partial<PaperMail> | null, locale: 'en' | 'it' = 'en', href: string | null = '/w/A/admin/connections?view=not-sent', type = 'SalesOrder') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['connections-home']) } as never, createElement(PaperMailLine, { model: { mail: mail && { id: 'm', back: null, blocked: false, state: 'WENT', code: null, waitingFor: null, at: '2026-12-22T12:00:00.000Z', ...mail }, type, href } }))).replace(/<!-- -->/g, '')

describe('the mail that carried a paper', () => {
  it('says nothing while the mail is on its way, went, or never was', () => {
    for (const mail of [null, { state: 'GOES' as const }, { state: 'WENT' as const }]) expect(draw(mail)).toBe('')
  })

  it('says that it waits or did not go, why, and where it is repaired, in both languages', () => {
    const waits = draw({ state: 'WAITS', waitingFor: 'DAILY_LIMIT' })
    for (const words of ['The mail with the confirmation waits', 'Today’s mails are used up. It goes by itself.', 'href="/w/A/admin/connections?view=not-sent"']) expect(waits, words).toContain(words)
    expect(draw({ state: 'NOT_GONE', code: 'ADDRESS_REFUSED' })).toContain('Look for a wrong letter')
    expect(draw({ state: 'NOT_GONE', code: null })).toContain('The mail service did not take it.')
    expect(draw({ state: 'NOT_SURE', code: 'NOT_SURE' })).toContain('may not have arrived')
    // It came back: the paper is not "sent", and what to do depends on why.
    expect(draw({ state: 'CAME_BACK', back: 'WRONG_ADDRESS', blocked: true })).toContain('the address does not work. It is blocked now.')
    expect(draw({ state: 'CAME_BACK', back: 'WRONG_ADDRESS' })).toContain('It is not blocked.')
    expect(draw({ state: 'CAME_BACK', back: 'FULL' })).toContain('the mailbox there is full')
    expect(draw({ state: 'CAME_BACK', back: 'REFUSED' }, 'it')).toContain('Contattali in un altro modo')
    expect(draw({ state: 'STOPPED' })).toContain('Somebody of us pressed “Do not send”.')
    expect(draw({ state: 'NOT_GONE', code: 'NOT_DUE' }, 'it')).toContain('Intanto è stato pagato')
    // Each record names its paper; one we do not know is "the paper".
    expect(['Quote', 'PurchaseOrder', 'Party'].map((type) => /The mail with [a-z ]+ did not go/.exec(draw({ state: 'NOT_GONE' }, 'en', null, type))?.[0])).toEqual(['The mail with the quote did not go', 'The mail with the order did not go', 'The mail with the paper did not go'])
    // Who may not open the list of mails gets no door to it.
    expect(draw({ state: 'NOT_GONE', code: 'OTHER' }, 'en', null)).not.toContain('href')
  })
})
