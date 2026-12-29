import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { askedPage, leaveSignIn, noticeOnLoad, stillAsked } from './gate'

/**
 * W1-BGF (the W1 browser stages' repair) — the welcome cards end with a move to Home. On a slow server FloorMoves takes a move back
 * when `/floor/version` does not answer in 1.5 s (the frame says the page opens when the network is back); the gate ran again only
 * on a new address, and the address had not changed: a signed-in worker stayed on the badge screen (the browser golden flow's
 * warehouse worker, on a loaded machine). The gate now runs again when the held move's words go, and tries once more.
 */

const BASE = { noticeDue: false, arriving: false, pendingSwitch: false, crewStep: false, moveHeld: false, arrivalTo: null, landing: '/floor', notice: '/floor/notice' }

describe('the gate on the sign-in page, for a signed-in person', () => {
  it('the notice first; the welcome cards while they run; then where they ended, else the landing', () => {
    expect(leaveSignIn({ ...BASE, noticeDue: true, arriving: true })).toBe('/floor/notice')
    expect(leaveSignIn({ ...BASE, arriving: true })).toBeNull()
    expect(leaveSignIn(BASE)).toBe('/floor')
    expect(leaveSignIn({ ...BASE, arrivalTo: '/floor/operation' })).toBe('/floor/operation')
    expect(leaveSignIn({ ...BASE, landing: '/floor/lineview' })).toBe('/floor/lineview')
  })

  it('a switch or a crew step in progress stays on sign-in', () => {
    expect(leaveSignIn({ ...BASE, pendingSwitch: true, noticeDue: true })).toBeNull()
    expect(leaveSignIn({ ...BASE, crewStep: true })).toBeNull()
  })

  it('a move taken back waits while its words show, then goes again', () => {
    expect(leaveSignIn({ ...BASE, moveHeld: true })).toBeNull()
    expect(leaveSignIn({ ...BASE, moveHeld: false })).toBe('/floor')
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/const next = leaveSignIn\(\{[\s\S]*?moveHeld,[\s\S]*?\}\)\s*if \(next\) router\.replace\(next\)/)
    expect(app).toMatch(/\[load\.status, device, me, pathname, pendingSwitch, crewStep, arriving, moveHeld, router\]\)/)
  })
})

/**
 * owr-s5-n2 (look17b, "seen, not counted" (1): a reload or a typed address right after sign-in opened the home or a basket page without the
 * due worker notice, 6 times) — the gate's look on a page LOAD: a signed-in person with a due notice goes to it from any floor page, once
 * per load; never from the notice itself or sign-in (no loop).
 */
describe('owr-s5-n2 — the due worker notice on a page load, for a signed-in person', () => {
  const LOAD = { noticeDue: true, pathname: '/floor', moveHeld: false, notice: '/floor/notice', signIn: '/floor/sign-in' }

  it('a direct load with a due notice: the notice — the home, a basket page, a task page', () => {
    for (const pathname of ['/floor', '/floor/basket/B-0431', '/floor/operation']) expect(noticeOnLoad({ ...LOAD, pathname }), pathname).toEqual({ to: '/floor/notice', settled: false })
  })

  it('no due notice: the page it loaded, and the load\'s look is over', () => {
    for (const pathname of ['/floor', '/floor/basket/B-0431']) expect(noticeOnLoad({ ...LOAD, noticeDue: false, pathname }), pathname).toEqual({ to: null, settled: true })
  })

  it('never a loop: on the notice itself the look is over (Home unread is not sent back); sign-in keeps its own way out (leaveSignIn)', () => {
    expect(noticeOnLoad({ ...LOAD, pathname: '/floor/notice' })).toEqual({ to: null, settled: true })
    expect(noticeOnLoad({ ...LOAD, pathname: '/floor/sign-in' })).toEqual({ to: null, settled: true })
  })

  it('a move the tablet took back waits while its words show (the look not over), then goes again', () => {
    expect(noticeOnLoad({ ...LOAD, moveHeld: true })).toEqual({ to: null, settled: false })
    expect(noticeOnLoad({ ...LOAD, moveHeld: false })).toEqual({ to: '/floor/notice', settled: false })
  })

  it('the app asks it in the same gate, once per load, after the PIN check and before sign-in\'s own way out', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('const loadLook = useRef(true)')
    expect(app).toMatch(/if \(me\.pinMustChange\) \{[\s\S]*?\}\s*\/\/ owr-s5-n2[\s\S]*?if \(loadLook\.current\) \{\s*const look = noticeOnLoad\(\{ noticeDue: me\.notice\.due, pathname, moveHeld, notice: NOTICE, signIn: SIGN_IN \}\)\s*if \(look\.settled\) loadLook\.current = false\s*if \(look\.to\) \{\s*router\.replace\(look\.to\)\s*return\s*\}\s*\}\s*if \(pathname === SIGN_IN\) \{/)
  })
})

describe('a touched notice opens the page of the accident, and its person was signed out', () => {
  const LOAD = { firstLook: true, ownPhone: true, pathname: '/floor/incident', incident: '/floor/incident' }

  it('the PIN stands before it and does not lose it; ten minutes later the sign-in ends where it always does', () => {
    const asked = askedPage(LOAD, 1_000)
    expect(leaveSignIn({ ...BASE, arrivalTo: stillAsked(asked, 60_000) })).toBe('/floor/incident')
    expect(leaveSignIn({ ...BASE, arrivalTo: stillAsked(asked, 1_000 + 10 * 60_000) })).toBe('/floor')
    expect(stillAsked(null, 0)).toBeNull()
  })

  it('never on a tablet of many, for another page, or for the page its person was on when they were signed out', () => {
    for (const other of [{ ownPhone: false }, { pathname: '/floor/help' }, { firstLook: false }]) expect(askedPage({ ...LOAD, ...other }, 0), JSON.stringify(other)).toBeNull()
  })

  it('the app asks it before it sends anybody to the PIN, and forgets it once they are there', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/if \(!me\) \{\s*const touched = accident\.current === null \? askedPage\([^\n]*TASK_ROUTES\.incident \}, Date\.now\(\)\) : null\s*if \(touched\) \{[^}]*\}\s*if \(pathname !== SIGN_IN/)
    expect(app).toContain('arrivalTo: arrivalTo.current ?? stillAsked(accident.current, Date.now())')
    expect(app).toContain('if (next !== null && next === accident.current?.path) accident.current = null')
  })
})
