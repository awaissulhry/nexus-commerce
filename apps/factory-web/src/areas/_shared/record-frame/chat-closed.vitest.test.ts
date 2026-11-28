import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { threadButtonWords } from './model'

/**
 * owb-of-lm16 (LOOK MATCH office shell; prototype: the chat is closed until the band's Chat opens it, "Chat · 2 new") — every record page
 * docks its thread closed on arrival (an address that asks for it still opens it), and the frame's button says "Chat".
 */

const frame = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')

describe('owb-of-lm16: the chat closed on arrival, the button says Chat', () => {
  it('closed by default on every record page; ?thread= / ?tab=activity / ⌘J / the button still open it', () => {
    expect(frame).toContain('closed = true /* B-TH-269 · owb-of-lm16')
    expect(frame).toContain('startHidden: closed')
    expect(frame).toContain('showsOnArrival(window.location.search)')
    expect(frame).toContain('aria-keyshortcuts="Meta+J Control+J"')
  })
  it('"Chat", "Chat · 2 new", "Chat · 99+ new" in English and Italian; no keys hint drawn on the button', () => {
    expect(threadButtonWords(0).key).toBe('thread.button')
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['record-frame']!
      expect(words['thread.button'], locale).toBe('Chat')
      expect(words['thread.buttonMany'], locale).toContain('Chat · 99+')
    }
    expect(frame).not.toContain('className="fw-rcf-keys"')
  })
})
