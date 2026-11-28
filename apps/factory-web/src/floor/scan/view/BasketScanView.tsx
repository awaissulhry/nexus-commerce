'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CameraOff } from 'lucide-react'
import { FloorButton, type CameraScanner } from '@nexus/ui/floor'
import { Input } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import './basket-scan.css'

/**
 * owb-fl-lm1 (look match; P/floor.js floorScan, css v2 `.cam`, `.typeno`) — the phone's Scan page: the basket scan. The camera fills a
 * dark box with the frame and its green line and "Scan a basket" under it (it starts when the page opens and stops when it closes);
 * under it "No camera? Type the basket number" with the field (its grey example "B-0412", owb-fl-lm6) and "→ Open". The prototype's
 * own row of basket cards to tap is its test
 * aid, not a screen part: left out. A tablet keeps today's Scan anything page (lead settle 9). View only: the container routes a code
 * (a basket opens its page; anything else is answered by Scan anything's card, as before).
 */

export interface BasketScanModel {
  readonly frame: FrameModel
  /** The worker notice holds the scans: the camera stays off and the page says why. */
  readonly held?: string | null
}

/** Repeat reads of one code within this time count once (as the DS scan field does). */
const REPEAT_MS = 1500

export function BasketScanView({ model, camera, onCode, onFrame }: { readonly model: BasketScanModel; readonly camera?: CameraScanner; readonly onCode: (code: string) => void; readonly onFrame?: (action: FrameAction) => void }) {
  const tb = useT('floor-basket')
  const t = useT('floor')
  const video = useRef<HTMLVideoElement | null>(null)
  const last = useRef<{ code: string; at: number } | null>(null)
  const [cameraFailed, setCameraFailed] = useState(false)
  const [typed, setTyped] = useState('')
  const send = useRef(onCode)
  send.current = onCode
  const rtl = model.frame.locale === 'ur'

  useEffect(() => {
    if (!camera || model.held || !video.current) return
    let stop: (() => void) | null = null
    let live = true
    camera
      .start(video.current, (code) => {
        const now = Date.now()
        if (last.current && last.current.code === code && now - last.current.at < REPEAT_MS) return
        last.current = { code, at: now }
        send.current(code)
      })
      .then(
        (stopper) => {
          if (live) stop = stopper
          else stopper()
        },
        () => live && setCameraFailed(true),
      )
    return () => {
      live = false
      stop?.()
    }
  }, [camera, model.held])

  const open = (event?: FormEvent) => {
    event?.preventDefault()
    const code = typed.trim()
    if (!code || model.held) return
    setTyped('')
    onCode(code)
  }

  const hint = model.held ?? (cameraFailed || !camera ? t('scan.camera.error') : tb('homePage.scan'))
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame}>
      <div className="fw-bscan">
        <div className="fw-bscan-cam" data-off={cameraFailed || !camera || model.held ? 'true' : undefined}>
          <video ref={video} className="fw-bscan-video" muted playsInline aria-hidden="true" />
          <span className="fw-bscan-frame" aria-hidden="true">
            {cameraFailed || model.held ? <CameraOff className="fw-bscan-off" /> : <span className="fw-bscan-laser" />}
          </span>
          <span className="fw-bscan-hint" role="status">
            {hint}
          </span>
        </div>
        <form className="fw-bscan-card" onSubmit={open}>
          <label htmlFor="fw-bscan-no" className="fw-bscan-label">
            {tb('scanPage.typeNo')}
          </label>
          <div className="fw-bscan-type">
            <Input id="fw-bscan-no" fieldClassName="fw-bscan-field" placeholder={tb('scanPage.example')} value={typed} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={Boolean(model.held)} onChange={(event) => setTyped(event.target.value)} />
            <FloorButton type="submit" size="md" variant="secondary" className="fw-bscan-open" icon={rtl ? <ArrowLeft /> : <ArrowRight />} heldReason={model.held ?? null}>
              {tb('scanPage.open')}
            </FloorButton>
          </div>
        </form>
      </div>
    </FloorFrameView>
  )
}
