'use client'

import { useEffect, useRef, type AudioHTMLAttributes, type ReactElement, type RefObject, type SyntheticEvent, type VideoHTMLAttributes } from 'react'
import { useStoreAddress } from './StoreImage'

/**
 * FR-10 (fix round 2026-12-21, R3 #4) — the web's ONE sound or film of a stored file (`<audio>`, `<video>`): StoreImage's rule
 * (useStoreAddress) for media. A signed address lives 60 seconds; a sound is pressed minutes after its page read it, and a film asks the
 * store again while it plays (a range at a time, a loop). Before, an instruction's video, a request's voice note and a chat's voice note
 * were handed the address of the read and went dead after the minute (a 403: no sound, no film, no word). So:
 *
 *   drawn   a live address is given as is (any other address too: `blob:`, `data:`, a page of this app; the local store's bare path
 *           through this app's `/api`).
 *   dead    an address already over when drawn is never handed to the element: a fresh one of the same file is read first (fresh.ts:
 *           the read that named it, asked again once for every part of it); meanwhile the element has no address.
 *   play    a press on play (the part's own button: `play`; the element's own controls or autoplay: `onPlay`) while the address is dead
 *           by now: the element waits, a fresh address is read, then it plays — one press, as the person meant it.
 *   failed  an element that fails anyway (a 403: a clock set wrong, the address died mid-film) asks a fresh one ONCE and goes on
 *           (playing again if it was playing); a second failure is final and the caller's own `onError` hears it.
 */
export interface StoreMediaState {
  /** The address to give the element now (undefined while a fresh one is read). */
  readonly url: string | undefined
  readonly phase: 'draw' | 'asking' | 'gone'
  /** A press on the part's own play button: a dead address is renewed first (the element plays once it comes), else it plays now. */
  readonly play: (element: HTMLMediaElement | null) => Promise<void>
  /** The element's own play began (its controls, autoplay): a dead address pauses it, is renewed, and the element plays once it comes. */
  readonly onPlay: (element: HTMLMediaElement) => void
  /** The element failed to load: true when a fresh address is read (once), false when that is final (tell the caller). */
  readonly failed: (element?: HTMLMediaElement | null) => boolean
}

/** The ONE rule of a stored file's sound or film (see the file's head); `element` is the part's own ref to its `<audio>` / `<video>`. */
export function useStoreMedia(src: string | null | undefined, element: RefObject<HTMLMediaElement | null>): StoreMediaState {
  const { url, phase, failed: failedAddress, renew } = useStoreAddress(src)
  // A play asked while the fresh address was read: it plays once that address is given to the element (or none came: as given).
  const playNext = useRef(false)
  useEffect(() => {
    if (phase === 'gone') playNext.current = false
    if (!playNext.current || phase !== 'draw' || !url) return
    playNext.current = false
    void element.current?.play()?.catch(() => undefined)
  }, [url, phase, element])

  const play = (target: HTMLMediaElement | null): Promise<void> => {
    if (!target) return Promise.resolve()
    if (renew()) {
      playNext.current = true
      return Promise.resolve()
    }
    return target.play()
  }
  const onPlay = (target: HTMLMediaElement): void => {
    if (!renew()) return
    playNext.current = true
    target.pause()
  }
  const failed = (target?: HTMLMediaElement | null): boolean => {
    const again = failedAddress()
    if (again && target && !target.paused) playNext.current = true
    return again
  }
  return { url, phase, play, onPlay, failed }
}

type MediaProps<E extends HTMLMediaElement, A> = Omit<A, 'src' | 'ref'> & {
  readonly src?: string | null
  readonly onError?: (event: SyntheticEvent<E, Event>) => void
  readonly onPlay?: (event: SyntheticEvent<E, Event>) => void
}

/** The caller's attributes in the caller's order, `src` the address to give now, `onPlay` / `onError` through the rule first. */
function mediaAttributes<E extends HTMLMediaElement>(props: object, media: StoreMediaState, element: RefObject<E | null>): Record<string, unknown> {
  const { onError, onPlay } = props as { onError?: (event: SyntheticEvent<E, Event>) => void; onPlay?: (event: SyntheticEvent<E, Event>) => void }
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(props)) if (name !== 'onError' && name !== 'onPlay') out[name] = name === 'src' ? media.url : value
  out.ref = element
  out.onPlay = (event: SyntheticEvent<E, Event>) => {
    media.onPlay(event.currentTarget)
    onPlay?.(event)
  }
  out.onError = (event: SyntheticEvent<E, Event>) => {
    if (!media.failed(event.currentTarget)) onError?.(event)
  }
  return out
}

/** A stored file's sound with the element's own controls (a request's voice note). */
export function StoreAudio(props: MediaProps<HTMLAudioElement, AudioHTMLAttributes<HTMLAudioElement>>): ReactElement {
  const element = useRef<HTMLAudioElement>(null)
  const media = useStoreMedia(props.src, element)
  return <audio {...(mediaAttributes(props, media, element) as AudioHTMLAttributes<HTMLAudioElement>)} />
}

/** A stored file's film (an instruction step's short video: muted, looping, playing by itself). */
export function StoreVideo(props: MediaProps<HTMLVideoElement, VideoHTMLAttributes<HTMLVideoElement>>): ReactElement {
  const element = useRef<HTMLVideoElement>(null)
  const media = useStoreMedia(props.src, element)
  return <video {...(mediaAttributes(props, media, element) as VideoHTMLAttributes<HTMLVideoElement>)} />
}
