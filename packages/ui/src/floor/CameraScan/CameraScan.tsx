'use client'

/**
 * CameraScan — read a barcode with the phone's camera (ISR v2, 2026-12-14; boards I28 camera scan, I47 scan button,
 * S07PPhoneCount, states I33ReceiveStates). One part for what the web had twice (`components/ui/BarcodeScanInput.tsx`
 * over ZXing, the phone receive page over `BarcodeDetector`).
 *
 *   <CameraScan onScan={(code) => openLine(code)} />                          // one read, then it closes
 *   <CameraScan stayOpen onScan={count} typed={{ label: 'Type the SKU' }} />   // board I28: open between reads
 *
 * - Open → the rear camera in a card ("Camera scan", Close, an aim box); a read calls `onScan(code)` and closes, or with
 *   `stayOpen` keeps reading ("Stays open between scans", the last code under the picture, a green ring per read).
 *   The same code within 1.5 s counts once.
 * - The reader: the browser's `BarcodeDetector` by default (`nativeBarcodeScanner`, no dependency); a host that must
 *   read on iPhone Safari passes its own `scanner` (ZXing, the catalogue's `zxingCamera.ts`).
 * - When the camera cannot be used it says why in one banner, with the boards' words: blocked for this site (warning),
 *   this browser cannot read barcodes (info), no camera, or did not start (+ Try again). `typed` adds the floor
 *   `ScanInput` under it so the code can be typed or come from a Bluetooth scanner.
 * - Every button is at least 44 px. `open` / `onOpenChange` let the host open it from its own control (`trigger="none"`).
 * - Needs `styles/components.css` (Banner, Tag) like every Commerce page.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Camera, X } from 'lucide-react'

import { Banner } from '../../components/Banner'
import { mergeLabels } from '../../lib/labels'
import { Tag } from '../../primitives/Tag'
import { FloorButton } from '../FloorButton'
import { ScanInput, type CameraScanner } from '../ScanInput'
import { WEDGE_DEFAULTS } from '../scanWedge'
import { CAMERA_SCAN_LABELS, type CameraScanLabels } from './CameraScanLabels'
import {
  cameraAccept,
  cameraAfterRead,
  cameraCanRetry,
  cameraProblem,
  cameraSupport,
  CAMERA_PROBLEM_TONE,
  readCameraEnv,
  type CameraProblem,
  type CameraRead,
} from './cameraScanModel'
import { nativeBarcodeScanner } from './nativeBarcodeScanner'
import '../floor.css'
import './cameraScan.css'

export interface CameraScanTyped {
  /** The typed field's name ("Type the SKU"). */
  label: string
  placeholder?: string
  /** What a screen reader hears after a typed code. Default the part's `announce`. */
  scannedLabel?: (code: string) => string
}

export interface CameraScanProps {
  /** A code was read (trimmed, once per 1.5 s per code). */
  onScan: (code: string) => void
  /** Keep reading after a read (board I28). Default false: one read, then close. */
  stayOpen?: boolean
  /** The reader. Default the browser's `BarcodeDetector`. */
  scanner?: CameraScanner
  /** Controlled open state. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The opening control: a full-width button with words, an icon button (board I47), or none (the host opens it). */
  trigger?: 'button' | 'icon' | 'none'
  /** The line under the picture. Default the part's `formats` words; `null` hides it. */
  hint?: ReactNode
  /** A typed fallback (the floor `ScanInput`) when the camera cannot be used. */
  typed?: CameraScanTyped
  /** Shortest code accepted. Default 3 (as `ScanInput`). */
  minLength?: number
  /** Why the camera cannot open now; the trigger is held with it. */
  heldReason?: string | null
  labels?: Partial<CameraScanLabels>
  className?: string
}

const FLASH_MS = 600

