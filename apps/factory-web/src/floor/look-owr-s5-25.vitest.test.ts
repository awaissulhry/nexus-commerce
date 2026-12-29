import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, catalogueFor, createTranslator, URDU } from '../lib/i18n/messages'
import type { FloorChatFile } from './chat/api'
import { VoiceBubble } from './chat/view/parts'
import { topCardShows } from './frame/offline'
import { FLOOR_NAMESPACES } from './tasks/routes'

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
  const file = (seconds: number | null): FloorChatFile => ({ id: 'f-1', kind: 'AUDIO', src: '/api/local-files?token=made-up', expiresAt: null, seconds, type: null })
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

describe('step 3 — the Choose card\'s corner 18 px (W-94 (1c); P v2.css:628 `.fcardx{border-radius:18px}`)', () => {
  const css = src('./basket/basket.css')

  it('the card one class above `.fw-bk-card`: 18 px round (the floor card\'s 14 stays for every other card)', () => {
    expect(ruleOf(css, '.fw-bk-card.fw-bk-who')).toContain('border-radius: 18px;')
    expect(css).toMatch(/\.fw-bk-card,\n\.fw-bk-head \{[^}]*border-radius: var\(--nds-radius-3xl\);/)
  })
})

describe('step 4 — Will be late\'s reason tiles 76 px high, 10 px apart, words 16 px (W-90 (h3); P v2.css:335-336 `.acts2`, `.fbtn2`)', () => {
  const css = src('./basket/basket.css')
  const view = src('./basket/leader/LateWindow.tsx')

  it('the four reasons: as high as the day tiles (4.75rem = 76), 10 px apart, the floor\'s label size (16) — one class above the shared tile', () => {
    expect(ruleOf(css, '.fw-bk-late > .fw-bk-two')).toContain('gap: var(--nds-space-10);')
    const tile = ruleOf(css, '.fw-bk-late > .fw-bk-two > .fw-bk-tile.nds-floor-btn')
    expect(tile).toContain('min-height: 4.75rem;')
    expect(tile).toContain('font-size: var(--nds-density-font-label);')
    expect(ruleOf(css, '.fw-bk-day.nds-floor-btn')).toContain('min-height: 4.75rem;')
  })

  it('the reasons\' group is the window body\'s own child (the rule reaches it); the route editor\'s two-up tiles keep the shared 8 px', () => {
    expect(view).toMatch(/<div className="fw-floor-dialog-body fw-bk-late">[\s\S]*?<div className="fw-bk-two" role="group" aria-label=\{tb\('late\.why'\)\}>/)
    expect(ruleOf(css, '.fw-bk-two')).toContain('gap: var(--nds-space-8);')
  })
})

describe('step 5 — Handover: the Voice row 28 px under the tiles, Save 88 px high (W-90 (h4); P v2.css:1156 `.fhandin`, :329 `.bigbtn`)', () => {
  const css = src('./leader/handover.css')

  it('the Voice + "A few words" row: 14 px more room above it (the window\'s gap 14 + 14 = P\'s 28)', () => {
    expect(ruleOf(css, '.fw-hand-say')).toContain('margin-top: var(--nds-space-14);')
    expect(ruleOf(css, '.fw-hand')).toContain('gap: var(--nds-space-14);')
  })

  it('Save the note: 88 px (5.5rem) from 720 px wide, one class above the big button; a phone keeps its 80 (P `@container dev (max-width:719px)`)', () => {
    // Pin moved (owr-s5-26 step 3, to the new truth): from 720 px Save's words are P's 24 px too (`.bigbtn{font-size:24px}`).
    expect(css).toMatch(/@media \(min-width: 720px\) \{\s*\.nds-floor-btn\.nds-floor-btn\.fw-bk-big\.fw-hand-save \{\s*min-height: 5\.5rem;\s*font-size: 1\.5rem;\s*\}\s*\}/)
    expect(ruleOf(src('./basket/basket.css'), '.nds-floor-btn.nds-floor-btn.fw-bk-big')).toContain('min-height: 5rem;')
    expect(src('./leader/view/HandoverWindowView.tsx')).toContain('className={`fw-bk-big fw-bk-dept-fill fw-hand-save ${departmentToneClass(\'purple\')}`}')
  })
})

