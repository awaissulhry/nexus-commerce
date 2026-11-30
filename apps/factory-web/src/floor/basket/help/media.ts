import { decodedSeconds } from '../../../lib/voice/voice-core'
import { VOICE_SECONDS } from '../../tasks/machine/depth'
import { voiceSeconds } from './model'

/**
 * owb-fl8 — a voice note's length for the server (server B: required for audio, at most 120 s). The browser decodes the note it
 * just recorded (a recorded WebM often says "Infinity" in an <audio> element, the decoded buffer never does); when it cannot, the
 * time the recorder was open stands in. Nothing leaves the phone here.
 * owr-s1-5 (5.1): the decoding is the app's ONE recorder's (lib/voice `decodedSeconds`); this floor rule (fallback ≤ VOICE_SECONDS,
 * 1 … 120 s) is unchanged.
 */
export async function measureVoice(blob: Blob, openedAt: number, now: number = Date.now()): Promise<number> {
  const fallback = Math.min(VOICE_SECONDS, Math.max(1, (now - openedAt) / 1000))
  return voiceSeconds(await decodedSeconds(blob), fallback)
}
