import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { heldSeconds, startVoice, voiceTypeOf, type VoiceEnv, type VoiceTake } from './voice-core'

/**
 * owr-s1-5 step 5.1 — THE ONE recorder, with a fake MediaRecorder in Node: no API → failed; it stops by itself at `maxSeconds` (120 the
 * chat, 60 the floor); the stream's tracks are stopped every way it ends; the measured length is never over `maxSeconds`; a cancel keeps
 * nothing. The floor's VoiceCapture is a thin wrapper on it (look, words and 60 s unchanged).
 */
class FakeTrack {
  stopped = false
  stop() {
    this.stopped = true
  }
}

function fakeEnv(options: { types?: readonly string[]; refuse?: boolean } = {}) {
  const tracks = [new FakeTrack()]
  const timers: Array<{ run: () => void; ms: number; id: number }> = []
  let clock = 1_000_000
  const recorders: FakeRecorder[] = []
  class FakeRecorder {
    static isTypeSupported(type: string) {
      return (options.types ?? ['audio/webm;codecs=opus']).includes(type)
    }
    state: 'inactive' | 'recording' = 'inactive'
    ondataavailable: ((event: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    constructor(
      readonly stream: unknown,
      readonly options: { mimeType: string },
    ) {
      recorders.push(this)
    }
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['voice'], { type: this.options.mimeType }) })
      this.onstop?.()
    }
  }
  const env: VoiceEnv = {
    Recorder: FakeRecorder as unknown as NonNullable<VoiceEnv['Recorder']>,
    getUserMedia: async () => {
      if (options.refuse) throw new Error('NotAllowedError')
      return { getTracks: () => tracks } as unknown as MediaStream
    },
    setTimeout: (run, ms) => {
      const id = timers.length + 1
      timers.push({ run, ms, id })
      return id
    },
    clearTimeout: () => undefined,
    now: () => clock,
  }
  return { env, tracks, timers, recorders, advance: (ms: number) => (clock += ms) }
}

describe('the ONE recorder', () => {
  it('no recorder in this browser, no type it can record, or the microphone refused: failed (nothing opened)', async () => {
    let failed = 0
    const none: VoiceEnv = { setTimeout: () => 0, clearTimeout: () => undefined, now: () => 0 }
    expect(await startVoice(none, { maxSeconds: 120, onDone: () => undefined, onFailed: () => (failed += 1) })).toBeNull()
    expect(await startVoice(fakeEnv({ types: [] }).env, { maxSeconds: 120, onDone: () => undefined, onFailed: () => (failed += 1) })).toBeNull()
    expect(await startVoice(fakeEnv({ refuse: true }).env, { maxSeconds: 120, onDone: () => undefined, onFailed: () => (failed += 1) })).toBeNull()
    expect(failed).toBe(3)
  })

  it('stops by itself at maxSeconds — 120 for the chat, 60 for the floor — and releases the microphone', async () => {
    for (const maxSeconds of [120, 60]) {
      const fake = fakeEnv()
      let done: VoiceTake | null = null
      let until = 0
      await startVoice(fake.env, { maxSeconds, onStart: (at) => (until = at), onDone: (take) => (done = take), onFailed: () => undefined })
      expect(fake.timers[0]!.ms).toBe(maxSeconds * 1000)
      expect(until).toBe(1_000_000 + maxSeconds * 1000)
      fake.advance(maxSeconds * 1000 + 900)
      fake.timers[0]!.run()
      expect(done).not.toBeNull()
      expect(done!.seconds).toBeLessThanOrEqual(maxSeconds)
      expect(done!.type).toBe('audio/webm;codecs=opus')
      expect(fake.tracks.every((track) => track.stopped)).toBe(true)
    }
  })

  it('Stop keeps the note (its length measured); cancel keeps nothing; both release the microphone', async () => {
    const kept = fakeEnv()
    let take: VoiceTake | null = null
    const session = await startVoice(kept.env, { maxSeconds: 120, onDone: (done) => (take = done), onFailed: () => undefined })
    kept.advance(6_400)
    session!.stop()
    expect(take!.seconds).toBe(6)
    expect(kept.tracks[0]!.stopped).toBe(true)
    const dropped = fakeEnv()
    let called = false
    const other = await startVoice(dropped.env, { maxSeconds: 120, onDone: () => (called = true), onFailed: () => undefined })
    other!.cancel()
    expect(called).toBe(false)
    expect(dropped.tracks[0]!.stopped).toBe(true)
  })

  it('the length: whole seconds, at least 1, never over maxSeconds; the type pick as the floor had it', () => {
    expect(heldSeconds(0, 400, 120)).toBe(1)
    expect(heldSeconds(0, 7_400, 120)).toBe(7)
    expect(heldSeconds(0, 500_000, 120)).toBe(120)
    expect(voiceTypeOf((type) => type === 'audio/mp4')).toBe('audio/mp4')
    expect(voiceTypeOf(() => false)).toBeNull()
  })

  it("ONE MediaRecorder in the app: only the core opens one; the floor's VoiceCapture draws the hook, keeps VOICE_SECONDS (60) as its default", () => {
    const parts = readFileSync(new URL('../../floor/tasks/machine/view/MediaParts.tsx', import.meta.url), 'utf8')
    expect(parts).not.toContain('new MediaRecorder')
    expect(parts).toContain('export function VoiceCapture({ t, onVoice, onCancel, maxSeconds = VOICE_SECONDS }')
    expect(parts).toContain('const voice = useVoiceRecorder({ maxSeconds })')
    const depth = readFileSync(new URL('../../floor/tasks/machine/depth.ts', import.meta.url), 'utf8')
    expect(depth).toContain('export const VOICE_SECONDS = 60')
    expect(depth).toContain("export { voiceTypeOf } from '../../../lib/voice/voice-core'")
  })
})
