import { describe, expect, it } from 'vitest'
import { passwordProblems } from '@nexus/factory-domain/auth/password/password'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { LOCALES } from '../../../lib/i18n/locales'
import {
  API_PASSWORD_NAME_RULE,
  checkCode,
  checkForgot,
  checkInvitation,
  checkSignIn,
  codeOf,
  invitationReadProblem,
  newPasswordProblem,
  officeNext,
  signedInDestination,
  signInHref,
  signInProblem,
  tokenFromFragment,
  type AuthProblem,
} from './auth-model'

const error = (kind: ConstructorParameters<typeof ApiError>[0], status: number, issues: { path: string }[] = []) =>
  new ApiError(kind, status, 'x', 'the API said something', null, issues as never)

describe('the sign-in forms check themselves before asking (SCR-001)', () => {
  it('sign-in needs a company, an email address and a password', () => {
    expect(checkSignIn({ company: '', email: '', password: '' })).toEqual({
      company: { key: 'field.companyRequired' },
      email: { key: 'field.emailRequired' },
      password: { key: 'field.passwordRequired' },
    })
    expect(checkSignIn({ company: ' demo ', email: 'alex.demo', password: 'x' })).toEqual({ email: { key: 'field.emailFormat' } })
    expect(checkSignIn({ company: 'demo', email: ' Alex.Demo@Example.com ', password: 'x' })).toEqual({})
    expect(checkForgot({ company: 'demo', email: 'nobody@example' })).toEqual({ email: { key: 'field.emailFormat' } })
  })

  it('a code is 6 digits from the app, or a recovery code in recovery mode', () => {
    expect(codeOf('123 456', false)).toBe('123456')
    expect(codeOf('12345', false)).toBeNull()
    expect(codeOf('abcde-23456', true)).toBe('ABCDE23456')
    expect(codeOf('ABCDE-2345O', true)).toBeNull()
    expect(checkCode('123456', true)).toEqual({ code: { key: 'field.recoveryFormat' } })
    expect(checkCode('ABCDE-23456', false)).toEqual({ code: { key: 'field.codeFormat' } })
    expect(checkCode('ABCDE 23456', true)).toEqual({})
  })

  it('an invitation needs a name, and a new password by the shared rules (lib/auth/password-rules)', () => {
    expect(checkInvitation({ displayName: ' ', password: 'calm-meadow-river-91', confirmation: 'calm-meadow-river-91' }, 'new.person@example.com')).toEqual({
      displayName: { key: 'field.nameRequired' },
    })
    expect(checkInvitation({ displayName: 'New Person', password: 'new-person-2026', confirmation: 'new-person-2026' }, 'new.person@example.com')).toEqual({
      password: { key: 'field.passwordName' },
    })
  })
})

describe('an API refusal becomes the page\'s own sentence, never which part was wrong', () => {
  it('sign-in: one answer for a wrong company, email, password or a lock; another for a wrong code', () => {
    expect(signInProblem(error('signed_out', 401), 'password')).toBe('wrongCredentials')
    expect(signInProblem(error('signed_out', 401), 'code')).toBe('wrongCode')
    expect(signInProblem(error('forbidden', 403), 'password')).toBe('suspended')
    expect(signInProblem(error('rate_limited', 429), 'code')).toBe('rateLimited')
    // The number of the whole house, said by the API as that: not this person's tries.
    for (const problem of [signInProblem(error('rate_limited', 429, [{ path: 'limit/HOUSE' }]), 'password'), newPasswordProblem(error('rate_limited', 429, [{ path: 'limit/HOUSE' }])), invitationReadProblem(error('rate_limited', 429, [{ path: 'limit/HOUSE' }]))]) expect(problem).toBe('houseFull')
    expect(signInProblem(error('unavailable', 0), 'password')).toBe('unavailable')
    expect(signInProblem(error('internal', 500), 'password')).toBe('unavailable')
  })

  it('a new password: the link gone, the password refused, or the API away', () => {
    expect(newPasswordProblem(error('not_found', 404))).toBe('link-invalid')
    expect(newPasswordProblem(error('invalid', 400, [{ path: 'password' }]))).toBe('passwordRefused')
    expect(newPasswordProblem(error('invalid', 400))).toBe('invalid')
    expect(newPasswordProblem(error('rate_limited', 429))).toBe('rateLimited')
    expect(newPasswordProblem(error('unavailable', 502))).toBe('unavailable')
  })
})

