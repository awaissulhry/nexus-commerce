import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { signIn, type CrewView } from '../api'
import { signedInFrame } from '../frame/fixtures'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { floorOverrideReason } from '../tasks/shared/view/FloorDoItAnyway'
import { crewAddHeld, crewAnywayOf } from './crew-anyway'
import { CrewStrip } from './view/CrewStrip'
import { SignInView, type SignInViewModel } from './view/SignInView'

/**
 * owr-s5-ov-c3b-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C23; build/notes/owr-s5-ov-c3b-web-design.md, main's yes of
 * 2026-12-04) — the crew on a station tablet holds the site's crew size; a full crew is the override kit's CREW_FULL. The team leader's
 * Add a person no longer waits: the join's 409 `override/CREW_FULL` opens BASE's floor "Do it anyway…" in the floor's own words, and its
 * Add a person sends the SAME join (badge or name, PIN) again with `override`. Anyone else waits, in words that name the way. The join's
 * credentials live in ONE ref, cleared on every way out (main's Q2). Made-up data. (No DOM here: the "click" is the window's own reason
 * rule — floorOverrideReason — then the one send, signIn(…, 'crew-join', override).)
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', FLOOR_NAMESPACES) }, element)))
const words = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, '&')

const SERVER = "The crew is full (5, the site's crew size): add one more person with a reason?"
const stop = (...paths: string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, paths.map((path) => ({ path, message: SERVER })))

const member = (n: number, active = false): CrewView['members'][number] => ({ workerId: `0192f1a2-7b3c-7d4e-8f50-0000000c0${String(n).padStart(3, '0')}`, displayName: `Demo Person ${n}`, locale: 'it', active, joinedAt: '2026-12-04T06:00:00.000Z', look: { icon: 'user', tone: 'neutral' } })
const crewOf = (count: number, max: number): CrewView => ({ id: '0192f1a2-7b3c-7d4e-8f50-0000000c0999', startedAt: '2026-12-04T06:00:00.000Z', max, members: Array.from({ length: count }, (_, at) => member(at + 1, at === 0)) })

const JOIN: SignInViewModel = { frame: signedInFrame('signIn.crew.frameTitle'), step: { kind: 'badge' }, badgeOnly: true, roster: [], crewStep: 'join' }

/** A made-up office: it records each write (path, body, key) and answers it in turn (an Error is thrown). */
function office(...answers: unknown[]) {
  const writes: { path: string; body: Record<string, unknown> }[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    writes.push({ path, body: options.body as Record<string, unknown> })
    const value = answers.shift()
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => Promise.reject(new Error('no files here')) }
  return { api, writes }
}
const SIGNED_IN = {
  status: 'signed_in',
  worker: { id: '0192f1a2-7b3c-7d4e-8f50-0000000c0005', displayName: 'Demo Person 5', locale: 'it' },
  session: { startedAt: '2026-12-04T08:00:00.000Z', idleExpiresAt: '2026-12-04T08:10:00.000Z', endsAt: '2026-12-04T14:00:00.000Z', idleMinutes: 10, stepUpUntil: null },
  pinMustChange: false,
  notice: { noticeId: null, label: null, acknowledged: true, due: false, blocksScans: false },
}

describe('owr-s5-ov-c3b-web (C23) — who waits on a full crew', () => {
  it('Add a person waits at the site\'s size for anyone but a team leader; a team leader never waits', () => {
    expect(crewAddHeld(crewOf(4, 4), false)).toBe(4)
    expect(crewAddHeld(crewOf(5, 5), false)).toBe(5)
    expect(crewAddHeld(crewOf(4, 4), true)).toBeNull()
    expect(crewAddHeld(crewOf(6, 4), true)).toBeNull()
    expect(crewAddHeld(crewOf(3, 4), false)).toBeNull()
    expect(crewAddHeld(null, false)).toBeNull()
    expect(crewAddHeld(undefined, true)).toBeNull()
  })

  it('the strip says the site\'s number and the way to a person who waits; a team leader reads no hold', () => {
    const held = words(draw(createElement(CrewStrip, { crew: crewOf(5, 5), signedIn: true })))
    expect(held).toContain('5 people at most on one tablet: a team leader adds one more.')
    const lead = words(draw(createElement(CrewStrip, { crew: crewOf(5, 5), signedIn: true, lead: true })))
    expect(lead).not.toContain('at most on one tablet')
    expect(lead).toContain('Add a person')
    expect(words(draw(createElement(CrewStrip, { crew: crewOf(5, 5), signedIn: true }), 'it'))).toContain('Al massimo 5 persone su un tablet: un capo squadra ne aggiunge un\'altra.')
  })

  it('the menu and the strip read ONE rule (FloorApp → crewAddHeld with the person\'s floor.lead; the frame hands it to the strip)', () => {
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain("crewLead: Boolean(me?.permissions.includes('floor.lead')),")
    expect(app).toContain("full: crewAddHeld(me.crew, me.permissions.includes('floor.lead'))")
    const frame = readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')
    expect(frame).toContain('lead={Boolean(frame.crewLead)}')
  })
})

