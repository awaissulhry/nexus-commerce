import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, RefObject } from 'react'

/**
 * FR-10 (fix round 2026-12-21, R3 #4) — a stored file's sound or film never gets a dead address. The API signs a file's address for
 * 60 seconds; an instruction's video, a plant request's voice note and a chat's voice note were handed the address of the read and went
 * dead after the minute. Now the ONE media rule (StoreMedia.tsx, on StoreImage's useStoreAddress):
 *   - a dead address is never handed to a media element (a fresh one first);
 *   - an element that fails asks a fresh address ONCE (and goes on playing); a second failure is final — the caller's onError hears it;
 *   - "play" on an address that died since it was drawn waits for the fresh one, then plays (one press).
 * Factory-web's vitest is node-only (no DOM library): the REAL parts run on the minimal hook runtime of failed-load.vitest.test.ts.
 * Written, not run (Owner rule: checks at the end).
 */
const runtime = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, pending: [] as Array<() => unknown>, dirty: false }))

vi.mock('react', async (original) => {
  const real = await original<typeof import('react')>()
  const useState = (init: unknown) => {
    const slots = runtime.slots
    const i = runtime.at++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    const set = (next: unknown) => {
      const value = typeof next === 'function' ? (next as (value: unknown) => unknown)(slots[i]) : next
      if (Object.is(value, slots[i])) return
      slots[i] = value
      runtime.dirty = true
    }
    return [slots[i], set]
  }
  const useRef = (init: unknown) => {
    const i = runtime.at++
    if (!(i in runtime.slots)) runtime.slots[i] = { current: init }
    return runtime.slots[i]
  }
  const useEffect = (fn: () => unknown, deps?: unknown[]) => {
    const i = runtime.at++
    const prev = runtime.slots[i] as unknown[] | undefined
    if (!prev || !deps || deps.some((dep, k) => !Object.is(dep, prev[k]))) runtime.pending.push(fn)
    runtime.slots[i] = deps
  }
  const useMemo = (fn: () => unknown, deps: unknown[]) => {
    const i = runtime.at++
    const prev = runtime.slots[i] as { deps: unknown[]; value: unknown } | undefined
    if (!prev || deps.some((dep, k) => !Object.is(dep, prev.deps[k]))) runtime.slots[i] = { deps, value: fn() }
    return (runtime.slots[i] as { value: unknown }).value
  }
  const useCallback = (fn: unknown, deps: unknown[]) => useMemo(() => fn, deps)
  const useContext = (context: { _currentValue: unknown }) => context._currentValue
  const hooks = { useState, useRef, useEffect, useLayoutEffect: useEffect, useMemo, useCallback, useContext }
  return { ...real, ...hooks, default: { ...real, ...hooks } }
})

import { DEAD_MARGIN_MS } from './address'
import { rememberRead, resetStoreAddresses } from './fresh'
import { StoreAudio, StoreVideo, useStoreMedia, type StoreMediaState } from './StoreMedia'
import { linkStale } from '../../floor/chat/view/parts'

type El = ReactElement<Record<string, unknown>>
const parts = new Map<string, unknown[]>()
/** Draw a part on its own slots until it settles (a state set while drawing or by an effect draws it again, as React does). */
const draw = (name: string, run: () => unknown): El => {
  for (let round = 0; round < 10; round += 1) {
    const slots = parts.get(name) ?? []
    parts.set(name, slots)
    runtime.slots = slots
    runtime.at = 0
    runtime.dirty = false
    const out = run() as El
    for (const effect of runtime.pending.splice(0)) effect()
    if (!runtime.dirty) return out
  }
  throw new Error(`${name} never settles`)
}
/** The answers of `freshAddress` (promises) are in. */
const settle = () => new Promise<void>((done) => setTimeout(done, 0))

const NOW = Date.UTC(2026, 11, 21, 15, 0, 0)
const local = (key: string, expiresAt: number, signature: string, type = 'audio/webm') =>
  `/local-files?token=${Buffer.from(JSON.stringify({ m: 'GET', k: key, x: expiresAt, t: type, d: 'inline' })).toString('base64url')}.${signature}`

