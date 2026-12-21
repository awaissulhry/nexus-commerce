import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

/**
 * FR-24 (review N11 of FR-10b) — one voice note plays at a time, also when one is still waiting for its fresh address. VoiceBubble's
 * rule paused the note pressed before; a note whose dead address was being renewed was paused already, so that pause did nothing and
 * the note started anyway when its address came: press a dead note A, then a live note B within the read, and both played. Now a new
 * play stops every other note: the one playing is paused, and a waiting one lets its play go (StoreMedia.tsx `cancel`).
 * Factory-web's vitest is node-only (no DOM library): the REAL VoiceBubble runs on the minimal hook runtime of
 * store-media.vitest.test.ts; its file link and its words are stand-ins. Written, not run (Owner rule: checks at the end).
 */
const runtime = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, pending: [] as Array<() => unknown>, dirty: false }))
const links = vi.hoisted(() => new Map<string, string>())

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
// The note's link as the thread's media port gave it (read once), and its words (keys are enough here).
vi.mock('../card/use-thumbnails', () => ({ useFileLink: (fileId: string | null) => (fileId ? (links.get(fileId) ?? null) : null) }))
vi.mock('../../i18n/provider', () => ({ useT: () => (key: string) => key }))

import { rememberRead, resetStoreAddresses } from '../../store-address/fresh'
import { VoiceBubble } from './view/VoiceBubble'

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

/** A media element as the note touches it: paused or playing, pause() and play(). */
const element = (paused = true) => {
  const self = { paused, pause: vi.fn(() => void (self.paused = true)), play: vi.fn(async () => void (self.paused = false)) }
  return self
}
/** A bubble on the page (its own slots by name): the play button, then the bars, the time and the hidden `<audio>`. */
const note = (name: string, fileId: string) => draw(name, () => VoiceBubble({ fileId }))
const childrenOf = (bubble: El) => bubble.props.children as El[]
const press = (bubble: El) => (childrenOf(bubble)[0]!.props.onClick as () => void)()
const audioOf = (bubble: El) => childrenOf(bubble)[3]!
/** The bubble's ref (React 19: a prop of its `<audio>`) holds the element it plays. */
const attach = (bubble: El, target: ReturnType<typeof element>) => void ((audioOf(bubble).props.ref as { current: unknown }).current = target)

beforeEach(() => {
  parts.clear()
  links.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  resetStoreAddresses()
  vi.useRealTimers()
})

describe('FR-24 (review N11) — one voice note at a time, also one waiting for its fresh address', () => {
  it('a dead note A pressed, then a live note B within the read: B plays, A gets its address and never starts; A pressed again plays and stops B', async () => {
    const a1 = local('t/th/voice-a', NOW + 60_000, 'one')
    const a2 = local('t/th/voice-a', NOW + 400_000, 'two')
    const b = local('t/th/voice-b', NOW + 400_000, 'one')
    const againA = vi.fn(async () => rememberRead('thread-a', { file: { url: a2 } }, againA, '/api'))
    rememberRead('thread-a', { file: { url: a1 } }, againA, '/api', NOW)
    links.set('fa', `/api${a1}`)
    links.set('fb', `/api${b}`)
    const A = element()
    const B = element()
    attach(note('A', 'fa'), A)
    attach(note('B', 'fb'), B)
    expect(audioOf(note('A', 'fa')).props.src).toBe(`/api${a1}`)
    expect(audioOf(note('B', 'fb')).props.src).toBe(`/api${b}`)

    vi.setSystemTime(NOW + 300_000) // the thread sat open: A's address died since it was read, B's lives
    press(note('A', 'fa')) // dead: a fresh address is read first, A waits for it
    expect(audioOf(note('A', 'fa')).props.src).toBeUndefined() // drawn again: the ONE read starts
    expect(A.play).not.toHaveBeenCalled()

    press(note('B', 'fb')) // B pressed while A's read is out
    expect(B.play).toHaveBeenCalledTimes(1) // B plays at once
    expect(A.pause).not.toHaveBeenCalled() // A was not playing: nothing to pause, its waiting play is let go instead

    await settle()
    expect(audioOf(note('A', 'fa')).props.src).toBe(`/api${a2}`) // A got its fresh address…
    expect(A.play).not.toHaveBeenCalled() // …and never starts: B is the one note playing (before FR-24 both played)
    expect(againA).toHaveBeenCalledTimes(1)
    expect(B.pause).not.toHaveBeenCalled()

    // A pressed again: it plays now (its address is fresh, nothing asked), and B stops — the old rule holds
    press(note('A', 'fa'))
    expect(B.pause).toHaveBeenCalledTimes(1)
    expect(A.play).toHaveBeenCalledTimes(1)
    await settle()
    expect(againA).toHaveBeenCalledTimes(1)
    expect(B.play).toHaveBeenCalledTimes(1)
  })
})
