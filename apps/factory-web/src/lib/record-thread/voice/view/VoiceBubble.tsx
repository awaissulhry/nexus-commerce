'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Pause, Play } from 'lucide-react'
import { useT } from '../../../i18n/provider'
import { useFileLink } from '../../card/use-thumbnails'
import { mss, progressOf } from '../model'
import '../voice.css'

/** One note plays at a time in the whole page (prototype app.js :121): a new play pauses the one before. */
let playingNow: HTMLAudioElement | null = null

/**
 * owr-s1-5 step 5.2 (prototype chat.js :56, app.js :121; css v2.css :564-569) — a voice note in a bubble: the round primary play / pause
 * (34; floor 50), the bars that fill while it plays, the time "0:06" (tabular) — the length comes from the file's metadata
 * (`<audio preload="metadata">`, answer 1: no length in any answer); until it loads, the bars without a time. Space / Enter play.
 */
export function VoiceBubble({ fileId, door = 'office' }: { fileId: string; door?: 'office' | 'portal' | 'floor' }): ReactElement {
  const t = useT('record-thread-card')
  const src = useFileLink(fileId)
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [length, setLength] = useState<number | null>(null)
  const [at, setAt] = useState(0)
  useEffect(
    () => () => {
      if (playingNow === audio.current) playingNow = null
    },
    [],
  )
  const toggle = () => {
    const element = audio.current
    if (!element || !src) return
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
          onLoadedMetadata={(event) => setLength(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : null)}
          onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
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
