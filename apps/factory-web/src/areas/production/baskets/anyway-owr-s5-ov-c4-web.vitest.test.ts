import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { overrideOf, overrideWarningsOf, reasonReady } from '../../../lib/window-shell/override'
import { giveBasket, moveBasket, type MoveBody } from './api'
import { route } from './fixtures'
import { basketAnywayWords, BASKETS_NAMESPACE, moveRow, moveTargets } from './model'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C42, C45; P/office.js:173-179 the basket window — Move it to … Ready
 * to ship, Give it to; main's yes of 2026-12-04, Q2: the window's Give is today's, BasketWindowHost) — the office basket window on the
 * override kit: for who holds production.baskets.route, Ready to ship is no longer held before the last report; the API's 409
 * `override/PACK_FIRST` opens "Do it anyway…" ("Ready to ship anyway"); a give held by a skill (`override/NOT_QUALIFIED`) the same
 * ("Give it to ‹person›"). Its act closes the window first and sends the SAME act (same body, same client id / key) with `override`.
 * Cancel sends nothing. A move-only reader waits as before. Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const t = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, [BASKETS_NAMESPACE])[BASKETS_NAMESPACE]!)
const words = (locale: 'en' | 'it', key: string) => CATALOGUE[locale][BASKETS_NAMESPACE]![key]!
const EVENT = '0192f1a2-7b3c-7d4e-8f50-0000000c4202'
const KEY = '0192f1a2-7b3c-7d4e-8f50-0000000c4502'

const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))

function office(answers: readonly unknown[]) {
  const writes: { path: string; body: unknown; key: string | undefined }[] = []
  let next = 0
  const request = async <T,>(_method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    writes.push({ path, body: options.body, key: options.idempotencyKey })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, writes }
}

// The made-up basket at Cutting; Packing (the last step) not reported yet.
const ROUTE = route
const BODY: MoveBody = { bundleIds: ['bnd-0431'], toOperationId: null, kind: 'FORWARD' }

describe('owr-s5-ov-c4-web (C42) — Move it to … Ready to ship', () => {
  it('the route right: Ready to ship is offered before the last report (the API asks the reason)', () => {
    expect(moveTargets(ROUTE, 'op-cut', { passPackFirst: true }).at(-1)).toMatchObject({ operationId: null, held: null })
    expect(moveRow(ROUTE, 'op-cut', { passPackFirst: true }).at(-1)).toMatchObject({ here: false, target: { operationId: null, held: null } })
  })

  it('a move-only reader (no route right): held with "Pack it first" as before', () => {
    expect(moveTargets(ROUTE, 'op-cut').at(-1)).toMatchObject({ operationId: null, held: 'PACK_FIRST' })
    expect(moveTargets(ROUTE, 'op-cut', { passPackFirst: false }).at(-1)).toMatchObject({ held: 'PACK_FIRST' })
  })

  it('the window passes the route right (`can.back`, production.baskets.route) to the row', () => {
    expect(read('./view/BasketWindow.tsx')).toContain('const row = moveRow(steps, place, { passPackFirst: model.can.back })')
    expect(read('./BasketWindowHost.tsx')).toContain("back: perms.includes('production.baskets.route'),")
  })
})

describe('owr-s5-ov-c4-web (C42, C45) — the window\'s lines', () => {
  it('the page\'s own words for Pack it first and a skill hold (en, it); any other code keeps the API\'s', () => {
    for (const locale of ['en', 'it'] as const) {
      const lines = basketAnywayWords(overrideWarningsOf(passable(['PACK_FIRST', 'NOT_QUALIFIED', 'SOMETHING_NEW']))!, t(locale))
      expect(lines).toEqual([
        { code: 'PACK_FIRST', words: words(locale, 'window.packFirst') },
        { code: 'NOT_QUALIFIED', words: words(locale, 'window.notQualified') },
        { code: 'SOMETHING_NEW', words: "The API's words for SOMETHING_NEW." },
      ])
    }
  })

  it('a hard stop or a refusal opens nothing (the notice of today)', () => {
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NOT_AUTHORISED', message: 'x' }]))).toBeNull()
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'check/PACK_FIRST', message: 'x' }]))).toBeNull()
  })

  it('the act\'s words: "Ready to ship anyway", "Give it to ‹person›" (en, it)', () => {
    expect(words('en', 'window.readyAnyway')).toBe('Ready to ship anyway')
    expect(words('it', 'window.readyAnyway')).toBe('Pronto da spedire comunque')
    expect(t('en')('window.giveAnyway', { person: 'Petra Demo' })).toBe('Give it to Petra Demo')
    expect(t('it')('window.giveAnyway', { person: 'Petra Demo' })).toBe('Dallo a Petra Demo')
  })
})

