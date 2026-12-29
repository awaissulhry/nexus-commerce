import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNDO_KEEP_MORE_MS, UNDO_KEEP_REQUESTS } from '@nexus/factory-domain/portal/notifications/undo-keep'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { createApiClient } from '../api/client'
import { rememberAct, takeActs } from '../api/recent-acts'
import { keyWords } from '../keys/model'
import { ALL_MS, endsIn, goesOn, stands, starts } from './clock'
import { sayHere } from './keep'
import { giveBack, isReachKey, reachUndo } from './reach'
import { runSeconds } from './seconds'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the seconds of the message with Undo', () => {
  it('go by themselves, stand while a person is at it, and go on with what is left', () => {
    let clock = starts(10_000, 0)
    expect(endsIn(clock, 4_000)).toBe(6_000)
    clock = stands(clock, 4_000)
    expect(endsIn(clock, 30_000)).toBe(ALL_MS - 30_000)
    clock = goesOn(clock, 30_000)
    expect(endsIn(clock, 30_000)).toBe(6_000)
    expect(endsIn(clock, 36_000)).toBe(0)
    // Said twice, nothing is counted twice.
    expect(stands(stands(clock, 31_000), 35_000).left).toBe(5_000)
    expect(goesOn(clock, 33_000)).toBe(clock)
  })

  it('never longer than the server waits, whoever is at it: a mouse that was left there holds nothing for ever', () => {
    expect(ALL_MS).toBeLessThan(UNDO_NOTICE_WAIT_MS + UNDO_KEEP_MORE_MS)
    const clock = stands(starts(10_000, 0), 9_000)
    expect(endsIn(clock, ALL_MS)).toBe(0)
    // One that stands longer by itself has a rule of its own on the server, and never stands longer than that.
    expect(endsIn(stands(starts(120_000, 0), 1_000), 0)).toBe(120_000)
  })
})

describe('the page says which acts the message stands for', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('by the numbers of its own good writes since the message before, never of a read, a refusal or the asking itself', async () => {
    const answers: Record<string, Response> = {}
    const answer = (status: number, id: string) => new Response('{}', { status, headers: { 'x-request-id': id } })
    const api = createApiClient({ baseUrl: '/api', rememberAddresses: true, fetch: (async (url: RequestInfo | URL) => answers[String(url)]!) as typeof fetch })
    takeActs()
    answers['/api/orders/1/confirm'] = answer(200, 'request-1')
    answers['/api/orders/1'] = answer(200, 'request-2')
    answers['/api/orders/2/confirm'] = answer(409, 'request-3')
    answers['/api/shell/undo-keep'] = answer(200, 'request-4')
    await api.post('/orders/1/confirm')
    await api.get('/orders/1')
    await api.post('/orders/2/confirm').catch(() => undefined)
    await api.post('/shell/undo-keep', { body: {} })
    expect(takeActs()).toEqual(['request-1'])
    expect(takeActs()).toEqual([])
    // An act of long ago is no act of this message.
    rememberAct('request-old', 0)
    expect(takeActs(61_000)).toEqual([])
  })

  it('no number, or no yes of the server: nothing waits, and the seconds go on', async () => {
    expect(await sayHere([], true)).toBe(false)
    vi.stubGlobal('fetch', async () => new Response('{"error":{"code":"not_ready","message":"x"}}', { status: 503 }))
    expect(await sayHere(['request-1'], true)).toBe(false)
    // The server keeps none of them (not this person's, or gone already): that is no yes.
    vi.stubGlobal('fetch', async () => Response.json({ here: false }))
    expect(await sayHere(['request-1'], true)).toBe(false)
    vi.stubGlobal('fetch', async () => Response.json({ here: true }))
    expect(await sayHere(['request-1'], true)).toBe(true)
    // More than it takes: nothing is said, or the button would lie of the rest.
    const many = Array.from({ length: UNDO_KEEP_REQUESTS + 5 }, (_, index) => `request-${index}`)
    for (const id of many) rememberAct(id)
    const taken = takeActs()
    expect(taken.length).toBeGreaterThan(UNDO_KEEP_REQUESTS)
    expect(await sayHere(taken, true)).toBe(false)
    expect(await sayHere(many.slice(0, UNDO_KEEP_REQUESTS), true)).toBe(true)
  })
})

