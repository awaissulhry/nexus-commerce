'use client'

/**
 * A draft whose last save was still on its way when its page was left. When it is kept, the list of drafts reads again; when it is not,
 * nobody saw that: it stays here, in this tab, until it is kept or let go, and “New campaign” says so.
 */
import { useSyncExternalStore } from 'react'
import type { DraftToKeep } from './api'

export interface LeftDraft { key: number; draft: DraftToKeep }
export interface Left { /** Goes up when one was kept after its page was left. */ kept: number; lost: readonly LeftDraft[] }

let now: Left = { kept: 0, lost: [] }, last = 0
const readers = new Set<() => void>(), say = (next: Left) => { now = next; for (const r of readers) r() }
const same = (a: DraftToKeep, b: DraftToKeep) => a.maker === b.maker && a.id === b.id

export const keptLate = () => say({ ...now, kept: now.kept + 1 })
/** The newest one of a draft stands for the ones before it. */
export const lostLate = (draft: DraftToKeep) => say({ ...now, lost: [...now.lost.filter((x) => !draft.id || !same(x.draft, draft)), { key: ++last, draft }] })
export const letGo = (key: number) => say({ ...now, lost: now.lost.filter((x) => x.key !== key) })
export const leftNow = (): Left => now
export const useLeftDrafts = (): Left => useSyncExternalStore((r) => { readers.add(r); return () => readers.delete(r) }, leftNow, leftNow)
