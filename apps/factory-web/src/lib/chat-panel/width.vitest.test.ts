import { describe, expect, it } from 'vitest'
import { BIG_FROM, CHAT_DEFAULT, CHAT_MAX, CHAT_MIN, clampWidth, keepBig, keepWidth, KEY_STEP, layoutOf, PAGE_MIN, readBig, readWidth, roomOf, stepOf, widthKey } from './width'

/**
 * owr-s1-4 step 4.1 (design § 5t, § 5y R42 rule 1; prototype chat.js chatRoom / chatSetW :246-256) — the panel's width: 320–760, 400 by
 * default, the page keeps 600 beside it (room = body − rail strip − 600), over the page 720–1,239 px, full width under 720, ← +24 /
 * → −24, remembered per person; a storage that throws forgets quietly.
 */
describe('the width', () => {
  it('320 · 760 · 400 · 600 · 24', () => {
    expect([CHAT_MIN, CHAT_MAX, CHAT_DEFAULT, PAGE_MIN, KEY_STEP]).toEqual([320, 760, 400, 600, 24])
  })
  it('beside the page: never under 320, never over 760, never wider than the room (body − rail − 600)', () => {
    const room = roomOf({ body: 1440, padStart: 66 })
    expect(room).toBe(774)
    expect(clampWidth(900, room, false)).toBe(760)
    expect(clampWidth(200, room, false)).toBe(320)
    expect(clampWidth(550, roomOf({ body: 1216, padStart: 66 }), false)).toBe(550)
    expect(clampWidth(700, roomOf({ body: 1216, padStart: 66 }), false)).toBe(550) // the page keeps 600
    expect(clampWidth(700, 100, false)).toBe(320) // no room: still 320
  })
  it('over the page: 320–760, whatever the room', () => {
    expect(clampWidth(700, 100, true)).toBe(700)
    expect(clampWidth(900, 100, true)).toBe(760)
    expect(clampWidth(Number.NaN, 100, true)).toBe(400)
  })
  it('where it sits: beside from 1,240 px, over it from 720, the phone below', () => {
    expect(layoutOf(1440)).toBe('beside')
    expect(layoutOf(1240)).toBe('beside')
    expect(layoutOf(1239)).toBe('over')
    expect(layoutOf(720)).toBe('over')
    expect(layoutOf(719)).toBe('phone')
    expect(layoutOf(375)).toBe('phone')
  })
  it('← wider by 24, → narrower by 24, other keys nothing (Enter does nothing)', () => {
    expect(stepOf('ArrowLeft')).toBe(24)
    expect(stepOf('ArrowRight')).toBe(-24)
    expect(stepOf('Enter')).toBe(0)
  })
  it('remembered per person; a value out of 320–760 or a storage that throws: none', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) }
    keepWidth(storage, 'u1', 512.4)
    expect(store.get(widthKey('u1'))).toBe('512')
    expect(readWidth(storage, 'u1')).toBe(512)
    expect(readWidth(storage, 'u2')).toBeNull()
    store.set(widthKey('u3'), '9000')
    expect(readWidth(storage, 'u3')).toBeNull()
    const throws = { getItem: () => { throw new Error('closed') }, setItem: () => { throw new Error('closed') } }
    expect(readWidth(throws, 'u1')).toBeNull()
    expect(() => keepWidth(throws, 'u1', 400)).not.toThrow()
    expect(readWidth(null, 'u1')).toBeNull()
    expect(widthKey('u1')).toBe('factory.chat.width.u1')
  })
})

describe('big: the list, the chat and its facts side by side', () => {
  it('only where the window has the room; a narrower one keeps its own way', () => {
    expect(layoutOf(1440, true)).toBe('big')
    expect(layoutOf(BIG_FROM, true)).toBe('big')
    expect(layoutOf(BIG_FROM - 1, true)).toBe('over')
    expect(layoutOf(390, true)).toBe('phone')
    expect(layoutOf(1440, false)).toBe('beside')
  })
  it('kept per person on this device; a closed or broken storage says small', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    expect(readBig(storage, 'person-a')).toBe(false)
    keepBig(storage, 'person-a', true)
    expect(readBig(storage, 'person-a')).toBe(true)
    expect(readBig(storage, 'person-b')).toBe(false)
    keepBig(storage, 'person-a', false)
    expect(readBig(storage, 'person-a')).toBe(false)
    const broken = { getItem: () => { throw new Error('closed') }, setItem: () => { throw new Error('closed') } }
    expect(() => keepBig(broken, 'person-a', true)).not.toThrow()
    expect(readBig(broken, 'person-a')).toBe(false)
    expect(readBig(null, 'person-a')).toBe(false)
  })
})
