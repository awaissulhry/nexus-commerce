'use client'

import { useEffect, useRef, useState } from 'react'
import { CameraOff, Check, CloudUpload, X } from 'lucide-react'
import type { CameraScanner } from '@nexus/ui/floor'
import '../../../../scan/view/basket-scan.css'
import './box.css'

/**
 * The camera of the packing page: it stays on, each code it reads goes to `onCode` once (the same code again only after a moment, so a card
 * held still is one scan). The answer to the last scan stands on the picture: green "in the box", a cloud "saved on this phone", red with
 * what to do. While a window is open (the weight, another piece) it rests: nothing goes in behind a window.
 */
export interface CameraSaid {
  readonly tone: 'good' | 'saved' | 'bad'
  readonly title: string
  readonly body?: string | null
  /** A new answer is said again by a screen reader, also when its words are the same. */
  readonly at: number
}

const REPEAT_MS = 2500

export function PackCamera({ camera, resting, hint, said, onCode, label }: { readonly camera?: CameraScanner; readonly resting: boolean; readonly hint: string; readonly said: CameraSaid | null; readonly onCode: (code: string) => void; readonly label: string }) {
  const video = useRef<HTMLVideoElement | null>(null)
  const last = useRef<{ code: string; at: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const send = useRef(onCode)
  send.current = onCode
  const rest = useRef(resting)
  rest.current = resting

  useEffect(() => {
    if (!camera || !video.current) return
    let stop: (() => void) | null = null
    let live = true
    camera
      .start(video.current, (code) => {
        if (rest.current) return
        const now = Date.now()
        if (last.current && last.current.code === code && now - last.current.at < REPEAT_MS) {
          // Still in front of the camera: the moment starts again, so it never counts twice.
          last.current = { code, at: now }
          return
        }
        last.current = { code, at: now }
        send.current(code)
      })
      .then(
        (stopper) => {
          if (live) stop = stopper
          else stopper()
        },
        () => live && setFailed(true),
      )
    return () => {
      live = false
      stop?.()
    }
  }, [camera])

  const off = failed || !camera
  return (
    <section className="fw-bscan-cam fw-px-cam" data-off={off ? 'true' : undefined} data-tone={said?.tone} aria-label={label}>
      <video ref={video} className="fw-bscan-video" muted playsInline aria-hidden="true" />
      <span className="fw-bscan-frame" aria-hidden="true">
        {off ? <CameraOff className="fw-bscan-off" /> : <span className="fw-bscan-laser" />}
      </span>
      {said ? null : <span className="fw-bscan-hint">{hint}</span>}
      <span role="status" aria-live="assertive" className="fw-px-said-place">
        {said ? (
          <span key={said.at} className="fw-px-said" data-tone={said.tone}>
            <span className="fw-px-said-icon" aria-hidden="true">
              {said.tone === 'good' ? <Check /> : said.tone === 'saved' ? <CloudUpload /> : <X />}
            </span>
            <span className="fw-px-said-words">
              <strong>{said.title}</strong>
              {said.body ? <span>{said.body}</span> : null}
            </span>
          </span>
        ) : null}
      </span>
    </section>
  )
}
