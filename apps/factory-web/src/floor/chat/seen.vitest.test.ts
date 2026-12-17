import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bookKey, EMPTY_BOOK, MINE_KEPT, readBook, WAITING_KEPT, withMine, withoutWaiting, withSeen, withStart, withWaiting, writeBook, type BookStorage } from './seen'

/**
 * owr-s5-3 step 1 (written, not run — Owner rule) — the device book: one per person, on this phone only. Seen marks move forward only,
 * the first list counts as seen, the phone's own sent ids are kept (bounded), a waiting text is kept until it went. Wall: nothing here
 * calls the server — the unread never leaves the device (no read record of a worker).
 */

function memory(): BookStorage & { readonly kept: Map<string, string> } {
  const kept = new Map<string, string>()
  return { kept, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }
}

const waiting = (n: number) => ({ clientEventId: `demo-waiting-${String(n).padStart(4, '0')}`, key: 'everybody', text: `Text ${n}`, mention: null, at: '2026-11-30T10:00:00.000Z' })

describe('the device book', () => {
  it('one book per person: another person on the phone reads nothing of it', () => {
    const storage = memory()
    writeBook('w-1', withSeen(EMPTY_BOOK, 'everybody', { at: '2026-11-30T10:00:00.000Z', id: 'm1' }), storage)
    expect(readBook('w-1', storage).seen.everybody).toEqual({ at: '2026-11-30T10:00:00.000Z', id: 'm1' })
    expect(readBook('w-2', storage)).toEqual(EMPTY_BOOK)
    expect([...storage.kept.keys()]).toEqual([bookKey('w-1')])
  })

  it('no storage, a storage that throws, or a book that is not one: an empty book, the page still works', () => {
    expect(readBook('w-1', null)).toEqual(EMPTY_BOOK)
    expect(writeBook('w-1', EMPTY_BOOK, null)).toBe(false)
    const broken: BookStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(readBook('w-1', broken)).toEqual(EMPTY_BOOK)
    expect(writeBook('w-1', EMPTY_BOOK, broken)).toBe(false)
    const odd = memory()
    odd.setItem(bookKey('w-1'), '{"seen":{"a":{"at":"not a time"}},"mine":[1,"m2"],"waiting":[{"key":"x"}],"started":"yes"}')
    expect(readBook('w-1', odd)).toEqual({ seen: {}, started: false, mine: ['m2'], waiting: [] })
  })

  it('seen marks move forward only; the first list counts as seen once, keeping the marks a chat has', () => {
    const early = { at: '2026-11-30T09:00:00.000Z', id: 'm1' }
    const late = { at: '2026-11-30T10:00:00.000Z', id: 'm2' }
    const book = withSeen(withSeen(EMPTY_BOOK, 'everybody', late), 'everybody', early)
    expect(book.seen.everybody).toEqual(late)
    const started = withStart(book, { everybody: { at: '2026-11-30T08:00:00.000Z', id: null }, b: { at: '2026-11-30T08:00:00.000Z', id: null } })
    expect(started).toMatchObject({ started: true, seen: { everybody: late, b: { at: '2026-11-30T08:00:00.000Z', id: null } } })
    expect(withStart(started, { c: { at: '2026-11-30T08:00:00.000Z', id: null } })).toBe(started)
  })

  it('the phone\'s own sent ids (bounded) and the waiting texts (kept until they went, each once)', () => {
    let book = EMPTY_BOOK
    for (let n = 0; n < MINE_KEPT + 5; n += 1) book = withMine(book, `m${n}`)
    expect(book.mine).toHaveLength(MINE_KEPT)
    expect(book.mine[0]).toBe('m5')
    expect(withMine(book, 'm9')).toBe(book)
    let queue = withWaiting(withWaiting(EMPTY_BOOK, waiting(1)), waiting(1))
    expect(queue.waiting).toHaveLength(1)
    queue = withoutWaiting(queue, waiting(1).clientEventId)
    expect(queue.waiting).toEqual([])
    for (let n = 0; n < WAITING_KEPT + 3; n += 1) queue = withWaiting(queue, waiting(n))
    expect(queue.waiting).toHaveLength(WAITING_KEPT)
  })

  it('session 5 (N24): a waiting text keeps what it is and what it answers; a broken one goes as a plain text', () => {
    const storage = memory()
    const kept = { ...waiting(1), floorKind: 'QUESTION' as const, replyTo: { id: 'm-1', face: 'OFFICE' as const, name: 'Sam', text: 'Ready?' } }
    writeBook('w-1', withWaiting(EMPTY_BOOK, kept), storage)
    expect(readBook('w-1', storage).waiting).toEqual([kept])
    storage.setItem(bookKey('w-1'), JSON.stringify({ ...EMPTY_BOOK, waiting: [{ ...waiting(2), floorKind: 'LOUD', replyTo: { id: 5 } }] }))
    expect(readBook('w-1', storage).waiting).toEqual([{ ...waiting(2), floorKind: null, replyTo: null }])
  })

  it('wall: the book never reaches the server (no call, no api client in the file)', () => {
    const source = readFileSync(new URL('./seen.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/fetch\(|ApiClient|floorWrite|floorRead|\/floor\/chat/)
  })
})