export function CameraScan({
  onScan,
  stayOpen = false,
  scanner,
  open,
  onOpenChange,
  trigger = 'button',
  hint,
  typed,
  minLength = WEDGE_DEFAULTS.minLength,
  heldReason,
  labels,
  className,
}: CameraScanProps) {
  const lw = mergeLabels(CAMERA_SCAN_LABELS, labels)
  const [ownOpen, setOwnOpen] = useState(false)
  const isOpen = open ?? ownOpen
  const [started, setStarted] = useState(false)
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [lastCode, setLastCode] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const [announce, setAnnounce] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)
  const lastRead = useRef<CameraRead | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const latest = useRef({ onScan, stayOpen, minLength, announce: lw.announce })
  latest.current = { onScan, stayOpen, minLength, announce: lw.announce }

  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setOwnOpen(next)
      onOpenChange?.(next)
    },
    [open, onOpenChange],
  )
  const setOpenRef = useRef(setOpen)
  setOpenRef.current = setOpen

  const reader = scanner ?? null
  // Opening: check the browser first, so an unsupported one gets its words without a failed camera prompt.
  useEffect(() => {
    if (!isOpen) {
      setStarted(false)
      return
    }
    const why = cameraSupport(readCameraEnv(), reader !== null)
    if (why) {
      setProblem(why)
      setOpenRef.current(false)
      return
    }
    setProblem(null)
    setLastCode(null)
    lastRead.current = null
    const video = videoRef.current
    if (!video) return
    let stop: (() => void) | null = null
    let cancelled = false
    ;(reader ?? nativeBarcodeScanner())
      .start(video, (raw) => {
        if (cancelled) return
        const at = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const code = cameraAccept(lastRead.current, raw, at, latest.current.minLength)
        if (code === null) return
        lastRead.current = { code, at }
        latest.current.onScan(code)
        setLastCode(code)
        setAnnounce('')
        setTimeout(() => setAnnounce(latest.current.announce(code)), 30)
        setFlash(true)
        clearTimeout(flashTimer.current)
        flashTimer.current = setTimeout(() => setFlash(false), FLASH_MS)
        if (cameraAfterRead(latest.current.stayOpen) === 'close') setOpenRef.current(false)
      })
      .then(
        (s) => {
          if (cancelled) s()
          else {
            stop = s
            setStarted(true)
          }
        },
        (err: unknown) => {
          if (cancelled) return
          setProblem(cameraProblem(err))
          setOpenRef.current(false)
        },
      )
    return () => {
      cancelled = true
      stop?.()
    }
  }, [isOpen, reader])

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  // Keyboard: opening moves focus to Close (the trigger is gone); closing (Close, Escape, a read, a problem) gives it
  // back to the trigger, so focus never falls to the page's start.
  useEffect(() => {
    const root = rootRef.current
    if (isOpen && !wasOpen.current) root?.querySelector<HTMLElement>('.nds-camscan-close')?.focus()
    if (!isOpen && wasOpen.current) {
      const inside = root?.contains(document.activeElement) || document.activeElement === document.body
      if (inside) root?.querySelector<HTMLElement>('.nds-camscan-trigger')?.focus()
    }
    wasOpen.current = isOpen
  }, [isOpen])

  const openCamera = () => {
    setProblem(null)
    setOpen(true)
  }
  const hintNode = hint === undefined ? lw.formats : hint
  const cls = ['nds-camscan', className ?? ''].filter(Boolean).join(' ')
  const problemWords: Record<CameraProblem, [string, string]> = {
    denied: [lw.deniedTitle, lw.deniedText],
    unsupported: [lw.unsupportedTitle, lw.unsupportedText],
    missing: [lw.missingTitle, lw.missingText],
    failed: [lw.failedTitle, lw.failedText],
  }

  return (
    <div ref={rootRef} className={cls} data-open={isOpen ? 'true' : 'false'}>
      {!isOpen && trigger !== 'none' ? (
        <FloorButton
          variant="secondary"
          block={trigger === 'button'}
          icon={<Camera />}
          className="nds-camscan-trigger"
          aria-label={trigger === 'icon' ? lw.open : undefined}
          heldReason={heldReason}
          onClick={openCamera}
        >
          {trigger === 'button' ? lw.open : null}
        </FloorButton>
      ) : null}
      {isOpen ? (
        <section
          className="nds-camscan-card"
          aria-label={lw.title}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.stopPropagation()
            setOpen(false)
          }}
        >
          <div className="nds-camscan-head">
            <h2 className="nds-camscan-title">{lw.title}</h2>
            <FloorButton variant="quiet" icon={<X />} className="nds-camscan-close" aria-label={lw.close} onClick={() => setOpen(false)} />
          </div>
          <div className="nds-floor-scan-camera nds-camscan-view" data-scanned={flash ? 'true' : 'false'}>
            <video ref={videoRef} autoPlay playsInline muted />
            <span className="nds-floor-scan-aim" aria-hidden="true" />
            {stayOpen ? (
              <span className="nds-camscan-tag">
                <Tag tone="success">{lw.staysOpen}</Tag>
              </span>
            ) : null}
            {!started ? <span className="nds-camscan-starting">{lw.starting}</span> : null}
          </div>
          {lastCode ? (
            <p className="nds-floor-scan-hint">
              {lw.readLead} <b className="nds-camscan-code">{lastCode}</b>
            </p>
          ) : null}
          {hintNode ? <p className="nds-camscan-hint">{hintNode}</p> : null}
        </section>
      ) : null}
      {problem ? (
        <Banner
          tone={CAMERA_PROBLEM_TONE[problem]}
          title={problemWords[problem][0]}
          action={cameraCanRetry(problem) ? <FloorButton variant="secondary" size="sm" onClick={openCamera}>{lw.tryAgain}</FloorButton> : undefined}
        >
          {problemWords[problem][1]}
        </Banner>
      ) : null}
      {problem && typed ? (
        <ScanInput
          label={typed.label}
          placeholder={typed.placeholder}
          scannedLabel={typed.scannedLabel ?? lw.announce}
          keepFocus={false}
          listenGlobally={false}
          minLength={minLength}
          onScan={(code) => onScan(code)}
        />
      ) : null}
      <span className="nds-floor-sr" aria-live="polite" aria-atomic="true">
        {announce}
      </span>
    </div>
  )
}
