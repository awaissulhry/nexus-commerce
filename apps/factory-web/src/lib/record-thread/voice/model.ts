/**
 * owr-s1-5 step 5.2 (design § 5e row 6; prototype chat.js :56 the voice bubble, :140 the recording bar; S1-contract § 4) — the chat's voice
 * notes without a screen: the chat's limit (120 s, the server's: the upload announces the length, the server refuses more), the time
 * as "0:06" (tabular), how far a playing note is. Pure.
 */
export const CHAT_VOICE_SECONDS = 120

/** "0:06", "1:59"; null while the length is not known (the bubble then shows its bars without a time). */
export function mss(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** How far a playing note is, 0 … 1 (no length known: 0). */
export function progressOf(current: number, total: number | null | undefined): number {
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) return 0
  return Math.min(1, Math.max(0, current / total))
}

/**
 * owr-s1-17 (look r6 r7 cv-C3): a recorder's WebM carries no length, so the bubble asks for a time far past the end (`PROBE_AT`); the
 * browser lands on the note's last moment. The time it landed on is the length — unless it is still (about) the asked time (not landed
 * yet) or nothing (no data). Pure.
 */
export const PROBE_AT = Number.MAX_SAFE_INTEGER
/** No voice note lasts a day: a time past it is the asked time, not a landing (a float near PROBE_AT included). */
const LANDED_MAX = 86_400
export function landedLength(currentTime: number): number | null {
  return Number.isFinite(currentTime) && currentTime > 0 && currentTime < LANDED_MAX ? currentTime : null
}

/** The mic stands where Send stands while the box is empty (no words, no files); typing shows Send (prototype v2.css :581). */
export const showsMic = (box: { readonly body: string; readonly hasFiles?: boolean | undefined; readonly voice: boolean }): boolean => box.voice && box.body.trim() === '' && !box.hasFiles

/** A voice note's file name as the office sees it (no person): "voice-<yyyymmddhhmmss>.<ext>". */
export function voiceName(type: string, at: Date): string {
  const stamp = at.toISOString().slice(0, 19).replace(/[-:T]/g, '')
  const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
  return `voice-${stamp}.${ext}`
}

/** The content type the server takes (the codec part dropped: `audio/webm;codecs=opus` → `audio/webm`). */
export const voiceContentType = (type: string): string => type.split(';')[0]!.trim()
