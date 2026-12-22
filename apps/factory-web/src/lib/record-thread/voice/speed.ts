import { useSyncExternalStore } from 'react'

/** How fast a voice message plays: 1× · 1.5× · 2×, one speed for every voice message on this device, kept for the next one. */
export const VOICE_SPEEDS = [1, 1.5, 2] as const
export type VoiceSpeed = (typeof VOICE_SPEEDS)[number]
export const nextSpeed = (now: VoiceSpeed): VoiceSpeed => VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(now) + 1) % VOICE_SPEEDS.length]!
export const speedOf = (kept: unknown): VoiceSpeed => VOICE_SPEEDS.find((speed) => String(speed) === String(kept)) ?? 1

const KEY = 'factory.voice.speed'
let speed: VoiceSpeed | null = null
const listeners = new Set<() => void>()

const read = (): VoiceSpeed => {
  if (speed === null) {
    try {
      speed = speedOf(window.localStorage.getItem(KEY))
    } catch {
      speed = 1 // a browser that keeps nothing: the usual speed
    }
  }
  return speed
}

export function setVoiceSpeed(to: VoiceSpeed): void {
  speed = to
  try {
    window.localStorage.setItem(KEY, String(to))
  } catch {
    // It holds for this page.
  }
  for (const told of listeners) told()
}

const subscribe = (told: () => void) => {
  listeners.add(told)
  return () => listeners.delete(told)
}
/** The speed of this device (1 on the server and before the page knows). */
export const useVoiceSpeed = (): VoiceSpeed => useSyncExternalStore(subscribe, read, () => 1)

/** The element plays at this speed, also after its address was renewed (a new source starts at the default speed). */
export function atSpeed(element: HTMLAudioElement | null, to: VoiceSpeed): void {
  if (!element) return
  element.defaultPlaybackRate = to
  element.playbackRate = to
}