/** A media element as the rule touches it: paused or playing, pause() and play(). */
const element = (paused = true) => {
  const self = { paused, pause: vi.fn(() => void (self.paused = true)), play: vi.fn(async () => void (self.paused = false)) }
  return self
}
const audio = (props: Record<string, unknown>) => draw('audio', () => StoreAudio(props as Parameters<typeof StoreAudio>[0]))
const video = (props: Record<string, unknown>) => draw('video', () => StoreVideo(props as Parameters<typeof StoreVideo>[0]))
/** The part's ref (React 19: a prop) holds the element the rule plays. */
const attach = (el: El, target: ReturnType<typeof element>) => void ((el.props.ref as { current: unknown }).current = target)

beforeEach(() => {
  parts.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  resetStoreAddresses()
  vi.useRealTimers()
})

describe('FR-10 R3 #4 — a dead address is never handed to a media element', () => {
  it('a voice note drawn after the minute: no address while ONE read answers a fresh one, then the fresh one', async () => {
    const first = local('t/rq/voice-1', NOW + 60_000, 'one')
    const fresh = local('t/rq/voice-1', NOW + 130_000, 'two')
    const again = vi.fn(async () => rememberRead('request-1', { media: [{ src: fresh }] }, again, '/api'))
    rememberRead('request-1', { media: [{ src: first }] }, again, '/api', NOW)

    vi.setSystemTime(NOW + 70_000) // the request's page sat open; the note is drawn (a tab opened) after the minute
    const props = { src: `/api${first}`, controls: true, preload: 'auto', 'aria-label': 'Listen to voice note 1' }
    expect(audio(props).props.src).toBeUndefined()
    await settle()
    const after = audio(props)
    expect(again).toHaveBeenCalledTimes(1)
    expect(after.type).toBe('audio')
    expect(after.props.src).toBe(`/api${fresh}`)
    // the caller's attributes pass through
    expect(after.props).toMatchObject({ controls: true, preload: 'auto', 'aria-label': 'Listen to voice note 1' })
  })

  it('an instruction\'s film the same way (muted, looping, playing by itself); a live address is given as is', async () => {
    const live = local('t/wi/step-2', NOW + 60_000, 'v1', 'video/mp4')
    const drawn = video({ src: `/api${live}`, muted: true, loop: true, autoPlay: true, playsInline: true })
    expect(drawn.type).toBe('video')
    expect(drawn.props).toMatchObject({ src: `/api${live}`, muted: true, loop: true, autoPlay: true, playsInline: true })
    // the local store's bare path is reached through this app's /api; any other address (a blob, a page) as given
    parts.clear()
    expect(video({ src: live }).props.src).toBe(`/api${live}`)
    parts.clear()
    expect(video({ src: 'blob:https://factory.example/1' }).props.src).toBe('blob:https://factory.example/1')
  })
})

describe('FR-10 R3 #4 — "play" on an address that died since it was drawn', () => {
  it('waits for the fresh address, then plays — one press, as the person meant it', async () => {
    const first = local('t/rq/voice-2', NOW + 60_000, 'one')
    const fresh = local('t/rq/voice-2', NOW + 130_000, 'two')
    const again = vi.fn(async () => rememberRead('request-2', { media: [{ src: fresh }] }, again, '/api'))
    rememberRead('request-2', { media: [{ src: first }] }, again, '/api', NOW)
    const props = { src: `/api${first}`, controls: true }
    const drawn = audio(props)
    expect(drawn.props.src).toBe(`/api${first}`)
    const target = element()
    attach(drawn, target)

    vi.setSystemTime(NOW + 300_000) // pressed five minutes later (the element's own controls)
    ;(drawn.props.onPlay as (event: unknown) => void)({ currentTarget: target })
    expect(target.pause).toHaveBeenCalledTimes(1) // never asks the store with the dead address
    expect(audio(props).props.src).toBeUndefined()
    expect(target.play).not.toHaveBeenCalled()
    await settle()
    const after = audio(props)
    expect(again).toHaveBeenCalledTimes(1)
    expect(after.props.src).toBe(`/api${fresh}`)
    expect(target.play).toHaveBeenCalledTimes(1)
  })

  it('a live address: play goes on, nothing is asked, the caller\'s onPlay hears it', () => {
    const live = local('t/rq/voice-3', NOW + 60_000, 'one')
    const again = vi.fn(async () => undefined)
    rememberRead('request-3', { media: [{ src: live }] }, again, '/api', NOW)
    const onPlay = vi.fn()
    const drawn = audio({ src: `/api${live}`, onPlay })
    const target = element(false)
    attach(drawn, target)
    ;(drawn.props.onPlay as (event: unknown) => void)({ currentTarget: target })
    expect(target.pause).not.toHaveBeenCalled()
    expect(onPlay).toHaveBeenCalledTimes(1)
    expect(again).not.toHaveBeenCalled()
    expect(audio({ src: `/api${live}`, onPlay }).props.src).toBe(`/api${live}`)
  })
})