describe('the server is asked once, and the seconds go on until it says yes', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  /** One message of ten seconds; `answers` after `slow` ms. When it went, and what was said to the server. */
  const message = (slow: number, answers = true) => {
    const from = performance.now()
    const said: boolean[] = []
    let went: number | null = null
    const seconds = runSeconds({
      ms: 10_000,
      onHere: (here) => {
        said.push(here)
        return new Promise((resolve) => setTimeout(() => resolve(answers), slow))
      },
      onTime: () => {
        went = performance.now() - from
        seconds.end()
      },
    })
    return { seconds, said, went: () => went, goes: (ms: number) => vi.advanceTimersByTimeAsync(ms) }
  }

  it('nobody at it: ten seconds, and nothing is asked', async () => {
    const one = message(50)
    await one.goes(9_999)
    expect(one.went()).toBeNull()
    await one.goes(1)
    expect([one.went(), one.said]).toEqual([10_000, []])
  })

  it('at it for eight seconds: they are given back whole, also those of the way to the server', async () => {
    const one = message(700)
    await one.goes(3_000)
    one.seconds.at(true)
    await one.goes(8_000)
    one.seconds.at(false)
    await one.goes(60_000)
    expect(one.went()).toBe(18_000)
    // Asked once, told at the end, however often the person comes.
    expect(one.said).toEqual([true, false])
  })

  it('came and left while the server was asked: only the time at it is given back', async () => {
    const one = message(4_000)
    one.seconds.at(true)
    await one.goes(1_000)
    one.seconds.at(false)
    await one.goes(1_000)
    one.seconds.at(true)
    await one.goes(500)
    one.seconds.at(false)
    await one.goes(60_000)
    expect(one.went()).toBe(11_500)
  })

  it('a no, or no answer in time: ten seconds as ever; a yes that comes after the end holds nothing', async () => {
    const no = message(200, false)
    no.seconds.at(true)
    await no.goes(60_000)
    expect([no.went(), no.said]).toEqual([10_000, [true]])
    const late = message(12_000)
    late.seconds.at(true)
    await late.goes(60_000)
    expect([late.went(), late.said]).toEqual([10_000, [true, false]])
  })

  it('left there: the last moment, and the server is told', async () => {
    const one = message(50)
    one.seconds.at(true)
    await one.goes(120_000)
    expect([one.went(), one.said]).toEqual([ALL_MS, [true, false]])
  })

  it('a mouse that only lies where the message appears is nobody', () => {
    const use = read('./view/use-seconds.ts')
    expect(use).toContain("document.addEventListener('pointermove', move)")
    expect(use).not.toContain('pointerover')
  })
})

describe('one key brings the keyboard to the message', () => {
  const key = (over: Partial<KeyboardEvent> = {}) => ({ code: 'KeyZ', key: 'z', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...over })
  it('⌥ Z, and nothing that types a letter or that the browser has', () => {
    expect(isReachKey(key())).toBe(true)
    for (const over of [{ altKey: false }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { code: 'KeyU', key: 'u' }, { key: 'ż' }, { key: 'Dead' }]) expect(isReachKey(key(over)), JSON.stringify(over)).toBe(false)
    // The key with Z on a German and a French keyboard; and the one with Y where ours has Z.
    expect(isReachKey(key({ code: 'KeyY' }))).toBe(true)
    expect(isReachKey(key({ code: 'KeyW', key: 'Z' }))).toBe(true)
    expect(isReachKey(key({ key: 'y' }))).toBe(false)
    // What a Mac writes with it: a sign, never a letter of a name.
    for (const sign of ['Ω', 'Z', '«', '∑']) expect(isReachKey(key({ key: sign })), sign).toBe(true)
    expect(keyWords('⌥', false)).toBe('Alt')
    expect(keyWords('⌥', true)).toBe('⌥')
  })

  it('goes to the newest message, and back to where it came from; a place that is gone: the page itself', () => {
    const focused: string[] = []
    const made = (name: string, over: object = {}) => ({ name, isConnected: true, closest: () => null, focus: () => focused.push(name), ...over }) as unknown as HTMLElement
    const field = made('field')
    const boxOf = (name: string) => ({ getClientRects: () => [{}], closest: () => null, querySelectorAll: () => [made(name)] })
    const page = { activeElement: field, body: {}, querySelectorAll: () => [boxOf('older'), boxOf('newest')], getElementById: () => made('page') } as unknown as { activeElement: unknown }
    expect(reachUndo(page as unknown as Document)).toBe(true)
    page.activeElement = { closest: () => ({}) }
    giveBack(page as unknown as Document)
    expect(focused).toEqual(['newest', 'field'])
    giveBack(page as unknown as Document)
    expect(focused.at(-1)).toBe('page')
    // Somebody who went on meanwhile stays where they are.
    page.activeElement = made('elsewhere')
    giveBack(page as unknown as Document)
    expect(focused).toHaveLength(3)
    expect(reachUndo({ querySelectorAll: () => [] } as unknown as Document)).toBe(false)
  })

  it('every shell has it, and the keys of the lists and of the portal say so', () => {
    expect(read('./place.tsx')).toContain('useEffect(() => watchReach(), [])')
    expect(read('../../list-frame/model.ts')).toContain("{ keys: ['⌥', 'Z'], does: 'keys.undo' }")
    expect(read('../../portal/shell/PortalShell.tsx')).toContain("{ keys: ['⌥', 'Z'], words: t('keys.undo') }")
  })
})
