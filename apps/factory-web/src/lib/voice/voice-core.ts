/**
 * owr-s1-5 step 5.1 (common § 8 "ONE recorder"; lead 68's settle; S5's yes on 3 conditions) — THE voice recorder of the app, moved out of the
 * floor's VoiceCapture (fw/floor/tasks/machine/view/MediaParts.tsx), which now draws it with its own look, words and limit. One
 * `MediaRecorder` for every door: the floor's (60 s on the machine page; each floor use passes its own `maxSeconds`), the chat's
 * (120 s: the server's limit, S1-contract § 4). The microphone is asked for only on Start; the recording stops by itself at `maxSeconds`;
 * the microphone is released as soon as the note is taken, cancelled, or the part goes away. This file is the pure core (no React):
 * the hook is use-voice-recorder.ts.
 */
export type VoiceStage = 'idle' | 'recording' | 'done' | 'failed'

/** What this browser records a voice note as, in order of preference (the API's AUDIO types); null: it cannot. */
export function voiceTypeOf(supported: (type: string) => boolean): string | null {
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'].find(supported) ?? null
}

/** A note taken: its bytes, its type, when the microphone opened and how long it ran (whole seconds, 1 … maxSeconds). */
export interface VoiceTake {
  readonly blob: Blob
  readonly type: string
  readonly openedAt: number
  readonly seconds: number
}

/** What the recorder needs of the browser (a fake one in a unit test). */
export interface VoiceEnv {
  readonly Recorder?: (new (stream: MediaStream, options: { mimeType: string }) => MediaRecorder) & { isTypeSupported(type: string): boolean }
  readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  readonly setTimeout: (run: () => void, ms: number) => number
  readonly clearTimeout: (id: number) => void
  readonly now: () => number
}

/** The page's browser, or what it lacks (a server render, an old browser): then every start fails. */
export function browserVoiceEnv(): VoiceEnv {
  const hasWindow = typeof window !== 'undefined'
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
  return {
    ...(typeof MediaRecorder !== 'undefined' ? { Recorder: MediaRecorder } : {}),
    ...(media?.getUserMedia ? { getUserMedia: (constraints: MediaStreamConstraints) => media.getUserMedia(constraints) } : {}),
    setTimeout: (run, ms) => (hasWindow ? window.setTimeout(run, ms) : 0),
    clearTimeout: (id) => (hasWindow ? window.clearTimeout(id) : undefined),
    now: () => Date.now(),
  }
}

/** A recording under way: stop it (the note is kept) or cancel it (nothing kept). */
export interface VoiceSession {
  readonly stop: () => void
  readonly cancel: () => void
}

/** The length the recorder measured: whole seconds, at least 1, at most `maxSeconds`. */
export const heldSeconds = (openedAt: number, now: number, maxSeconds: number): number => Math.min(maxSeconds, Math.max(1, Math.round((now - openedAt) / 1000)))

/**
 * Starts one recording (no React): asks for the microphone, records in the first supported type, stops by itself after `maxSeconds`,
 * releases the microphone when it ends. `onDone` gets the note; `onFailed` when the browser cannot or the person refused. Null: failed.
 */
export async function startVoice(env: VoiceEnv, options: { readonly maxSeconds: number; readonly onStart?: (until: number) => void; readonly onDone: (take: VoiceTake) => void; readonly onFailed: () => void }): Promise<VoiceSession | null> {
  const Recorder = env.Recorder
  const type = Recorder ? voiceTypeOf((candidate) => Recorder.isTypeSupported(candidate)) : null
  if (!Recorder || !type || !env.getUserMedia) {
    options.onFailed()
    return null
  }
  let stream: MediaStream | null = null
  const release = () => {
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
  }
  let opened: MediaStream
  try {
    opened = await env.getUserMedia({ audio: true, video: false })
  } catch {
    options.onFailed()
    return null
  }
  stream = opened
  const chunks: Blob[] = []
  let kept = true
  let timer: number | null = null
  const take = new Recorder(opened, { mimeType: type })
  const openedAt = env.now()
  take.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  }
  take.onstop = () => {
    if (timer !== null) env.clearTimeout(timer)
    timer = null
    release()
    if (kept) options.onDone({ blob: new Blob(chunks, { type }), type, openedAt, seconds: heldSeconds(openedAt, env.now(), options.maxSeconds) })
  }
  take.start()
  options.onStart?.(openedAt + options.maxSeconds * 1000)
  timer = env.setTimeout(() => {
    if (take.state === 'recording') take.stop()
  }, options.maxSeconds * 1000)
  return {
    stop: () => {
      if (take.state === 'recording') take.stop()
    },
    cancel: () => {
      kept = false
      if (take.state === 'recording') take.stop()
      else release()
    },
  }
}

/**
 * Decodes a recorded note to read its real length (a recorded WebM often says "Infinity" in an <audio> element; the decoded buffer never
 * does); null when this browser cannot decode it. Nothing leaves the device.
 */
export async function decodedSeconds(blob: Blob): Promise<number | null> {
  try {
    const Context = typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
    if (!Context) return null
    const context = new Context()
    try {
      const buffer = await context.decodeAudioData(await blob.arrayBuffer())
      return Number.isFinite(buffer.duration) && buffer.duration > 0 ? buffer.duration : null
    } finally {
      void context.close()
    }
  } catch {
    return null
  }
}

/** A note's length for the server's check: decoded when the browser can, else the time the microphone was open; 1 … maxSeconds. */
export async function measureVoice(blob: Blob, openedAt: number, maxSeconds: number, now: number = Date.now()): Promise<number> {
  const decoded = await decodedSeconds(blob)
  const value = decoded ?? (now - openedAt) / 1000
  return Math.min(maxSeconds, Math.max(1, Math.round(value)))
}

