/** The pages outside the app: their words, languages, days, tries, and what they may never do. All names and numbers are invented. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BUYER, fill, REASONS, WISHES } from './buyerWords'
import { clockWords, dayOf, daysBetween, dayWords, stampWords } from './days'
import { buyerLang, BUYER_LANGS, teamLang } from './languages'
import { firstPage, pageName, rightOf, rightWords } from './rightWords'
import { fits } from './resetFor'
import { afterWrong, answerOf, TRIES, waitMinutes } from './signIn'
import { mayLoadAgain, partIsGone } from './newVersion'
import { TEAM } from './teamWords'
import { parcelSays, type ParcelPage } from '../track/[trackingNumber]/parcelSays'
import { OutsideFrame } from './OutsideFrame'

const flat = (value: unknown, path = ''): Array<[string, string]> => (typeof value === 'string' ? [[path, value]] : Object.entries(value as object).flatMap(([key, child]) => flat(child, path ? `${path}.${key}` : key)))
const places = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const file = (path: string) => readFileSync(join(__dirname, path), 'utf8')

describe('words', () => {
  it('every language says everything, with the same places to fill', () => {
    const check = (all: Record<string, unknown>, base: unknown) => {
      const wanted = new Map(flat(base))
      for (const [lang, words] of Object.entries(all)) {
        const got = new Map(flat(words))
        expect([...got.keys()], lang).toEqual([...wanted.keys()])
        for (const [key, text] of got) { expect(text.trim(), `${lang} ${key}`).not.toBe(''); expect(places(text), `${lang} ${key}`).toEqual(places(wanted.get(key)!)) }
      }
    }
    check(BUYER, BUYER.en); check(TEAM, TEAM.en)
  })
  it('the reasons and wishes are the ones the chat shows', () => {
    const server = file('../../../../api/src/services/outside/answer-words.ts')
    for (const lang of BUYER_LANGS) {
      const line = server.split('\n').find((l) => l.startsWith(`  ${lang}: `)) ?? ''
      for (const key of REASONS) expect(line, `${lang} ${key}`).toContain(`${key}: '${BUYER[lang].unhappy.reasons[key]}'`)
      for (const key of WISHES) expect(line, `${lang} ${key}`).toContain(`${key}: '${BUYER[lang].unhappy.wishes[key]}'`)
    }
  })
  it('🔴 a buyer is spoken to politely in every language, as in our mails and chats', () => {
    const friendly = { it: /\b(?:tu|tuo|tua|tuoi|ti|puoi|vuoi|scrivici)\b/i, de: /\b(?:du|dein\w*|dir|dich)\b/i, fr: /\b(?:tu|ton|ta|tes|toi|te)\b/i, es: /\b(?:tú|tu|tus|te|puedes|quieres)\b/i }
    for (const [lang, words] of Object.entries(friendly)) for (const [key, text] of flat(BUYER[lang as keyof typeof friendly])) expect(text, `${lang} ${key}`).not.toMatch(words)
  })
  it('fills a place once, and never writes over what it does not know', () => {
    expect(fill('{a} and {b}', { a: 'one' })).toBe('one and {b}')
  })
})

describe('the language of a page', () => {
  it('🔴 a buyer: the link, then the order, then the phone, then English; never a fixed one', () => {
    expect(buyerLang('de', 'it', 'fr')).toBe('de')
    expect(buyerLang(undefined, 'it', 'fr')).toBe('it')
    expect(buyerLang('xx', undefined, 'pl,es-ES;q=0.5')).toBe('es')
    expect(buyerLang(['de'], null, null)).toBe('en')
  })
  it('the team: picked on this device, else the browser\'s, English or Italian', () => {
    expect([teamLang('it', 'en'), teamLang(undefined, 'it-IT,it;q=0.9'), teamLang(undefined, 'de,fr;q=0.8'), teamLang('de', null)]).toEqual(['it', 'it', 'en', 'en'])
  })
})

describe('days', () => {
  it('in the words of the reader, on the clock where the buyer lives', () => {
    expect(BUYER_LANGS.map((lang) => dayWords('2027-01-08', lang))).toEqual(['Friday 8 January', 'venerdì 8 gennaio', 'Freitag, 8. Januar', 'vendredi 8 janvier', 'viernes, 8 de enero'])
    expect(stampWords('2027-01-05T13:20:00Z', 'it', 'Europe/Rome')).toBe('mar 5 gen 14:20')
    expect(stampWords('2027-01-05T13:20:00Z', 'en', 'Europe/London')).toBe('Tue 5 Jan 13:20')
    expect(stampWords('2027-01-05T13:20:00Z', 'de', 'Europe/Berlin')).toBe('Di., 5. Jan., 14:20')
    expect(clockWords('2027-01-05T23:05:00Z', 'de', 'Europe/Berlin')).toBe('00:05')
    expect(dayOf('2027-01-08T23:30:00Z', 'Europe/Rome')).toBe('2027-01-09')
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1)
  })
})

describe('what the parcel page says', () => {
  const NOW = Date.parse('2027-01-07T12:00:00Z')
  const page = (over: Partial<ParcelPage>): ParcelPage => ({ state: 'way', promisedDay: '2027-01-08', newDay: null, deliveredAt: null, nowPlace: null, steps: [], language: 'it', timeZone: 'Europe/Rome', carrier: { name: 'BRT', url: null }, places: { from: null, to: null }, goods: null, ...over })
  const says = (over: Partial<ParcelPage>, lang: 'en' | 'it' = 'en') => Object.values(parcelSays(page(over), BUYER[lang], lang, NOW)).join(' | ')
  it('tomorrow, today, another day, and no day at all', () => {
    expect(says({}, 'it')).toBe('Arriva domani | venerdì 8 gennaio')
    expect(says({ promisedDay: '2027-01-07' })).toBe('It comes today | Thursday 7 January')
    expect(says({ promisedDay: '2027-01-12' })).toBe('It is on the way | It comes: Tuesday 12 January')
    expect(says({ promisedDay: null })).toBe('It is on the way | The carrier has not said a day yet.')
  })
  it('🔴 late: the carrier\'s new day, or plainly that there is none yet', () => {
    expect(says({ state: 'late', newDay: '2027-01-11' })).toBe('It comes later | New day: Monday 11 January, not Friday')
    expect(says({ state: 'late', newDay: '2027-01-20' })).toBe('It comes later | New day: Wednesday 20 January, not Friday 8 January')
    expect(says({ state: 'late' })).toBe('It comes later | It should have been here on Friday 8 January. The carrier has not said a new day yet.')
  })
  it('here, with the time only when it is known', () => {
    expect(says({ state: 'here', deliveredAt: '2027-01-08T10:42:00Z' })).toBe('It is here | Delivered on Friday 8 January at 11:42')
    expect(says({ state: 'here' })).toBe('It is here | The carrier says that it is delivered.')
  })
})

describe('signing in', () => {
  it('what the server answers is what the page says; a server that is down is never "wrong password"', () => {
    expect(answerOf(200, { mfaRequired: true })).toBe('code'); expect(answerOf(200, {})).toBe('in')
    expect(answerOf(401, { code: 'invalid_credentials' })).toBe('wrong'); expect(answerOf(401, { code: 'mfa_failed' })).toBe('wrongCode')
    expect(answerOf(403, { code: 'deactivated' })).toBe('off'); expect(answerOf(403, { code: 'csrf_failed' })).toBe('page')
    expect(answerOf(429, {})).toBe('network')
    for (const status of [500, 502, 503, 504]) expect(answerOf(status, {})).toBe('down')
  })
  it('🔴 the tries are counted here by the server\'s rule, the same for every address', () => {
    const rule = file('../../../../api/src/lib/auth/lockout.ts')
    expect(rule).toContain(`export const MAX_ACCOUNT_FAILURES = ${TRIES}`)
    expect(rule).toContain('const LOCK_BASE_MS = 60_000'); expect(rule).toContain('const LOCK_MAX_MS = 60 * 60_000')
    expect([1, 4, 5, 6, 7, 20].map(waitMinutes)).toEqual([0, 0, 1, 2, 4, 60])
    let tries = afterWrong(undefined, 0)
    for (let i = 0; i < 4; i++) tries = afterWrong(tries, 0)
    expect(tries).toEqual({ wrong: 5, until: 60_000 })
    expect(afterWrong(tries, 30_000)).toBe(tries) // the door is closed: the server does not count either
    expect(afterWrong(tries, 60_001).wrong).toBe(6)
    // The page says nothing that only a real account would make true.
    expect(file('../login/SignIn.tsx')).not.toMatch(/triesLeft|data\.error/)
  })
  it('password managers find their fields', () => {
    expect(file('../login/SignIn.tsx')).toMatch(/name="email" autoComplete="username"/); expect(file('../login/SignIn.tsx')).toMatch(/name="password" autoComplete="current-password"/)
    for (const page of ['../reset-password/NewPassword.tsx', '../accept-workspace-invite/Invitation.tsx']) { expect(file(page)).toMatch(/autoComplete="new-password"/); expect(file(page)).toMatch(/name="username" autoComplete="username"/) }
  })
})

describe('a new password', () => {
  it('🔴 without mail the page says so, and never that a link is on the way', () => {
    const page = file('../forgot-password/Forgot.tsx')
    expect(page).toMatch(/if \(mails === false\) \{ setSentTo\(null\); setState\('noMail'\); return \}/)
    expect(page.indexOf('mails === false')).toBeLessThan(page.indexOf('setSentTo(email)'))
    expect(file('../../../../api/src/routes/auth.routes.ts')).toContain('return { ok: true, mails }')
  })
  it('the address kept on this device is used only when it is the one of the link', () => {
    expect(fits('Marco@Shop.example', 'm•••@shop.example')).toBe(true)
    expect(fits('marco@other.example', 'm•••@shop.example')).toBe(false); expect(fits('paola@shop.example', 'm•••@shop.example')).toBe(false); expect(fits('', 'm•••@shop.example')).toBe(false)
  })
  it('🔴 the page never gets a full address from the server', () => {
    expect(file('../reset-password/NewPassword.tsx')).not.toMatch(/\{ email: string \}/)
  })
})

describe('a closed page', () => {
  it('names the page and the right from the lists the menu and the server read', () => {
    expect(pageName('/fulfillment/replenishment/purchase-orders?x=1', 'en')).toBe('Purchase orders')
    expect(pageName('/fulfillment/stock/lots', 'it')).toBe('Magazzino')
    expect(pageName('/somewhere', 'en')).toBeNull(); expect(pageName(null, 'en')).toBeNull()
    expect(rightOf('/fulfillment/stock')).toBe('pages.fulfillment'); expect(rightOf('/settings/team')).toBe('users.manage'); expect(rightOf(null)).toBeNull()
  })
  it('every right that can be asked for has words, in both languages', () => {
    const server = file('../../../../api/src/services/team/right-requests.service.ts')
    const asked = server.slice(server.indexOf('export const ASKABLE'), server.indexOf('const isAskable'))
    const rights = file('../../../../../packages/shared/permissions.ts')
    const keys = [...asked.matchAll(/\b([PF])\.(\w+)/g)].map(([, , name]) => new RegExp(`\\b${name}: '([^']+)'`).exec(rights)?.[1])
    expect(keys.length).toBeGreaterThan(20)
    for (const key of keys) { expect(rightWords(key!, 'en'), key).toBeTruthy(); expect(rightWords(key!, 'it'), key).toBeTruthy() }
  })
  it('leads on to a page the person may open; Today is open to everybody', () => {
    expect(firstPage(['pages.fulfillment', 'outbound.manage'])).toBe('/fulfillment/outbound'); expect(firstPage(['pages.fulfillment', 'pages.orders']), 'who may not ship is not sent to the ship queue').toBe('/orders'); expect(firstPage(['pages.orders', 'pages.products'])).toBe('/orders'); expect(firstPage([])).toBe('/'); expect(firstPage(['*'])).toBe('/fulfillment/outbound')
  })
})

describe('a page that was open while a new version went live', () => {
  it('🔴 knows the words of the browsers for a part that is not there any more, and no other fault', () => {
    for (const message of ['Failed to load chunk /_next/static/chunks/1jc2mie7uzdji.js from module 964893', 'Loading chunk 123 failed.', 'Loading CSS chunk 9 failed.', 'Failed to fetch dynamically imported module: https://x.test/a.js', 'Importing a module script failed.']) expect(partIsGone({ message }), message).toBe(true)
    expect(partIsGone({ name: 'ChunkLoadError', message: '' })).toBe(true)
    for (const message of ['Failed to fetch', "Cannot read properties of undefined (reading 'length')", 'The chunk of text is too long']) expect(partIsGone({ message }), message).toBe(false)
  })
  it('🔴 loads itself again once a minute at most, and never where that cannot be noted', () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) } })
    const at = Date.UTC(2026, 11, 29, 15)
    expect([mayLoadAgain(at), mayLoadAgain(at + 5_000), mayLoadAgain(at + 59_000), mayLoadAgain(at + 61_000)]).toEqual([true, false, false, true])
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('private window') }, setItem: () => undefined })
    expect(mayLoadAgain(at + 200_000)).toBe(false)
    vi.unstubAllGlobals()
  })
})

describe('🔴 what a page outside may never do', () => {
  it('reading records nothing: no page answers for the buyer while it is drawn', () => {
    for (const page of ['../r/[token]/positive/page.tsx', '../r/[token]/negative/page.tsx', '../r/[token]/readAnswerPage.ts']) expect(file(page), page).not.toMatch(/method:|sayHappy|sayUnhappy|\/positive`|\/negative`/)
    // In the page itself only a press calls it.
    const thanks = file('../r/[token]/positive/Thanks.tsx')
    expect(thanks).not.toMatch(/useEffect/)
    expect([...thanks.matchAll(/sayHappy\(token\)/g)]).toHaveLength(2)
  })
  it('happy or not, the link to a public review is the same one, from one read', () => {
    for (const page of ['../r/[token]/positive/Thanks.tsx', '../r/[token]/negative/WentWrong.tsx']) expect(file(page), page).toMatch(/page\.reviewUrl/)
  })
  it('names nobody when the business is not known, and shows no way into our app', () => {
    const draw = (who: Parameters<typeof OutsideFrame>[0]['who']) => renderToStaticMarkup(createElement(OutsideFrame<'en'>, { who, lang: 'en', langs: ['en'], onLang: () => {}, title: 'Hello', ask: { words: 'Any question?', button: 'Write to us' } }))
    expect(draw(null)).not.toMatch(/mailto:|Nexus|Any question/)
    expect(draw({ name: 'Shop One', email: 'help@shop-one.example' })).toMatch(/<b>Shop One<\/b>[\s\S]*mailto:help@shop-one\.example/)
    expect(draw({ name: 'Shop One', email: 'help@shop-one.example' })).not.toMatch(/Nexus|<nav|href="\//)
  })
  it('no buyer\'s page reads a session or speaks of Nexus', () => {
    const walk = (dir: string): string[] => readdirSync(join(__dirname, dir)).flatMap((name) => (statSync(join(__dirname, dir, name)).isDirectory() ? walk(`${dir}/${name}`) : [`${dir}/${name}`]))
    for (const path of ['../track', '../r', '../unsubscribed'].flatMap(walk)) expect(file(path), path).not.toMatch(/useAuth|Nexus'|>Nexus|teamWords/)
  })
})
