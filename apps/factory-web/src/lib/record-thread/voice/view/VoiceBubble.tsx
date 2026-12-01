'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Pause, Play } from 'lucide-react'
import { useT } from '../../../i18n/provider'
import { useFileLink } from '../../card/use-thumbnails'
import { landedLength, mss, PROBE_AT, progressOf } from '../model'
import '../voice.css'

/** One note plays at a time in the whole page (prototype app.js :121): a new play pauses the one before. */
let playingNow: HTMLAudioElement | null = null

/**
 * owr-s1-5 step 5.2 (prototype chat.js :56, app.js :121; css v2.css :564-569) — a voice note in a bubble: the round primary play / pause
 * (34; floor 50), the bars that fill while it plays, the time "0:06" (tabular) — the length comes from the file's metadata
 * (`<audio preload="metadata">`, answer 1: no length in any answer); until it loads, the bars without a time. Space / Enter play.
 * owr-s1-23 (look r6 r7 cv-C3): the length the file kept (`seconds`: the office's read; the portal's since owr-s1-25) comes first — then
 * the file is not probed; a note without it (sent before owr-s1-23) still reads its length from the file.
 */
export function VoiceBubble({ fileId, door = 'office', seconds }: { fileId: string; door?: 'office' | 'portal' | 'floor'; seconds?: number | null | undefined }): ReactElement {
  const t = useT('record-thread-card')
  const src = useFileLink(fileId)
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const kept = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : null
  const [length, setLength] = useState<number | null>(kept)
  const [at, setAt] = useState(0)
  useEffect(
    () => () => {
      if (playingNow === audio.current) playingNow = null
    },
    [],
  )
  // owr-s1-11 (look rows r6 r7: "0:08" missing): a note the browser recorded as WebM carries no length in its head, so the metadata says
  // Infinity. Asking for a time far past the end makes the browser read the file to its end; the length is then known and the time goes
  // back to 0:00. While it looks, the played time is not shown.
  // owr-s1-17 (look r6 r7 cv-C3: still no "0:08" after the bars): the seek past the end LANDS on the end — when the browser keeps saying
  // Infinity after it (a recorder's WebM with no index, as every look-copy note), the time it landed on is the note's length; the seek
  // ends in `seeked` as well as in `timeupdate`, so both finish the look.
  const probing = useRef(false)
  const finish = (element: HTMLAudioElement, seconds: number) => {
    setLength(seconds)
    if (probing.current) {
      probing.current = false
      element.currentTime = 0
    }
  }
  const lengthOf = (element: HTMLAudioElement) => {
    if (kept !== null) return
    const total = element.duration
    if (Number.isFinite(total) && total > 0) return finish(element, total)
    if (probing.current) {
      const landed = landedLength(element.currentTime)
      if (landed !== null) finish(element, landed)
      return
    }
    if (total === Number.POSITIVE_INFINITY) {
      probing.current = true
      element.currentTime = PROBE_AT
    }
  }
  const toggle = () => {
    const element = audio.current
    if (!element || !src || probing.current) return
    if (!element.paused) return element.pause()
    if (playingNow && playingNow !== element) playingNow.pause()
    playingNow = element
    void element.play().catch(() => setPlaying(false))
  }
  const progress = progressOf(at, length)
  return (
    <div className={`fw-rt-wvoice is-${door}${playing ? ' is-playing' : ''}`}>
      <button type="button" className="fw-rt-voice-play" aria-label={t(playing ? 'voice.stop' : 'voice.play')} aria-pressed={playing} disabled={!src} onClick={toggle}>
        {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
      </button>
      <span className="fw-rt-bars" aria-hidden="true">
        <i style={{ inlineSize: `${Math.round(progress * 100)}%` }} />
      </span>
      <span className="fw-rt-voice-sec">{mss(playing || at > 0 ? at : length)}</span>
      {src ? (
        <audio
          ref={audio}
          src={src}
          preload="metadata"
          hidden
          onLoadedMetadata={(event) => lengthOf(event.currentTarget)}
          onDurationChange={(event) => lengthOf(event.currentTarget)}
          onSeeked={(event) => {
            if (probing.current) lengthOf(event.currentTarget)
          }}
          onTimeUpdate={(event) => {
            if (probing.current) return lengthOf(event.currentTarget)
            setAt(event.currentTarget.currentTime)
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false)
            setAt(0)
          }}
        />
      ) : null}
    </div>
  )
}
