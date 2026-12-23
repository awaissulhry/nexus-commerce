import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { DeviceHurt } from '../calls/use-device-hurt'
import { deviceFrame } from '../frame/fixtures'
import { SignInView, type SignInViewModel } from './view/SignInView'

/**
 * The PIN pad INSIDE the sign-in page, with all that the page draws while nobody is signed in: the red button, the emergency number, the
 * languages. Drawn alone the pad always fits; it was the page around it that pushed the keys off the screen.
 */

const hurt = (extra: Partial<DeviceHurt> = {}) => ({ state: null, unsent: null, failed: false, press: () => undefined, ...extra }) as unknown as DeviceHurt
const page = (model: Partial<SignInViewModel>, frame: Record<string, unknown> = {}, locale: (typeof LOCALES)[number] = 'en') => {
  const full: SignInViewModel = { frame: deviceFrame('signIn.title', { deviceHurt: { hurt: hurt(), number: '112' }, ...frame }), step: { kind: 'badge' }, badgeOnly: false, roster: [], ...model }
  const messages = messagesFor(locale, ['shell', 'floor', 'floor-phone', 'floor-calls', 'floor-help', 'floor-tasks', 'ds-words'])
  return renderToString(createElement(I18nProvider, { locale, messages }, createElement(SignInView, { model: full }))).replace(/<!-- -->/g, '')
}
/** What stands in the page before the last key, and what after it. */
const parts = (html: string) => {
  const job = html.indexOf('id="main-content"'), last = html.lastIndexOf('data-key="back"')
  expect(last).toBeGreaterThan(job)
  return { bar: html.slice(0, job), over: html.slice(job, last), under: html.slice(last) }
}

const STEPS: [string, Partial<SignInViewModel>, string][] = [
  ['a person’s own phone', { own: 'Omar Demo', step: { kind: 'pin', forName: 'Omar Demo' } }, 'Hello Omar Demo'],
  ['a shared tablet, by name', { step: { kind: 'pin', forName: 'Luca Demo' } }, 'For Luca Demo'],
  ['a wrong PIN', { step: { kind: 'pin', forName: 'Luca Demo' }, problem: 'wrong' }, 'It did not open. Type your PIN again.'],
  ['the first PIN of a new person', { step: { kind: 'change', stage: 'new', first: { name: 'Nadia Prova' } } }, 'Nadia Prova'],
  ['the first PIN again', { step: { kind: 'change', stage: 'repeat', first: { name: 'Nadia Prova' } } }, 'Nadia Prova'],
]

describe('a person is known: the pad has the screen', () => {
  it.each(STEPS)('%s: over the keys only who it is and what went wrong; Help is red in the bar', (_, model, said) => {
    const { bar, over, under } = parts(page(model, { crew: null, locales: ['it', 'en', 'ur'] }))
    expect(over).toContain(said)
    expect(over).not.toMatch(/A person is hurt|Badly hurt|Italiano/)
    expect(under).toContain('Italiano')
    expect(bar).toMatch(/nds-floor-btn[^>]*danger[^>]*>[^]*?Help/)
    expect(bar).not.toContain('NOT SENT YET')
  })

  it('a long refusal is said short over the keys and whole under them; being signed out is read under them too', () => {
    const { over, under } = parts(page({ own: 'Omar Demo', step: { kind: 'pin', forName: 'Omar Demo' }, problem: 'wrong', signedOut: 'idle' }))
    expect(over).not.toContain('After 5 wrong PINs')
    expect(over).not.toContain('You were signed out')
    expect(under).toContain('After 5 wrong PINs')
    expect(under).toContain('You were signed out')
  })

  it('somebody else’s call that rings on this phone stands over the pad: a person hurt is first', () => {
    const view = readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')
    expect(view).toMatch(/\{frame\.aloneNotice \? <AloneNoticeCard[^\n]*\n\s*\{frame\.pad \? null : hurtCard/)
  })

  it('one tap opens Help, the next one calls: the window has the red button first, then the number', () => {
    // The window stands outside the page (a portal), so what it holds is read from the frame.
    const view = readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')
    expect(view).toMatch(/open=\{Boolean\(frame\.helpOpen\)\}[^]*?fw-floor-dialog-body">\s*\{hurtCard\(false\)\}/)
  })

  it('a call that did not go, and one that is out, are said in the bar', () => {
    const step = { step: { kind: 'pin' as const, forName: 'Luca Demo' } }
    const bar = (extra: Partial<DeviceHurt>) => parts(page(step, { deviceHurt: { hurt: hurt(extra), number: '112' } })).bar
    expect(bar({ unsent: 'saved' })).toContain('NOT SENT YET')
    expect(bar({ failed: true })).toContain('NOT SENT YET')
    expect(bar({ state: { calls: [{ id: 'c', heard: true, comers: [] }], closed: null, emergency: '112' } as never })).toContain('Help is called.')
    // Somebody else closed it: never silence, the person may still be hurt. The place is not said yet: that is asked.
    expect(bar({ state: { calls: [], closed: { id: 'c', by: 'OFFICE' }, emergency: '112' } as never })).toMatch(/data-tone="danger">[^]*?The call was closed/)
    expect(bar({ state: { calls: [{ id: 'c', heard: true, comers: [], asksPlace: true }], closed: null, emergency: '112' } as never })).toContain('Help is called. Where?')
    // Nobody has it on a screen: the bar does not comfort. The words are a button: the number stands in the window.
    const alone = bar({ state: { calls: [{ id: 'c', heard: false, comers: [] }], closed: null, emergency: '112' } as never })
    expect(alone).toMatch(/data-tone="danger"><button[^]*?Nobody has it yet/)
    expect(alone).not.toContain('Help is called')
  })

  it.each(LOCALES)('in %s no word is a key', (locale) => {
    for (const [, model] of STEPS) expect(page(model, {}, locale)).not.toMatch(/(?:^|[\s>"])(?:signIn|frame|notSent|alone|hello)\.[a-zA-Z]+/)
  })
})

it('before a person is known the page stays: the red button big, then the languages, then the badge', () => {
  const html = page({}, { locales: ['it', 'en', 'ur'] })
  const job = html.slice(html.indexOf('id="main-content"'))
  expect(job.indexOf('A person is hurt')).toBeGreaterThan(0)
  expect(job.indexOf('Italiano')).toBeGreaterThan(job.indexOf('A person is hurt'))
  expect(html).not.toContain('fw-floor-pad')
})