describe('a mailed link\'s token comes from the fragment only', () => {
  const token = '0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10.0190f0e2-3333-7000-8000-000000000001.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde'

  it('reads #token=… and refuses anything else', () => {
    expect(tokenFromFragment(`#token=${token}`)).toBe(token)
    expect(tokenFromFragment(`#token=${encodeURIComponent(token)}`)).toBe(token)
    expect(tokenFromFragment('#token=a.b.c')).toBeNull()
    expect(tokenFromFragment(`#token=${token}x`)).toBeNull()
    expect(tokenFromFragment('')).toBeNull()
    expect(tokenFromFragment(null)).toBeNull()
  })
})

describe('every sentence the sign-in pages can show exists in Italian and English (PLT-127)', () => {
  const problems: AuthProblem[] = ['wrongCredentials', 'wrongCode', 'suspended', 'rateLimited', 'houseFull', 'unavailable', 'passwordRefused', 'passwordName', 'changeExpired', 'noCompany', 'invalid']
  const fields = ['companyRequired', 'emailRequired', 'emailFormat', 'passwordRequired', 'codeFormat', 'recoveryFormat', 'nameRequired', 'passwordShort', 'passwordLong', 'passwordSimple', 'passwordName', 'repeatMismatch']

  it('the same keys in both languages, and every problem and field check named', () => {
    const it_ = CATALOGUE.it.auth ?? {}
    const en = CATALOGUE.en.auth ?? {}
    expect(Object.keys(it_).sort()).toEqual(Object.keys(en).sort())
    for (const locale of LOCALES) {
      const auth = CATALOGUE[locale].auth ?? {}
      for (const key of [...problems.map((p) => `problem.${p}`), ...fields.map((f) => `field.${f}`)]) expect(auth[key], `${locale} ${key}`).toBeTruthy()
      // glitch hunt B24 (Try again on a failed invitation read) and B31 (joined, then the read failed)
      for (const key of ['invite.retry', 'inviteJoined.title', 'inviteJoined.body', 'inviteJoined.action']) expect(auth[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})

// ---- glitch hunt gh-b-9 (B24 B25 B30): the sign-in pages never strand a person ----
describe('gh-b-9 B30 — a new password with the name or email in it is refused in those words', () => {
  const refusal = (password: string) => new ApiError('invalid', 400, 'validation_failed', 'Choose another password.', null, passwordProblems(password, { email: 'alex.demo@example.com', displayName: 'Alex Demo' }))

  it('the API\'s name rule (factory-domain passwordProblems) is the words this page knows', () => {
    expect(passwordProblems('alex-demo-likes-tea', { email: 'alex.demo@example.com', displayName: 'Alex Demo' })).toEqual([{ path: 'password', message: API_PASSWORD_NAME_RULE }])
    expect(passwordProblems('my alex.demo@example.com', { email: 'alex.demo@example.com' })).toEqual([{ path: 'password', message: API_PASSWORD_NAME_RULE }])
  })

  it('the name rule gets its own sentence; every other refusal of the password keeps "too easy to guess"', () => {
    expect(newPasswordProblem(refusal('alex-demo-likes-tea'))).toBe('passwordName')
    expect(newPasswordProblem(refusal('Alex Demo calm river'))).toBe('passwordName')
    expect(newPasswordProblem(refusal('password1234'))).toBe('passwordRefused')
    expect(newPasswordProblem(refusal('short'))).toBe('passwordRefused')
    expect(newPasswordProblem(error('invalid', 400, [{ path: 'password' }]))).toBe('passwordRefused')
    expect(newPasswordProblem(error('invalid', 400, [{ path: 'displayName' }]))).toBe('invalid')
    expect(newPasswordProblem(error('not_found', 404))).toBe('link-invalid')
  })
})

describe('gh-b-9 B24 — a failed invitation read offers Try again only when asking again can work', () => {
  it('a passing failure (the API away or restarting, a network blip, a 5xx, a version mid-deploy, too many tries) retries', () => {
    expect(invitationReadProblem(error('unavailable', 0))).toBe('unavailable')
    expect(invitationReadProblem(error('unavailable', 503))).toBe('unavailable')
    expect(invitationReadProblem(error('internal', 500))).toBe('unavailable')
    expect(invitationReadProblem(error('contract', 200))).toBe('unavailable')
    expect(invitationReadProblem(error('rate_limited', 429))).toBe('rateLimited')
  })

  it('the API\'s one answer for used, expired, withdrawn or unknown — or another refusal it would repeat — is a link that opens nothing', () => {
    expect(invitationReadProblem(error('not_found', 404))).toBe('link-invalid')
    for (const [kind, status] of [['invalid', 400], ['forbidden', 403], ['conflict', 409], ['signed_out', 401]] as const) expect(invitationReadProblem(error(kind, status)), kind).toBe('link-invalid')
  })
})

describe('gh-b-9 B25 — the sign-in returns to the office page that sent the person here', () => {
  it('takes an office address of this site: a company\'s page (with its query) or a tech pack', () => {
    expect(officeNext('/w/DEMO')).toBe('/w/DEMO')
    expect(officeNext('/w/DEMO/sales/orders/SO-1?tab=lines')).toBe('/w/DEMO/sales/orders/SO-1?tab=lines')
    expect(officeNext('/w/DEMO/me?setup=1#authenticator')).toBe('/w/DEMO/me?setup=1#authenticator')
    expect(officeNext('/tech-pack/ST-0001')).toBe('/tech-pack/ST-0001')
    // the box a label's QR names
    expect(officeNext('/box/SH-48213-2')).toBe('/box/SH-48213-2')
    // dot segments are resolved first: what is left must still be an office address
    expect(officeNext('/w/DEMO/../ACME/home')).toBe('/w/ACME/home')
  })

  it('never another site, a scheme, a backslash, a control character, the sign-in or a page outside the office', () => {
    const refused = [
      '//evil.example/w/DEMO',
      '///evil.example/w/DEMO',
      'https://evil.example/w/DEMO',
      'javascript:alert(1)',
      'JavaScript:alert(1)//w/x',
      '/\\evil.example/w/DEMO',
      '/w/DEMO\\..\\..\\evil',
      '/w/a\nb',
      '/w/a\tb',
      '/\t/evil.example',
      'w/DEMO',
      '/w/',
      '/w',
      '/w/../evil',
      '/w/DEMO/../../evil.example',
      '/sign-in',
      '/sign-in?next=/w/DEMO',
      '/',
      '/p/SEED-C1',
      '/api/auth/office/me',
      `/w/${'x'.repeat(2000)}`,
      '',
      null,
      undefined,
    ]
    for (const value of refused) expect(officeNext(value), String(value)).toBeNull()
  })

  it('the office layouts send a signed-out person to /sign-in?next=… only with an office address', () => {
    expect(signInHref('/w/DEMO/sales/orders/SO-1?tab=lines')).toBe('/sign-in?next=%2Fw%2FDEMO%2Fsales%2Forders%2FSO-1%3Ftab%3Dlines')
    expect(signInHref(null)).toBe('/sign-in')
    expect(signInHref('//evil.example/w/DEMO')).toBe('/sign-in')
    expect(signInHref('/')).toBe('/sign-in')
  })

  it('after the sign-in (and its code): the page asked for; the authenticator set-up first when the role needs it; else the start, as without next', () => {
    const opened = { entry: '/w/DEMO', to: '/w/DEMO' }
    expect(signedInDestination(opened, '/w/DEMO/sales/orders/SO-1')).toBe('/w/DEMO/sales/orders/SO-1')
    expect(signedInDestination(opened, null)).toBe('/w/DEMO')
    expect(signedInDestination(opened, 'https://evil.example/w/DEMO')).toBe('/w/DEMO')
    // The first page is known already: there at once, but never before the page asked for or the set-up.
    expect(signedInDestination({ ...opened, start: '/w/DEMO/home/today' }, null)).toBe('/w/DEMO/home/today')
    expect(signedInDestination({ ...opened, start: '/w/DEMO/home/today' }, '/w/DEMO/sales/orders/SO-1')).toBe('/w/DEMO/sales/orders/SO-1')
    expect(signedInDestination({ entry: '/w/DEMO', to: '/w/DEMO/me?setup=1#authenticator', start: '/w/DEMO/home/today' }, null)).toBe('/w/DEMO/me?setup=1#authenticator')
    expect(signedInDestination({ entry: '/w/DEMO', to: '/w/DEMO/me?setup=1#authenticator' }, '/w/DEMO/sales/orders/SO-1')).toBe('/w/DEMO/me?setup=1#authenticator')
  })
})
