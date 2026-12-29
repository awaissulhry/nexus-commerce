import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

/**
 * PR-19 (review of PR-14 #3336) — a stored file's picture drawn through the design system recovers when its signed address dies
 * between the moment it is drawn and the moment it loads:
 *   1. StoreThumbnail: drawn while its address lived, loaded later (lazy, below the fold, scrolled to after the minute) → 403. It
 *      asks a fresh address ONCE and the Thumbnail draws it (the placeholder stayed for good).
 *   2. The Lightbox of lib/i18n/ds-parts: an address dead when the lightbox looks is never drawn (the loading state, not "This file
 *      could not be previewed"), and a photo that fails anyway asks a fresh address once, like StoreImage.
 *
 * Factory-web's vitest is node-only (no DOM library): the REAL components run on a minimal hook runtime (as packages/ui
 * listboxPanelKeys.vitest.test.ts) — each part its own slots, `useState`/`useRef`/`useMemo` keep theirs across renders, effects
 * run after a render when their deps change, a state set (while drawing or later) draws the part again, `useContext` reads the
 * context's default.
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

import { Thumbnail, type ThumbnailProps } from '@nexus/ui/components'
import type { LightboxProps } from '@nexus/ui/patterns'
import { Lightbox } from '../i18n/ds-parts'
import { rememberRead, resetStoreAddresses } from './fresh'
import { StoreThumbnail } from './StoreThumbnail'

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
const flat = (node: unknown): El[] => {
  if (Array.isArray(node)) return node.flatMap(flat)
  if (!node || typeof node !== 'object' || !('props' in (node as object))) return []
  const el = node as El
  return [el, ...flat((el.props as { children?: unknown }).children)]
}
/** The answers of `freshAddress` (promises) are in. */
const settle = () => new Promise<void>((done) => setTimeout(done, 0))

const NOW = Date.UTC(2026, 11, 20, 22, 20, 0)
const local = (key: string, expiresAt: number, signature: string) =>
  `/local-files?token=${Buffer.from(JSON.stringify({ m: 'GET', k: key, x: expiresAt, t: 'image/jpeg', d: 'inline' })).toString('base64url')}.${signature}`

beforeEach(() => {
  parts.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  resetStoreAddresses()
  vi.useRealTimers()
})

describe('PR-19 — StoreThumbnail: an address that died before the picture loaded', () => {
  const thumbImpl = (Thumbnail as unknown as { type: (props: ThumbnailProps) => ReactElement }).type
  /** StoreThumbnail, then the DS Thumbnail it draws: the <img> (or none: the placeholder). */
  const shown = (props: ThumbnailProps) => {
    const thumb = draw('store-thumbnail', () => StoreThumbnail(props))
    const img = flat(draw('thumbnail', () => thumbImpl(thumb.props as unknown as ThumbnailProps))).find((el) => el.type === 'img')
    return { src: thumb.props.src as string | null, img }
  }
  const fail = (img: El | undefined) => (img!.props.onError as () => void)()

  it('drawn while it lived, loaded after the minute (403): ONE re-ask, then the picture with the fresh address', async () => {
    const first = local('t/a/jacket', NOW + 60_000, 'one')
    const fresh = local('t/a/jacket', NOW + 130_000, 'two')
    const again = vi.fn(async () => rememberRead('read-1', { lines: [{ picture: fresh }] }, again, '/api'))
    rememberRead('read-1', { lines: [{ picture: first }] }, again, '/api', NOW)
    const props: ThumbnailProps = { src: `/api${first}`, alt: 'Seed leather jacket' }

    const drawn = shown(props)
    expect(drawn.img?.props.src).toBe(`/api${first}`)

    vi.setSystemTime(NOW + 70_000) // scrolled into view after the minute: the store answers 403
    fail(drawn.img)
    expect(shown(props).img).toBeUndefined() // the placeholder while the fresh address is read
    await settle()
    const after = shown(props)
    expect(again).toHaveBeenCalledTimes(1)
    expect(after.src).toBe(`/api${fresh}`)
    expect(after.img?.props.src).toBe(`/api${fresh}`)
  })

  it('a second failure is final: the placeholder, and only then the caller’s own onError hears it', async () => {
    const first = local('t/a/gone', NOW + 60_000, 'one')
    const fresh = local('t/a/gone', NOW + 130_000, 'two')
    const again = vi.fn(async () => rememberRead('read-2', { picture: fresh }, again, '/api'))
    rememberRead('read-2', { picture: first }, again, '/api', NOW)
    const onError = vi.fn()
    const props: ThumbnailProps = { src: `/api${first}`, alt: 'Jacket', onError }

    fail(shown(props).img)
    expect(onError).not.toHaveBeenCalled()
    expect(shown(props).img).toBeUndefined()
    await settle()
    const second = shown(props)
    expect(second.img?.props.src).toBe(`/api${fresh}`)
    fail(second.img)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(shown(props).img).toBeUndefined()
    await settle()
    expect(again).toHaveBeenCalledTimes(1)
  })
})

