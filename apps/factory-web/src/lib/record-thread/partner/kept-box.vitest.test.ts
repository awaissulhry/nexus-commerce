import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DraftFile } from '../attachments/model'
import { draftKey } from '../helpers/model'
import { boxKept, keepBox, wentAlready } from './kept-box'

/** A customer's begun message: another chat, another page or a closed browser never loses it, and nobody else on the device reads it. */
const NOW = Date.parse('2026-12-22T10:00:00.000Z')
const device = () => {
  const held = new Map<string, string>()
  return { held, getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) }
}
const photo = (key: string, over: Partial<DraftFile> = {}): DraftFile => ({ key, name: `${key}.jpg`, sizeBytes: 10, contentType: 'image/jpeg', source: 'device', phase: 'done', audience: 'PARTY', ...over })
const bytes = (name: string) => ({ name }) as unknown as File
const chat = (person: string, order: string) => draftKey(person, { type: 'SalesOrder', id: order }, 'portal')

describe('the customer’s box, kept', () => {
  it('words come back after the browser was closed; the photos while this tab lives, with their bytes; the message it answers too', () => {
    const [storage, blobs] = [device(), new Map([['one', bytes('one.jpg')], ['gone', bytes('gone.jpg')]])]
    const key = chat('p-1', 'o-1')
    keepBox(key, { draft: 'The stripe, please', files: [photo('one', { phase: 'uploading' })], replyTo: 'm-1' }, blobs, storage, NOW)
    const again = new Map<string, File>()
    expect(boxKept(key, again, storage, NOW + 1000)).toEqual({ draft: 'The stripe, please', files: [photo('one')], replyTo: 'm-1', savedAt: NOW })
    expect([...again.keys()]).toEqual(['one'])
    // Only the words are written down on the device: never a file's name, never the message.
    expect([...storage.held.values()].join()).toContain('The stripe, please')
    expect([...storage.held.values()].join()).not.toContain('one.jpg')
  })
  it('one chat and one person each; an emptied box (sent, or taken out) is forgotten', () => {
    const storage = device()
    keepBox(chat('p-1', 'o-1'), { draft: 'For order one', files: [], replyTo: null }, new Map(), storage, NOW)
    expect(boxKept(chat('p-1', 'o-2'), new Map(), storage, NOW)).toBeNull()
    expect(boxKept(chat('p-2', 'o-1'), new Map(), storage, NOW)).toBeNull()
    keepBox(chat('p-1', 'o-1'), { draft: '', files: [], replyTo: null }, new Map(), storage, NOW)
    expect(boxKept(chat('p-1', 'o-1'), new Map(), storage, NOW)).toBeNull()
    expect(storage.held.size).toBe(0)
  })
  it('words that went while the page closed leave the box: the same words, said since; anything else stays', () => {
    const kept = { draft: 'The stripe, please ', savedAt: NOW }
    const said = (body: string, ms: number) => [{ body, at: new Date(NOW + ms).toISOString() }]
    expect(wentAlready(kept, said('The stripe, please', 2_000))).toBe(true)
    expect(wentAlready(kept, said('The stripe, please', -30_000))).toBe(true) // the server's clock is behind
    expect(wentAlready(kept, said('The stripe, please', -3_600_000))).toBe(false) // said an hour before: written again on purpose
    expect(wentAlready(kept, said('The other stripe', 2_000))).toBe(false)
    expect(wentAlready({ draft: '', savedAt: null }, said('', 2_000))).toBe(false)
  })
  it('no storage: the box works on, and nothing breaks', () => {
    const key = chat('p-3', 'o-1')
    expect(() => keepBox(key, { draft: 'x', files: [], replyTo: null }, new Map(), null, NOW)).not.toThrow()
    expect(boxKept(key, new Map(), null, NOW)).toBeNull()
  })
  it('the portal’s chat keeps it; a preview by the office keeps nothing', () => {
    const portal = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    // Words that go on in another chat are forgotten here before that chat opens: this one leaves the screen with the same press, and keeps its box then.
    expect(portal).toMatch(/letWordsGo\(\)\s+setDraft\(''\)\s+\}\s+nav\.openChat\(talk\)/)
    expect(portal).toContain('useKeptBox(frame.me.preview ? null : frame.me.user.id, { type, id }, { draft, files, replyTo }, blobs,')
  })
})