describe('owr-s5-ov-c4-web (C42, C45) — the same act again, the same id', () => {
  it('TYPE the reason, THEN Ready to ship anyway: the SAME move under the SAME client id, with the typed words', async () => {
    const desk = office([passable(['PACK_FIRST']), { groupId: 'grp-1', moved: 1 }])
    const first = await moveBasket(desk.api, BODY, { clientEventId: EVENT }).catch((error: unknown) => error)
    const warnings = overrideWarningsOf(first)!
    const typed = '  The customer collects it at the door today  '
    expect(reasonReady(typed)).toBe(true)
    await moveBasket(desk.api, BODY, { clientEventId: EVENT, override: overrideOf(warnings, typed) })
    expect(desk.writes).toEqual([
      { path: '/production/baskets/move', body: { ...BODY, clientEventId: EVENT }, key: EVENT },
      { path: '/production/baskets/move', body: { ...BODY, clientEventId: EVENT, override: { reason: 'The customer collects it at the door today', codes: ['PACK_FIRST'] } }, key: EVENT },
    ])
  })

  it('a reason under 3 characters holds the act', () => {
    expect(reasonReady(' ok ')).toBe(false)
  })

  it('TYPE the reason, THEN Give it to: the SAME give under the SAME key, with the typed words', async () => {
    const desk = office([passable(['NOT_QUALIFIED']), { assignment: { id: 'asg-1' } }])
    const first = await giveBasket(desk.api, 'wrk-petra', 'bnd-0431', { key: KEY }).catch((error: unknown) => error)
    await giveBasket(desk.api, 'wrk-petra', 'bnd-0431', { key: KEY, override: overrideOf(overrideWarningsOf(first)!, 'Covering cutting today') })
    expect(desk.writes).toEqual([
      { path: '/production/dispatch/assignments', body: { workerId: 'wrk-petra', bundleIds: ['bnd-0431'] }, key: KEY },
      { path: '/production/dispatch/assignments', body: { workerId: 'wrk-petra', bundleIds: ['bnd-0431'], override: { reason: 'Covering cutting today', codes: ['NOT_QUALIFIED'] } }, key: KEY },
    ])
  })
})

describe('owr-s5-ov-c4-web (C42, C45) — the host (pins)', () => {
  const host = read('./BasketWindowHost.tsx')

  it('a passable refusal of the move or the give opens the window (any other: the notice of today)', () => {
    expect(host).toContain('const warnings = held ? overrideWarningsOf(error) : null\n      if (held && warnings) setAnyway(held(basketAnywayWords(warnings, t)))\n      else setProblem(refusalWords(error, t(\'window.failed\')))')
    expect(host).toContain("(warnings) => ({ act: 'move', body, clientEventId, warnings })")
    expect(host).toContain("(warnings) => ({ act: 'give', workerId, key, warnings })")
    expect(host).toContain('onGive: (workerId) => give(workerId),')
  })

  it('the window closes FIRST, then the same act goes again with the override; Cancel only closes it', () => {
    const send = host.slice(host.indexOf('  const sendAnyway = '), host.indexOf('  const perms = '))
    expect(send).toContain('    setAnyway(null)\n    if (held.act === \'move\') void run(() => sendMove(held.body, { clientEventId: held.clientEventId, override }), t(\'window.moved\'))')
    expect(send).toContain("else void run(() => giveBasket(api, held.workerId, card.bundleId, { key: held.key, override }), t('window.given'))")
    expect(host).toContain('onClose={() => setAnyway(null)}')
  })
})