describe('FR-10 R3 #4 — an element that fails anyway (403: a clock set wrong, the address died mid-film)', () => {
  it('asks a fresh address ONCE and goes on playing; a second failure is final and the caller\'s onError hears it', async () => {
    const first = local('t/wi/step-3', NOW + 60_000, 'one', 'video/mp4')
    const fresh = local('t/wi/step-3', NOW + 130_000, 'two', 'video/mp4')
    const again = vi.fn(async () => rememberRead('instruction-1', { steps: [{ src: fresh }] }, again, '/api'))
    rememberRead('instruction-1', { steps: [{ src: first }] }, again, '/api', NOW)
    const onError = vi.fn()
    const props = { src: `/api${first}`, muted: true, loop: true, autoPlay: true, onError }
    const drawn = video(props)
    const target = element(false) // playing
    attach(drawn, target)

    ;(drawn.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(onError).not.toHaveBeenCalled()
    expect(video(props).props.src).toBeUndefined()
    await settle()
    const second = video(props)
    expect(second.props.src).toBe(`/api${fresh}`)
    expect(target.play).toHaveBeenCalledTimes(1) // it was playing: it plays on with the fresh address
    ;(second.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(onError).toHaveBeenCalledTimes(1)
    await settle()
    expect(again).toHaveBeenCalledTimes(1) // never a loop
    expect(video(props).props.src).toBe(`/api${fresh}`)
  })

  it('a paused element that fails gets its fresh address but does not start by itself', async () => {
    const first = local('t/rq/voice-4', NOW + 60_000, 'one')
    const fresh = local('t/rq/voice-4', NOW + 130_000, 'two')
    const again = vi.fn(async () => rememberRead('request-4', { media: [{ src: fresh }] }, again, '/api'))
    rememberRead('request-4', { media: [{ src: first }] }, again, '/api', NOW)
    const drawn = audio({ src: `/api${first}` })
    const target = element(true)
    attach(drawn, target)
    ;(drawn.props.onError as (event: unknown) => void)({ currentTarget: target })
    // React draws the part again after the error's state set (this hook runtime only when asked): the ONE ask starts there.
    expect(audio({ src: `/api${first}` }).props.src).toBeUndefined()
    await settle()
    expect(audio({ src: `/api${first}` }).props.src).toBe(`/api${fresh}`)
    expect(target.play).not.toHaveBeenCalled()
    expect(again).toHaveBeenCalledTimes(1)
  })
})

/** The hook a part with its own play button uses (the chat's VoiceBubble): `play` is its button. */
const hook = (src: string, ref: { current: unknown }) => draw('hook', () => useStoreMedia(src, ref as RefObject<HTMLMediaElement | null>)) as unknown as StoreMediaState

describe('FR-10 review B2 — never a loop when nothing newer comes', () => {
  it('the read answers the same address: ONE ask, the address given back as a plain element had it, played ONCE (FR-10b N10), never asked again', async () => {
    const same = local('t/rq/voice-5', NOW + 60_000, 'one')
    const again = vi.fn(async () => rememberRead('request-5', { media: [{ src: same }] }, again, '/api'))
    rememberRead('request-5', { media: [{ src: same }] }, again, '/api', NOW)
    const props = { src: `/api${same}`, controls: true }
    const drawn = audio(props)
    const target = element()
    attach(drawn, target)

    vi.setSystemTime(NOW + 300_000) // a clock 55 s fast looks the same: every address "dead"
    ;(drawn.props.onPlay as (event: unknown) => void)({ currentTarget: target })
    expect(target.pause).toHaveBeenCalledTimes(1)
    expect(audio(props).props.src).toBeUndefined() // drawn again: the ONE ask starts
    await settle()
    const after = audio(props)
    expect(after.props.src).toBe(`/api${same}`) // the element gets the address, as a plain element had it
    expect(target.play).toHaveBeenCalledTimes(1) // FR-10b (N10): the press is not eaten — played once
    expect(again).toHaveBeenCalledTimes(1)
    ;(after.props.onPlay as (event: unknown) => void)({ currentTarget: target }) // the `play` event of the rule's own play
    await settle()
    expect(target.pause).toHaveBeenCalledTimes(1) // only the first one: never a loop

    // later, paused and pressed again: it plays as a plain element; nothing is paused, nothing asked (trusted)
    const later = audio(props)
    ;(later.props.onPlay as (event: unknown) => void)({ currentTarget: target })
    await settle()
    expect(target.pause).toHaveBeenCalledTimes(1)
    expect(again).toHaveBeenCalledTimes(1)
    expect(target.play).toHaveBeenCalledTimes(1)
    expect(audio(props).props.src).toBe(`/api${same}`)
  })

  it('the part\'s own button (VoiceBubble): one ask, and the FIRST press plays (FR-10b N10); the next press plays with no ask', async () => {
    const same = local('t/th/voice-6', NOW + 60_000, 'one')
    const again = vi.fn(async () => rememberRead('thread-6', { file: { url: same } }, again, '/api'))
    rememberRead('thread-6', { file: { url: same } }, again, '/api', NOW)
    const target = element()
    const ref = { current: target }
    hook(`/api${same}`, ref)
    vi.setSystemTime(NOW + 300_000)
    await hook(`/api${same}`, ref).play(target as unknown as HTMLMediaElement)
    expect(hook(`/api${same}`, ref).url).toBeUndefined()
    await settle()
    const after = hook(`/api${same}`, ref)
    expect(after.url).toBe(`/api${same}`)
    expect(target.play).toHaveBeenCalledTimes(1) // the first press plays (before FR-10b it was eaten)
    await after.play(target as unknown as HTMLMediaElement)
    expect(target.play).toHaveBeenCalledTimes(2) // the next press plays now, no second ask
    await settle()
    expect(again).toHaveBeenCalledTimes(1)
  })

  it('a fresh address a fast clock calls dead: the rule starts it ONCE and its own play is not renewed again', async () => {
    const first = local('t/wi/step-7', NOW + 60_000, 'one', 'video/mp4')
    const fresh = local('t/wi/step-7', NOW + 120_000, 'two', 'video/mp4') // already "dead" by the page's clock below
    const again = vi.fn(async () => rememberRead('instruction-7', { steps: [{ src: fresh }] }, again, '/api'))
    rememberRead('instruction-7', { steps: [{ src: first }] }, again, '/api', NOW)
    const props = { src: `/api${first}`, muted: true, loop: true, autoPlay: true }
    const drawn = video(props)
    const target = element()
    attach(drawn, target)

    vi.setSystemTime(NOW + 300_000)
    ;(drawn.props.onPlay as (event: unknown) => void)({ currentTarget: target }) // its autoplay
    expect(video(props).props.src).toBeUndefined()
    await settle()
    const after = video(props)
    expect(after.props.src).toBe(`/api${fresh}`)
    expect(target.play).toHaveBeenCalledTimes(1)
    ;(after.props.onPlay as (event: unknown) => void)({ currentTarget: target }) // the `play` event of the rule's own play
    await settle()
    expect(target.pause).toHaveBeenCalledTimes(1) // only the first one
    expect(again).toHaveBeenCalledTimes(1)
    expect(video(props).props.src).toBe(`/api${fresh}`)
  })
})

describe('FR-10b (review N10) — nothing newer after a press: played once, never frozen', () => {
  it('an instruction\'s film (no controls) the browser resumes on a dead address: restarts ONCE, its own play not renewed, a later resume asks nothing', async () => {
    const same = local('t/wi/step-10', NOW + 60_000, 'one', 'video/mp4')
    const again = vi.fn(async () => rememberRead('instruction-10', { steps: [{ src: same }] }, again, '/api'))
    rememberRead('instruction-10', { steps: [{ src: same }] }, again, '/api', NOW)
    const props = { src: `/api${same}`, muted: true, loop: true, autoPlay: true }
    const drawn = video(props)
    const target = element()
    attach(drawn, target)

    vi.setSystemTime(NOW + 300_000) // scrolled back into view: the browser resumes the muted film
    ;(drawn.props.onPlay as (event: unknown) => void)({ currentTarget: target })
    expect(target.pause).toHaveBeenCalledTimes(1)
    expect(video(props).props.src).toBeUndefined()
    await settle()
    const after = video(props)
    expect(after.props.src).toBe(`/api${same}`)
    expect(target.play).toHaveBeenCalledTimes(1) // not left frozen
    ;(after.props.onPlay as (event: unknown) => void)({ currentTarget: target }) // its own `play` event
    vi.setSystemTime(NOW + 302_000)
    ;(video(props).props.onPlay as (event: unknown) => void)({ currentTarget: target }) // another resume
    await settle()
    expect(target.pause).toHaveBeenCalledTimes(1)
    expect(target.play).toHaveBeenCalledTimes(1)
    expect(again).toHaveBeenCalledTimes(1)
    expect(video(props).props.src).toBe(`/api${same}`)
  })
})

describe('FR-10b (review N9) — a renew is never a failure', () => {
  it('right after a failure\'s ask, a press on the fresh address that looks dead: drawn as given and played, never gone; the next real error is final', async () => {
    const first = local('t/rq/voice-11', NOW + 60_000, 'one')
    const fresh = local('t/rq/voice-11', NOW + 70_000, 'two') // short: by this page's clock it looks dead a few seconds later
    const again = vi.fn(async () => rememberRead('request-11', { media: [{ src: fresh }] }, again, '/api'))
    rememberRead('request-11', { media: [{ src: first }] }, again, '/api', NOW)
    const onError = vi.fn()
    const props = { src: `/api${first}`, controls: true, preload: 'auto', onError }
    const drawn = audio(props)
    const target = element(true) // paused: preloading
    attach(drawn, target)

    vi.setSystemTime(NOW + 61_000) // the preload of the dead first address fails
    ;(drawn.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(audio(props).props.src).toBeUndefined()
    await settle()
    const withFresh = audio(props)
    expect(withFresh.props.src).toBe(`/api${fresh}`)
    expect(target.play).not.toHaveBeenCalled() // it was paused
    expect(again).toHaveBeenCalledTimes(1)

    // 5 s later (within fresh.ts's minute after a failure, and its 15 s after an answer): pressed while the fresh one looks dead
    vi.setSystemTime(NOW + 66_000)
    ;(withFresh.props.onPlay as (event: unknown) => void)({ currentTarget: target })
    expect(target.pause).toHaveBeenCalledTimes(1)
    expect(audio(props).props.src).toBeUndefined()
    await settle()
    const after = audio(props)
    expect(after.props.src).toBe(`/api${fresh}`) // drawn as given (trusted) — before FR-10b: gone for good
    expect(target.play).toHaveBeenCalledTimes(1) // and played once (N10)
    expect(onError).not.toHaveBeenCalled()
    expect(again).toHaveBeenCalledTimes(1) // nothing asked: the read answered 5 s ago

    // the failure memory stays for the next REAL error: the fresh address fails before a `playing` ever came — final
    ;(after.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(onError).toHaveBeenCalledTimes(1)
    await settle()
    expect(again).toHaveBeenCalledTimes(1)
  })
})

describe('FR-10 review S1 — an error while a fresh address is read', () => {
  it('is the old address\'s: ignored (the caller hears nothing); the fresh address is drawn and plays', async () => {
    const first = local('t/rq/voice-8', NOW + 60_000, 'one')
    const fresh = local('t/rq/voice-8', NOW + 360_000, 'two')
    const again = vi.fn(async () => rememberRead('request-8', { media: [{ src: fresh }] }, again, '/api'))
    rememberRead('request-8', { media: [{ src: first }] }, again, '/api', NOW)
    const onError = vi.fn()
    const props = { src: `/api${first}`, controls: true, onError }
    const drawn = audio(props)
    const target = element()
    attach(drawn, target)

    vi.setSystemTime(NOW + 300_000)
    ;(drawn.props.onPlay as (event: unknown) => void)({ currentTarget: target }) // native controls: renew + pause
    const asking = audio(props)
    expect(asking.props.src).toBeUndefined()
    ;(asking.props.onError as (event: unknown) => void)({ currentTarget: target }) // the store's 403 for the old address, late
    expect(onError).not.toHaveBeenCalled()
    await settle()
    const after = audio(props)
    expect(after.props.src).toBe(`/api${fresh}`) // not gone for good
    expect(target.play).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    expect(again).toHaveBeenCalledTimes(1)
  })
})

describe('FR-10 review S2 — a film outlives every address', () => {
  it('the fresh address after a failure plays: a later failure asks ONCE more (each ask needs a failure after a play)', async () => {
    const first = local('t/wi/step-9', NOW + 60_000, 'one', 'video/mp4')
    const second = local('t/wi/step-9', NOW + 130_000, 'two', 'video/mp4')
    const third = local('t/wi/step-9', NOW + 250_000, 'three', 'video/mp4')
    const answers = [second, third]
    const again = vi.fn(async () => rememberRead('instruction-9', { steps: [{ src: answers.shift() }] }, again, '/api'))
    rememberRead('instruction-9', { steps: [{ src: first }] }, again, '/api', NOW)
    const onError = vi.fn()
    const props = { src: `/api${first}`, muted: true, loop: true, autoPlay: true, onError }
    const drawn = video(props)
    const target = element(false) // playing, looping
    attach(drawn, target)

    vi.setSystemTime(NOW + 61_000) // the first address died mid-loop
    ;(drawn.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(video(props).props.src).toBeUndefined()
    await settle()
    const two = video(props)
    expect(two.props.src).toBe(`/api${second}`)
    ;(two.props.onPlaying as (event: unknown) => void)({ currentTarget: target }) // the fresh address plays
    const playingTwo = video(props)

    vi.setSystemTime(NOW + 131_000) // the second died too, a loop later
    ;(playingTwo.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(onError).not.toHaveBeenCalled() // not final: the one fresh ask was given back by the play
    expect(video(props).props.src).toBeUndefined()
    await settle()
    const three = video(props)
    expect(three.props.src).toBe(`/api${third}`)
    expect(target.play).toHaveBeenCalledTimes(2)
    expect(again).toHaveBeenCalledTimes(2)

    // never a loop: a fresh address that fails before it ever played is final (see "asks a fresh address ONCE" above)
    ;(three.props.onError as (event: unknown) => void)({ currentTarget: target })
    expect(onError).toHaveBeenCalledTimes(1)
    await settle()
    expect(again).toHaveBeenCalledTimes(2)
  })
})

describe('FR-10 R3 #4 — the places use the ONE rule', () => {
  const SRC = fileURLToPath(new URL('../..', import.meta.url))
  const read = (path: string) => readFileSync(join(SRC, path), 'utf8')

  it('the instruction\'s film, the request\'s voice note and the chat\'s voice note', () => {
    expect(read('areas/production/instructions/view/parts.tsx')).toContain('<StoreVideo src={src} muted loop autoPlay playsInline')
    expect(read('areas/plant/requests/view/MediaList.tsx')).toContain('<StoreAudio src={voice.src} controls preload="auto"')
    const bubble = read('lib/record-thread/voice/view/VoiceBubble.tsx')
    expect(bubble).toContain('const media = useStoreMedia(link, audio)')
    expect(bubble).toContain('void media.play(element).catch(() => setPlaying(false))')
    expect(bubble).toContain('onError={(event) => media.failed(event.currentTarget)')
    expect(bubble).toContain('onPlaying={() => media.playing()') // review S2
  })

  it('the floor chat\'s own "read again first" takes the same 5 s margin', () => {
    expect(DEAD_MARGIN_MS).toBe(5_000)
    const at = (ms: number) => new Date(NOW + ms).toISOString()
    expect(linkStale({ expiresAt: at(10_000) }, NOW)).toBe(false)
    expect(linkStale({ expiresAt: at(5_000) }, NOW)).toBe(true) // in its last 5 seconds: read again first
    expect(linkStale({ expiresAt: at(4_000) }, NOW)).toBe(true)
    expect(linkStale({ expiresAt: null }, NOW)).toBe(false)
  })

  it('no other <audio> / <video> of the web is handed a stored file\'s address (a camera, a blob this tab made, or the rule)', () => {
    // Each one that takes a `src`: why it needs no rule.
    const allowed: Record<string, string> = {
      'lib/store-address/StoreMedia.tsx': 'the rule itself',
      'lib/record-thread/voice/view/VoiceBubble.tsx': 'useStoreMedia (the address it gives is media.url)',
      'floor/chat/view/parts.tsx': 'its own "read again first" (linkStale, with the margin)',
      'floor/tasks/instructions/view/MediaSteps.tsx': 'a blob the floor read (floor/tasks/instructions/api.ts)',
      'floor/tasks/scans/view/ClipCapture.tsx': 'the clip this tablet just recorded (a blob)',
      'floor/tasks/machine/view/MediaParts.tsx': 'the note this tablet just recorded, the machine peek (blobs)',
    }
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.tsx') && !name.includes('.vitest.')) {
          const text = readFileSync(path, 'utf8')
          if (/<(audio|video)\b[^>]*\bsrc=/.test(text)) found.push(relative(SRC, path).split('\\').join('/'))
        }
      }
    }
    walk(SRC)
    for (const file of found) expect(Object.keys(allowed), file).toContain(file)
  })
})