describe('step 6 — line boxes and lines at the prototype\'s size (W-90 (h2), W-4 (h2), W-6 (h2), W-19 (h2); P base.css:58 `line-height:1.45`)', () => {
  const basket = src('./basket/basket.css')
  const hand = src('./leader/handover.css')
  const floor = src('./floor.css')
  const help = src('./basket/help/help2.css')

  it('a section heading\'s line box 26 px: 18 px × 1.45 (Will be late, Which baskets?, the route editor; Handover\'s heading)', () => {
    expect(ruleOf(basket, '.fw-bk-fs-b')).toContain('line-height: 1.45;')
    expect(ruleOf(hand, '.fw-hand-what')).toContain('line-height: 1.45;')
  })

  it('the Department window\'s line at 18 px (P `<p class="muted">` at the window\'s 18), only there; the other windows\' muted lines stay', () => {
    const rule = ruleOf(floor, '.fw-floor-dialog-line.fw-floor-muted.fw-dpick-note')
    expect(rule).toContain('font-size: var(--nds-density-font-body);')
    expect(rule).toContain('line-height: 1.45;')
    expect(ruleOf(floor, '.fw-floor-muted')).toContain('font-size: var(--nds-density-font-label);')
    expect(src('./basket/home/view/DepartmentPick.tsx')).toContain('<p className="fw-floor-dialog-line fw-floor-muted fw-dpick-note">')
    expect(src('./tasks/scans/view/OperationView.tsx')).not.toContain('fw-dpick-note')
  })

  it('the Problem window\'s lead and the Ask window\'s two questions at 18 px; "What do you need?" 28 px under the people tiles (14 + 14, owr-s5-26)', () => {
    const both = ruleOf(help, '.fw-h2-lead,\n.fw-h2-q')
    expect(both).toContain('font-size: var(--nds-density-font-body);')
    expect(both).toContain('line-height: 1.45;')
    // Pin moved (owr-s5-26 step 5, to the new truth): the window's gap is P's 14, so the room above is 14 (14 + 14 = 28, still P's 28).
    expect(ruleOf(help, '.fw-h2-window > .fw-h2-grid + .fw-h2-q')).toContain('margin-top: var(--nds-space-14);')
    expect(ruleOf(help, '.fw-h2-window')).toContain('gap: var(--nds-space-14);')
    // The question follows the people tiles inside the window (the rule's `+` reaches it); the Problem window has no question there.
    const view = src('./basket/help/view/HelpWindowView.tsx')
    // Pin moved (owr-s5-40 step 2c): the question is the floor's two-line word (fw: Urdu above its small English word; one word in it / en).
    expect(view).toMatch(/<div className="fw-h2-grid" role="group" aria-label=\{t\('ask\.whom'\)\}>[\s\S]*?<\/div>\s*\) : null\}\s*\{ask \? <p className="fw-h2-q">\{fw\('ask\.question'\)\}<\/p> : null\}/)
  })
})

describe('step 7 — no network = ONE line in the foot, as the design\'s fNet (W-84 (1); P fplus.js:103, floor.js:122 `fl-foot`; lead\'s pick A)', () => {
  const view = src('./frame/view/FloorFrameView.tsx')

  it('the frame places BASE\'s FloorOfflineLine FIRST in its foot (phone: above the dock and the bottom bar; tablet: above the dock)', () => {
    expect(view).toContain("import { FloorDeviceContext, FloorOfflineLine, type FloorDeviceWord } from '../../../lib/floor-offline/FloorOfflineLine'")
    // owr-a-gh5 (pin moved; glitch hunt A10): the office out of reach counts as no network too.
    // pin moved (fix round 21 Dec, FR-4 R3 #11): + the device's word (this phone / this tablet / this device)
    expect(view).toContain("const offline = frame.operator && !reachable ? <FloorOfflineLine online={reachable} waiting={frame.pending} device={frame.device ?? 'device'} /> : null")
    expect(view).toMatch(/const foot = phone \? \(\s*<>\s*\{offline\}\s*\{dock \? <div className="fw-fdock">\{dock\}<\/div> : null\}\s*<PhoneBar/)
    expect(view).toMatch(/\) : offline \|\| dock \? \(\s*<>\s*\{offline\}\s*\{dock\}\s*<\/>\s*\) : null/)
  })

  it('the DS card at the top: never offline (the foot line says it), never while sending; only refused actions, and the queue page\'s "Everything is recorded"', () => {
    expect(view).toContain('const banner = frame.operator && topCardShows(frame) ? (')
    expect(topCardShows({ online: false, pending: 4 })).toBe(false)
    expect(topCardShows({ online: false, pending: 1, refused: 2 })).toBe(false)
    expect(topCardShows({ online: true, pending: 3 })).toBe(false)
    expect(topCardShows({ online: true, pending: 0 })).toBe(false)
    expect(topCardShows({ online: true, pending: 1, refused: 1 })).toBe(true)
    expect(topCardShows({ online: true, pending: 0, showSynced: true })).toBe(true)
    expect(topCardShows({ online: true, pending: 2, showSynced: true })).toBe(false)
    expect(topCardShows({ online: true, pending: 0, refused: Number.NaN })).toBe(false)
    // "Open queue" (the refused actions' one door) stays on the card.
    expect(view).toContain("onOpenQueue={frame.queueButton ? () => send({ type: 'queue' }) : undefined}")
  })

  it('the words: the catalogue in the floor app\'s namespaces, en + it (BASE\'s) and the Urdu drafts (the floor\'s)', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-offline')
    // pin moved (fix round 21 Dec, FR-4 R3 #11): one line per device — phone, tablet, device
    expect(Object.keys(CATALOGUE.en['floor-offline']!).sort()).toEqual(['line.device', 'line.phone', 'line.tablet', 'wait'])
    expect(URDU['floor-offline']).toEqual({
      'line.phone': 'نیٹ ورک نہیں ہے۔ آپ کا کام اس فون میں محفوظ ہے۔',
      'line.tablet': 'نیٹ ورک نہیں ہے۔ آپ کا کام اس ٹیبلٹ میں محفوظ ہے۔',
      'line.device': 'نیٹ ورک نہیں ہے۔ آپ کا کام اس ڈیوائس میں محفوظ ہے۔',
      wait: 'انتظار میں',
    })
  })
})
