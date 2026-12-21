import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

/**
 * PR-19 — a picture that fails to load is TOLD, and its failure belongs to its address. A signed file address lives a minute; a
 * thumbnail drawn while it lived but loaded later (lazy, below the fold) fails with a 403. Thumbnail said nothing and kept the
 * placeholder for good, even for a fresh address passed later; the Lightbox's stage and strip said nothing either, and had no way
 * to hold its place while a fresh address is read.
 *
 * The package's vitest is node-only (no DOM library), so the REAL components run on a minimal hook runtime (as
 * listboxPanelKeys.vitest.test.ts): `useState`/`useRef`/`useMemo` keep their slots across renders, `useContext` reads the
 * context's default. The returned tree carries the real handlers.
 */
const runtime = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, pending: [] as Array<() => unknown> }))

vi.mock('react', async (original) => {
  const real = await original<typeof import('react')>()
  const useState = (init: unknown) => {
    const slots = runtime.slots
    const i = runtime.at++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init
    const set = (next: unknown) => {
      slots[i] = typeof next === 'function' ? (next as (value: unknown) => unknown)(slots[i]) : next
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

import { Thumbnail, type ThumbnailProps } from './Thumbnail'
import { MediaPreview, type MediaPreviewProps } from './MediaPreview'
import { Skeleton } from '../primitives/Skeleton'
import { Lightbox, type LightboxProps } from '../patterns/Lightbox'

type El = ReactElement<Record<string, unknown>>
const flat = (node: unknown): El[] => {
  if (Array.isArray(node)) return node.flatMap(flat)
  if (!node || typeof node !== 'object' || !('props' in (node as object))) return []
  const el = node as El
  return [el, ...flat((el.props as { children?: unknown }).children)]
}
/** One component's render on its slots. Effects are not run: none of these needs one here (the Lightbox's listens on `document`). */
const render = (run: () => unknown): El[] => {
  runtime.at = 0
  const tree = flat(run())
  runtime.pending.length = 0
  return tree
}
const thumbImpl = (Thumbnail as unknown as { type: (props: ThumbnailProps) => ReactElement }).type
const thumb = (props: ThumbnailProps) => render(() => thumbImpl(props))
const imgOf = (tree: El[]) => tree.find((el) => el.type === 'img')
const preview = (props: MediaPreviewProps) => {
  const shell = MediaPreview(props) as El
  return render(() => (shell.type as (p: MediaPreviewProps) => ReactElement)(shell.props as unknown as MediaPreviewProps))
}
const fire = (el: El | undefined, handler = 'onError') => (el!.props[handler] as () => void)()

beforeEach(() => {
  runtime.slots = []
  runtime.at = 0
  runtime.pending = []
})

describe('PR-19 — Thumbnail: a failed load is told, and belongs to its src', () => {
  it('the failure is told to onError; the same src stays the placeholder; a NEW src is drawn again (it stayed the placeholder for good)', () => {
    const onError = vi.fn()
    const first = imgOf(thumb({ src: 'https://example.com/a.jpg', alt: 'Jacket', hoverPreview: false, onError }))
    expect(first?.props.src).toBe('https://example.com/a.jpg')
    fire(first)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(imgOf(thumb({ src: 'https://example.com/a.jpg', alt: 'Jacket', hoverPreview: false, onError }))).toBeUndefined()
    expect(imgOf(thumb({ src: 'https://example.com/b.jpg', alt: 'Jacket', hoverPreview: false, onError }))?.props.src).toBe('https://example.com/b.jpg')
  })

  it('without onError, as before: a broken picture swaps to the placeholder named "No image"', () => {
    fire(imgOf(thumb({ src: 'https://example.com/a.jpg' })))
    const after = thumb({ src: 'https://example.com/a.jpg' })
    expect(imgOf(after)).toBeUndefined()
    expect(after.some((el) => el.props['aria-label'] === 'No image')).toBe(true)
  })
})

describe('PR-19 — MediaPreview: loading holds the stage; a failed file is told', () => {
  it('loading: a skeleton, busy; no file asked, no "Open original" link', () => {
    const tree = preview({ type: 'IMAGE', url: 'https://example.com/a.jpg', label: 'Jacket', loading: true })
    expect(tree.some((el) => el.type === Skeleton)).toBe(true)
    expect(tree.some((el) => el.props['aria-busy'] === 'true')).toBe(true)
    expect(imgOf(tree)).toBeUndefined()
    expect(tree.some((el) => el.type === 'a')).toBe(false)
  })

  it('a failed image is told to onError and the stage says so, as before', () => {
    const onError = vi.fn()
    const props: MediaPreviewProps = { type: 'IMAGE', url: 'https://example.com/a.jpg', label: 'Jacket', onError }
    fire(imgOf(preview(props)))
    expect(onError).toHaveBeenCalledTimes(1)
    const after = preview(props)
    expect(imgOf(after)).toBeUndefined()
    expect(after.some((el) => el.type === 'p' && String(el.props.children).startsWith('This file could not be previewed'))).toBe(true)
  })
})

describe('PR-19 — Lightbox: an item loading holds the stage; a failure on the stage or in the strip is told by index', () => {
  const props = (onError?: (index: number) => void): LightboxProps => ({
    open: true,
    onClose: () => undefined,
    items: [{ url: 'https://example.com/a.jpg', alt: 'Front', loading: true }, { url: 'https://example.com/b.jpg', alt: 'Back' }],
    index: 0,
    onIndex: () => undefined,
    ...(onError ? { onError } : {}),
  })

  it('the stage of a loading item is the loading state; the strip keeps its thumbnail', () => {
    const tree = render(() => Lightbox(props()))
    const stage = tree.find((el) => el.type === MediaPreview)!
    expect(stage.props.loading).toBe(true)
    expect(tree.filter((el) => el.type === Thumbnail).map((el) => el.props.src)).toEqual(['https://example.com/a.jpg', 'https://example.com/b.jpg'])
  })

  it('the stage and each strip thumbnail tell the host which photo failed; without a host nothing is wired', () => {
    const onError = vi.fn()
    const tree = render(() => Lightbox(props(onError)))
    fire(tree.find((el) => el.type === MediaPreview))
    fire(tree.filter((el) => el.type === Thumbnail)[1])
    expect(onError.mock.calls).toEqual([[0], [1]])
    const bare = render(() => Lightbox(props()))
    expect(bare.find((el) => el.type === MediaPreview)!.props.onError).toBeUndefined()
    expect(bare.filter((el) => el.type === Thumbnail).every((el) => el.props.onError === undefined)).toBe(true)
  })
})
