import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CameraScanner } from '@nexus/ui/floor'
import { FLOOR_LOCALES } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { deviceFrame } from '../frame/fixtures'
import { signedOutLocale } from '../model'
import { SignInView, type SignInViewModel } from '../sign-in/view/SignInView'
import { EnrolView, type Binding, type EnrolStep } from './view/EnrolView'

/** The first sign-in on a person's own phone: the office's code, whose phone it is, the badge once with the camera, the PIN. */
const frame = deviceFrame('signIn.title')
const binding: Binding = { device: 'Seed phone', site: 'Seed plant', station: null, mode: null, language: 'en', deviceMode: 'PHONE', line: null, kiosk: false }
const camera: CameraScanner = { start: async () => () => undefined }
type Shown = (typeof FLOOR_LOCALES)[number]
const words = (locale: Shown, node: Parameters<typeof createElement>[0], props: object) => renderToString(createElement(I18nProvider, { locale: locale as 'en', messages: messagesFor(locale, ['floor']) }, createElement(node as never, props as never))).replace(/<!-- -->/g, '')
const enrol = (step: EnrolStep) => words('en', EnrolView as never, { model: { step, frame } })
const badge = (over: Partial<SignInViewModel>, withCamera: boolean, locale: Shown = 'en') => words(locale, SignInView as never, { model: { frame, step: { kind: 'badge' }, badgeOnly: false, roster: [], ...over }, ...(withCamera ? { camera } : {}) })

describe('setting up an own phone', () => {
  it('goes from "whose phone" straight to the sign-in: no scanner, sound or lock to try', () => {
    const html = enrol({ kind: 'binding', binding, app: 'manual' })
    expect(html).toContain('Go to sign-in')
    expect(html).toContain('Step 2 of 2')
    expect(html).toContain('it never tracks where you are')
    expect(html).not.toMatch(/Continue|Install as an app/)
    // The app on the home screen is offered where the phone can take it.
    expect(enrol({ kind: 'binding', binding, app: 'available' })).toContain('Install as an app')
  })

  it('a tablet set up in English for a site that reads Italian says so before it changes, and how to keep English', () => {
    const shown = (language: 'en' | 'it', deviceMode: Binding['deviceMode'] = 'STATION') => words('en', EnrolView as never, { model: { step: { kind: 'binding', binding: { ...binding, language, deviceMode } }, frame: { ...frame, locale: 'en' } } })
    expect(shown('it')).toContain('After this set-up it speaks Italiano until somebody signs in.')
    expect(shown('en')).not.toContain('After this set-up')
    // What it says is what it does: another language pressed on this page, or the one this tablet was used in before, is the one that comes next.
    const site = ['it', 'en', 'ur']
    const next = (extra: Parameters<typeof signedOutLocale>[0] | object) => signedOutLocale({ tenant: 'it', site, phone: ['en-GB'], ...extra })
    expect([next({}), next({ chosen: 'en' }), next({ used: 'en' }), next({ chosen: 'ur', used: 'en' })]).toEqual(['it', 'en', 'en', 'ur'])
    expect(readFileSync(new URL('./Enrol.tsx', import.meta.url), 'utf8')).toContain('language: store.signedOutIn')
    // An own phone speaks the language of its person.
    expect(shown('it', 'PHONE')).not.toContain('After this set-up')
  })

  it('a tablet keeps its checks', () => {
    const html = enrol({ kind: 'binding', binding: { ...binding, deviceMode: 'STATION', kiosk: true } })
    expect(html).toContain('Continue')
    expect(html).toContain('Step 2 of 5')
  })
})

describe('the badge on an own phone', () => {
  it('is read with the camera; with no PIN yet nobody is told to pick a name that is not there', () => {
    const html = badge({ phoneFirst: true }, true)
    expect(html).toContain('Scan your badge once, then choose your PIN')
    expect(html).toContain('Camera')
    expect(html).not.toContain('Pick your name')
  })

  it('a shared tablet stays as it was: its scanner, no camera, the names', () => {
    const html = badge({}, false)
    expect(html).toContain('Pick your name')
    expect(html).toContain('Then type your PIN.')
    expect(html).not.toContain('Camera')
  })

  it('says it in every language of the floor', () => {
    for (const locale of FLOOR_LOCALES) expect(badge({ phoneFirst: true }, true, locale)).not.toContain('phoneFirst')
  })
})