describe('PR-19 — the Lightbox (lib/i18n/ds-parts): never the dead address, one re-ask after a failure', () => {
  type Item = { url: string; alt: string; loading?: boolean; fallback?: string }
  /** What stands in a photo's place when it cannot be shown: the page's language, given to every photo that brings no word of its own. */
  const WORD = { fallback: expect.stringMatching(/\S/) as unknown as string }
  const box = (props: Partial<LightboxProps> & Pick<LightboxProps, 'items'>) =>
    draw('lightbox', () => Lightbox({ open: true, onClose: () => undefined, index: 0, onIndex: () => undefined, ...props }) as El).props as unknown as LightboxProps & { items: Item[] }

  it('opened after the minute: the dead photos are the loading state (not "could not be previewed") until ONE read answers fresh ones', async () => {
    const front = local('t/r/front', NOW + 60_000, 'f1')
    const back = local('t/r/back', NOW + 60_000, 'b1')
    const again = vi.fn(async () => rememberRead('review-1', { photos: [local('t/r/front', NOW + 130_000, 'f2'), local('t/r/back', NOW + 130_000, 'b2')] }, again, '/api'))
    rememberRead('review-1', { photos: [front, back] }, again, '/api', NOW)
    const items = [{ url: `/api${front}`, alt: 'Front' }, { url: `/api${back}`, alt: 'Back' }]

    vi.setSystemTime(NOW + 70_000)
    const opened = box({ items })
    expect(opened.items.map((item) => item.loading)).toEqual([true, true])
    await settle()
    const after = box({ items })
    expect(again).toHaveBeenCalledTimes(1)
    expect(after.items).toEqual([
      { url: `/api${local('t/r/front', NOW + 130_000, 'f2')}`, alt: 'Front', ...WORD },
      { url: `/api${local('t/r/back', NOW + 130_000, 'b2')}`, alt: 'Back', ...WORD },
    ])
  })

  it('a photo that fails anyway (a clock set wrong, a 403) asks a fresh address once; a second failure reaches the page’s onError', async () => {
    const front = local('t/r/front', NOW + 60_000, 'f1')
    const fresh = local('t/r/front', NOW + 130_000, 'f2')
    const again = vi.fn(async () => rememberRead('review-2', { photos: [fresh] }, again, '/api'))
    rememberRead('review-2', { photos: [front] }, again, '/api', NOW)
    const onError = vi.fn()
    const items = [{ url: `/api${front}`, alt: 'Front' }]

    const drawn = box({ items, onError })
    expect(drawn.items[0]).toEqual({ ...items[0], ...WORD }) // alive: drawn as the page gave it
    drawn.onError!(0)
    expect(onError).not.toHaveBeenCalled()
    expect(box({ items, onError }).items[0]!.loading).toBe(true)
    await settle()
    const after = box({ items, onError })
    expect(again).toHaveBeenCalledTimes(1)
    expect(after.items[0]).toEqual({ url: `/api${fresh}`, alt: 'Front', ...WORD })
    after.onError!(0)
    expect(onError).toHaveBeenCalledWith(0)
    expect(box({ items, onError }).items[0]).toEqual({ url: `/api${fresh}`, alt: 'Front', ...WORD })
  })

  it('an address that only looks dead and has nothing newer (a read this tab did not make) is drawn as given', async () => {
    const stale = local('t/r/elsewhere', NOW - 1_000, 's1')
    const items = [{ url: `/api${stale}`, alt: 'Front' }]
    expect(box({ items }).items[0]!.loading).toBe(true)
    await settle()
    expect(box({ items }).items[0]).toEqual({ url: `/api${stale}`, alt: 'Front', ...WORD })
    // A photo with its own word keeps it.
    expect(box({ items: [{ ...items[0]!, fallback: 'Made-up word' }] }).items[0]!.fallback).toBe('Made-up word')
  })
})
