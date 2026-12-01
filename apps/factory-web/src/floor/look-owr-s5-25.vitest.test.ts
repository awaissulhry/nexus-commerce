import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../lib/i18n/messages'
import type { FloorChatFile } from './chat/api'
import { VoiceBubble } from './chat/view/parts'

/**
 * owr-s5-25 — a photo in the right basket's chat (step 1: the server's, floornotes/basket-link.pg), the floor's last px, the offline
 * foot line (look/S5.md rows named per block). Written, run at the end (Owner rule "checks only at the end"). Made-up codes only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`). */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 2 — the voice bubble\'s bars: a 32 px strip of thin bars that fills from the LEFT while it plays (S5-3 (7); P v2.css:536 `.bars`)', () => {
  const t = createTranslator('en', catalogueFor('en', 'floor-chat', 'office'))
  const file = (seconds: number | null): FloorChatFile => ({ id: 'f-1', kind: 'AUDIO', src: '/api/local-files?token=made-up', expiresAt: null, seconds })
  const draw = (seconds: number | null) => renderToString(createElement(VoiceBubble, { file: file(seconds), t, onStale: () => undefined }))
  const css = src('./chat/chat.css')

  it('the bubble draws S1\'s bars part (the recording strip\'s `.fw-rt-bars`) with the played part at the start — never the flat 4 px line', () => {
    const html = draw(6)
    expect(html).toContain('<span class="fw-rt-bars" aria-hidden="true"><i style="inline-size:0%"></i></span>')
    expect(html).not.toContain('fw-fchat-bars')
    // The length stays after the bars.
    expect(html).toMatch(/fw-rt-bars[\s\S]*<span class="fw-fchat-sec">0:06<\/span>/)
    // No length known: the bars still stand, empty.
    expect(draw(null)).toContain('<i style="inline-size:0%"></i>')
  })

  it('the parts come from S1: the bars\' sheet and how far a note has played (one rule for the office, the portal and the floor)', () => {
    const parts = src('./chat/view/parts.tsx')
    expect(parts).toContain("import { progressOf } from '../../../lib/record-thread/voice/model'")
    expect(parts).toContain("import '../../../lib/record-thread/voice/voice.css'")
    expect(parts).toContain('inlineSize: `${Math.round(progressOf(at, seconds) * 100)}%`')
    expect(parts).toContain('onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}')
    // It ends at the start again (P: the fill belongs to `.playing`).
    expect(parts).toMatch(/onEnded=\{\(\) => \{\s*setPlaying\(false\)\s*setAt\(0\)/)
  })

  it('S1\'s bars: 2 px bars 3 px apart, faded at both ends, the played part blue bars from the left (P `.bars`, `.bars i`)', () => {
    const voice = src('../lib/record-thread/voice/voice.css')
    expect(ruleOf(voice, '.fw-rt-bars')).toContain('background: repeating-linear-gradient(90deg, var(--nds-text-2) 0 2px, transparent 2px 5px);')
    expect(ruleOf(voice, '.fw-rt-bars')).toContain('mask-image: radial-gradient(ellipse at center, var(--nds-text) 55%, transparent 100%);')
    expect(ruleOf(voice, '.fw-rt-bars > i')).toContain('background: repeating-linear-gradient(90deg, var(--nds-primary) 0 2px, transparent 2px 5px);')
    expect(ruleOf(voice, '.fw-rt-bars > i')).toContain('inset-inline-start: 0;')
  })

  it('on the floor: 32 px high (P `.fl .bars{height:32px}`), whole while it plays, the fill moving smoothly (none for reduce motion)', () => {
    expect(ruleOf(css, '.fw-fchat-voice > .fw-rt-bars')).toContain('block-size: 32px;')
    expect(ruleOf(css, '.fw-fchat-voice.is-playing > .fw-rt-bars')).toContain('opacity: 1;')
    expect(ruleOf(css, '.fw-fchat-voice.is-playing > .fw-rt-bars > i')).toContain('transition: inline-size 0.25s linear;')
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.fw-fchat-voice\.is-playing > \.fw-rt-bars > i \{\s*transition: none;/)
    expect(css).not.toContain('.fw-fchat-bars')
  })
})