describe('owr-s5-ov-c3b-web (C23) — which refusal opens the window', () => {
  it('only a 409 whose every issue is override/CREW_FULL; a hard stop, another tablet\'s crew or another code stay the refusal', () => {
    expect(crewAnywayOf(stop('override/CREW_FULL'))).toEqual([{ code: 'CREW_FULL', words: SERVER }])
    expect(crewAnywayOf(stop('check/CREW_FULL'))).toBeNull()
    expect(crewAnywayOf(stop('override/CREW_FULL', 'check/CREW_FULL'))).toBeNull()
    expect(crewAnywayOf(stop('override/OTHER_RUNNING'))).toBeNull()
    expect(crewAnywayOf(new ApiError('conflict', 409, 'conflict', 'You are signed in on the crew of another tablet: sign out there first.', null, []))).toBeNull()
    expect(crewAnywayOf(new Error('network'))).toBeNull()
  })

  it('the window draws in the floor\'s words (en, it, ur), its act Add a person — never the server\'s English', () => {
    const open = { ...JOIN, anyway: { warnings: [{ code: 'CREW_FULL', words: SERVER }] } }
    const en = words(draw(createElement(SignInView, { model: open })))
    expect(en).toContain('data-window="open"')
    expect(en).toContain('Do it anyway?')
    expect(en).toContain(CATALOGUE.en.floor!['anyway.CREW_FULL']!)
    expect(en).toContain('Add a person')
    expect(en).not.toContain(SERVER)
    const it = words(draw(createElement(SignInView, { model: open }), 'it'))
    expect(it).toContain(CATALOGUE.it.floor!['anyway.CREW_FULL']!)
    expect(it).toContain('Aggiungi persona')
    const ur = words(drawUrdu(createElement(SignInView, { model: open })))
    expect(ur).toContain(URDU.floor!['anyway.CREW_FULL']!)
    expect(ur).toContain(URDU.floor!['crew.add']!)
    expect(draw(createElement(SignInView, { model: JOIN }))).not.toContain('data-window="open"')
  })
})

