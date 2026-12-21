import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../i18n/messages'
import { render } from '../parts/testing'
import { CHAT_VOICE_SECONDS, mss, progressOf, showsMic, voiceContentType, voiceName } from './model'
import { VoiceBar } from './view/VoiceBar'
import { VoiceBubble } from './view/VoiceBubble'

/**
 * owr-s1-5 step 5.2 — the chat's voice notes: "m:ss", the 120 s chat limit (the server's), the bars' progress, the mic ↔ Send by the
 * text, one note plays at a time, the recording bar's words (en + it; office "tu", portal "voi"), the dot still for "reduce motion".
 */
describe('voice notes in the chat', () => {
  it('m:ss, the limit, the progress', () => {
    expect(mss(6)).toBe('0:06')
    expect(mss(119.6)).toBe('2:00')
    expect(mss(65)).toBe('1:05')
    expect(mss(null)).toBeNull()
    expect(mss(Number.POSITIVE_INFINITY)).toBeNull()
    expect(CHAT_VOICE_SECONDS).toBe(120)
    expect(progressOf(3, 6)).toBe(0.5)
    expect(progressOf(9, 6)).toBe(1)
    expect(progressOf(3, null)).toBe(0)
  })
  it('the mic stands where Send stands while the box is empty; a file or a word shows Send', () => {
    expect(showsMic({ body: '  ', voice: true })).toBe(true)
    expect(showsMic({ body: 'a', voice: true })).toBe(false)
    expect(showsMic({ body: '', hasFiles: true, voice: true })).toBe(false)
    expect(showsMic({ body: '', voice: false })).toBe(false)
  })
  it('the file: its name (no person) and the type the server takes', () => {
    expect(voiceName('audio/webm;codecs=opus', new Date('2026-11-30T09:41:02Z'))).toBe('voice-20261130094102.webm')
    expect(voiceName('audio/mp4', new Date('2026-11-30T09:41:02Z'))).toBe('voice-20261130094102.m4a')
    expect(voiceContentType('audio/webm;codecs=opus')).toBe('audio/webm')
  })
  it('the recording bar: red dot · "Recording…" · bars · × Stop and delete · Send (en + it, office and portal forms)', () => {
    const office = render(createElement(VoiceBar, { door: 'office', onSend: () => undefined, onCancel: () => undefined }))
    expect(office).toContain('fw-rt-recdot')
    expect(office).toContain('Recording…')
    expect(office).toContain('aria-label="Stop and delete the recording"')
    expect(office).toContain('aria-label="Send the voice message"')
    expect(render(createElement(VoiceBar, { door: 'portal', onSend: () => undefined, onCancel: () => undefined }), 'it')).toContain('aria-label="Fermate ed eliminate la registrazione"')
    expect(render(createElement(VoiceBar, { door: 'office', onSend: () => undefined, onCancel: () => undefined }), 'it')).toContain('aria-label="Ferma ed elimina la registrazione"')
    for (const locale of ['en', 'it'] as const) for (const key of ['voice.play', 'voice.stop', 'voice.label']) expect(CATALOGUE[locale]['record-thread-card']![key], `${locale} ${key}`).toBeTruthy()
  })
  it('one note plays at a time; Esc in the bar deletes the recording; reduce motion stills the dot and the bars', () => {
    const bubble = readFileSync(new URL('./view/VoiceBubble.tsx', import.meta.url), 'utf8')
    // FR-24 (review N11): every other note stops — the one playing, and one still waiting for its fresh address (one-note.vitest.test.ts)
    expect(bubble).toContain('for (const other of notes) if (other !== note.current) other.stop()')
    expect(bubble).toContain('preload="metadata"')
    const bar = readFileSync(new URL('./view/VoiceBar.tsx', import.meta.url), 'utf8')
    expect(bar).toContain("if (event.key !== 'Escape') return")
    expect(bar).toContain('useVoiceRecorder({ maxSeconds: CHAT_VOICE_SECONDS })')
    const css = readFileSync(new URL('./voice.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.fw-rt-recdot,\s*\.fw-rt-bars\.is-rec > i \{\s*animation: none;/)
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
  // owr-s1-11 (look r6 r7 r33; prototype chat.js:56 `0:${secs}`, :140 `.cd-rec`, v2.css:534-538, :545): the time after the bars; the bars
  // fill what the time leaves; the recording bar is the whole row wide (the moving bars fill it, × and send at its end).
  it('the time shows for a WebM note too (no length in its head: the browser reads to the end once, then back to 0:00)', () => {
    const bubble = readFileSync(new URL('./view/VoiceBubble.tsx', import.meta.url), 'utf8')
    // owr-s1-17 (look r6 r7 cv-C3): a probe already running finishes on the time it landed on (`landedLength`), from `seeked` too.
    expect(bubble).toContain('if (total === Number.POSITIVE_INFINITY) {')
    expect(bubble).toContain('element.currentTime = PROBE_AT')
    expect(bubble).toContain('const landed = landedLength(element.currentTime)')
    expect(bubble).toContain('if (probing.current) lengthOf(event.currentTarget)')
    expect(bubble).toContain('onDurationChange={(event) => lengthOf(event.currentTarget)}')
    expect(bubble).toContain('if (probing.current) return lengthOf(event.currentTarget)')
    const css = readFileSync(new URL('./voice.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-rt-voice-sec \{\s*flex: none;\s*font-size: 11\.5px;\s*color: var\(--nds-text-2\);\s*font-variant-numeric: tabular-nums;\s*\}/)
    expect(css).toMatch(/\.fw-rt-voicebar \{\s*flex: 1 1 auto;\s*inline-size: 100%;/)
  })

  it('owr-s1-23: the length the file kept shows at once ("0:08", whole seconds) and the file is then not probed; without it, no time', () => {
    expect(render(createElement(VoiceBubble, { fileId: 'f1', seconds: 8 }))).toMatch(/<span class="fw-rt-voice-sec">0:08<\/span>/)
    expect(render(createElement(VoiceBubble, { fileId: 'f1', seconds: 77 }))).toMatch(/<span class="fw-rt-voice-sec">1:17<\/span>/)
    expect(render(createElement(VoiceBubble, { fileId: 'f1' }))).toMatch(/<span class="fw-rt-voice-sec"><\/span>/)
    expect(render(createElement(VoiceBubble, { fileId: 'f1', seconds: null }))).toMatch(/<span class="fw-rt-voice-sec"><\/span>/)
    const bubble = readFileSync(new URL('./view/VoiceBubble.tsx', import.meta.url), 'utf8')
    expect(bubble).toContain('const [length, setLength] = useState<number | null>(kept)')
    expect(bubble).toMatch(/const lengthOf = \(element: HTMLAudioElement\) => \{\s*if \(kept !== null\) return/)
    // The office message row hands the kept length to the bubble.
    const row = readFileSync(new URL('../card/view/MessageRow.tsx', import.meta.url), 'utf8')
    expect(row).toContain('<VoiceBubble key={file.id} fileId={file.id} seconds={file.seconds} />')
  })
})
