'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Pause, Play } from 'lucide-react'
import { useT } from '../../../i18n/provider'
import { useFileLink } from '../../card/use-thumbnails'
import { useStoreMedia } from '../../../store-address/StoreMedia' // FR-10 (R3 #4): the link lives 60 s — renewed before a play
import { landedLength, mss, PROBE_AT, progressOf } from '../model'
import { SpeedButton } from './SpeedButton'
import '../voice.css'

/**
 * One note plays at a time in the whole page (prototype app.js :121): a new play stops every other note. FR-24 (review N11 of FR-10b):
 * the one playing is paused, AND a note still waiting for its fresh address lets that play go (useStoreMedia `cancel`) — before, it
 * was already paused, so the pause did nothing and it started too when its address came: two notes at once.
 */
const notes = new Set<{ stop: () => void }>()

/**
 * owr-s1-5 step 5.2 (prototype chat.js :56, app.js :121; css v2.css :564-569) — a voice note in a bubble: the round primary play / pause
 * (34; floor 50), the bars that fill while it plays, the time "0:06" (tabular) — the length comes from the file's metadata
 * (`<audio preload="metadata">`, answer 1: no length in any answer); until it loads, the bars without a time. Space / Enter play.
 * owr-s1-23 (look r6 r7 cv-C3): the length the file kept (`seconds`: the office's read; the portal's since owr-s1-25) comes first — then
 * the file is not probed; a note without it (sent before owr-s1-23) still reads its length from the file.
 * FR-10 (fix round 2026-12-21, R3 #4): the link is read once (useFileLink) and its signed address lives 60 seconds — a note pressed
 * minutes later had a dead address (no sound). Now the ONE media rule (lib/store-address/StoreMedia.tsx useStoreMedia): a press on a
 * dead link renews it first, then plays (one press); a note that fails anyway asks a fresh address once.
 */
export function VoiceBubble({ fileId, door = 'office', seconds }: { fileId: string; door?: 'office' | 'portal' | 'floor'; seconds?: number | null | undefined }): ReactElement {
  const t = useT('record-thread-card')
  const link = useFileLink(fileId)
  const audio = useRef<HTMLAudioElement>(null)
  const media = useStoreMedia(link, audio) // FR-10 (R3 #4)
  const src = media.url // the address the element is given now (none while a fresh one is read)
  const [playing, setPlaying] = useState(false)
  const kept = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : null
  const [length, setLength] = useState<number | null>(kept)
  const [at, setAt] = useState(0)
  // A renewed address starts at the element's default speed: atSpeed sets both.
  // FR-24 (review N11): this note in the page's set; its `stop` uses this draw's rule.
  const note = useRef<{ stop: () => void }>({ stop: () => undefined })
  note.current.stop = () => {
    media.cancel()
    const element = audio.current
    if (element && !element.paused) element.pause()
  }
  useEffect(() => {
    const self = note.current
    notes.add(self)
    return () => {
      notes.delete(self)
    }
  }, [])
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
    if (length !== null && !probing.current) return // FR-10 (R3 #4): a renewed address loads the same note again — its length is known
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
    if (!element || !link || probing.current) return
    if (!element.paused) return element.pause()
    for (const other of notes) if (other !== note.current) other.stop() // FR-24 (N11): the one playing, and one still waiting
    // FR-10 (R3 #4): a link that died since it was read is renewed first, then the note plays (useStoreMedia `play`).
    void media.play(element).catch(() => setPlaying(false))
  }
  const progress = progressOf(at, length)
  return (
    <div className={`fw-rt-wvoice is-${door}${playing ? ' is-playing' : ''}`}>
      <button type="button" className="fw-rt-voice-play" aria-label={t(playing ? 'voice.stop' : 'voice.play')} aria-pressed={playing} disabled={!link} onClick={toggle}>
        {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
      </button>
      <span className="fw-rt-bars" aria-hidden="true">
        <i style={{ inlineSize: `${Math.round(progress * 100)}%` }} />
      </span>
      <span className="fw-rt-voice-sec">{mss(playing || at > 0 ? at : length)}</span>
      {link ? (
        <audio
          ref={audio}
          src={src}
          preload="metadata"
          hidden
          onError={(event) => media.failed(event.currentTarget) /* FR-10 (R3 #4): a fresh address once; a second failure is final */}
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
          onPlaying={() => media.playing() /* FR-10 review S2: a fresh address that plays gives the one retry back */}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false)
            setAt(0)
          }}
        />
      ) : null}
      {link ? <SpeedButton audio={audio} words={{ t, key: 'voice.speed' }} /> : null}
    </div>
  )
}