describe('owr-s5-ov-c3b-web (C23) — the same join again with the reason', () => {
  it('a badge: the 409 brings the window; Add a person sends the SAME credentials + override to /floor/crew/join', async () => {
    const { api, writes } = office(stop('override/CREW_FULL'), SIGNED_IN)
    const credentials = { badgeCode: 'BDG-DEMO-0042' }
    const first = await signIn(api, credentials, 'crew-join')
    expect(first.ok).toBe(false)
    const warnings = first.ok ? null : crewAnywayOf(first.error)
    expect(warnings?.map((warning) => warning.code)).toEqual(['CREW_FULL'])
    const override = { reason: floorOverrideReason('COVERING_LINE', '')!, codes: warnings!.map((warning) => warning.code) }
    const again = await signIn(api, credentials, 'crew-join', override)
    expect(again.ok).toBe(true)
    expect(writes).toEqual([
      { path: '/floor/crew/join', body: credentials },
      { path: '/floor/crew/join', body: { ...credentials, override } },
    ])
  })

  it('a name and PIN site: the same name and PIN go again; a reason TYPED under Other, then Add a person, carries the typed words', async () => {
    const { api, writes } = office(stop('override/CREW_FULL'), SIGNED_IN)
    const credentials = { workerId: '0192f1a2-7b3c-7d4e-8f50-0000000c0005', pin: '4826' }
    await signIn(api, credentials, 'crew-join')
    expect(floorOverrideReason('OTHER', 'ab')).toBeNull()
    const reason = floorOverrideReason('OTHER', 'Rush order: one more pair of hands')
    expect(reason).toContain('Rush order: one more pair of hands')
    await signIn(api, credentials, 'crew-join', { reason: reason!, codes: ['CREW_FULL'] })
    expect(writes[1]).toEqual({ path: '/floor/crew/join', body: { ...credentials, override: { reason, codes: ['CREW_FULL'] } } })
    // Every other route sends what it sent before (no override).
    await signIn(office(SIGNED_IN).api, credentials, 'sign-in')
    const plain = office(SIGNED_IN)
    await signIn(plain.api, credentials, 'crew-switch')
    expect(plain.writes[0]!.body).toEqual(credentials)
  })

  it('the screen: the credentials wait in ONE ref, cleared on every way out (Cancel, after the send, the step going, unmount); never in state', () => {
    const screen = readFileSync(new URL('./SignIn.tsx', import.meta.url), 'utf8')
    expect(screen).toContain('const heldJoin = useRef<Credentials | null>(null)')
    expect(screen).toContain('const [anyway, setAnyway] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly busy: boolean } | null>(null)')
    // Kept only from a crew join's override/CREW_FULL, online.
    expect(screen).toContain("const warnings = route === 'crew-join' && store.online ? crewAnywayOf(answer.error) : null")
    expect(screen).toContain('heldJoin.current = credentials')
    // Cancel / Esc / any close of the window: dropped, nothing sent.
    expect(screen).toContain("case 'crewAnywayClose':\n        return anyway?.busy ? undefined : dropJoin()")
    expect(screen).toContain('const dropJoin = () => {\n    heldJoin.current = null')
    // After the send, ok or not.
    expect(screen).toContain("const answer = await signIn(store.api, credentials, 'crew-join', override)\n    heldJoin.current = null")
    // The step goes (sign-out, the session's end, Back: `adding` false) and a new crew step.
    expect(screen).toContain('if (adding) return\n    heldJoin.current = null')
    expect(screen).toContain("if (!crewStep) return\n    heldJoin.current = null")
    // Unmount.
    expect(screen).toContain('() => () => {\n      heldJoin.current = null\n    }')
    // Offline: dropped too.
    expect(screen).toContain('if (!store.online) {\n      dropJoin()')
    // Never storage, the queue or a log.
    expect(screen).not.toMatch(/localStorage|sessionStorage|indexedDB|enqueue|console\./)
    // BASE owr-b-66: the window closes FIRST, then the person arrives.
    const join = screen.slice(screen.indexOf('const joinAnyway'))
    expect(join.indexOf('setAnyway(null)')).toBeGreaterThan(-1)
    expect(join.indexOf('setAnyway(null)')).toBeLessThan(join.indexOf('store.crewDone(true)'))
    // While the window is open, Esc is the window's Cancel only and a badge scan is held (an own phone has no step before its PIN).
    expect(screen).toContain("escape: !anyway && !own && (step.kind === 'pin' || step.kind === 'names')")
    expect(readFileSync(new URL('./view/SignInView.tsx', import.meta.url), 'utf8')).toContain('disabled={model.busy || Boolean(model.anyway)}')
  })
})

describe('owr-s5-ov-c3b-web (C23) — the words', () => {
  it('no hard-coded four: the strip says the site\'s {max}, the refusal names the way (en, it, ur)', () => {
    for (const floor of [CATALOGUE.en.floor!, CATALOGUE.it.floor!, URDU.floor!]) {
      expect(floor['signIn.problem.crew']).not.toMatch(/\bfour\b|quattro|چار/i)
      expect(floor['crew.full']).toContain('{max}')
      expect(floor['anyway.CREW_FULL']).toBeTruthy()
    }
    expect(CATALOGUE.en.floor!['signIn.problem.crew']).toContain('a team leader adds one more')
  })
})
