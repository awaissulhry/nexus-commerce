'use client'

import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { arrowStep, clampPin } from '../pins-model'
import '../gallery.css'

/** A pin on the picture: its number, its place in percent (0–100) of the picture, its words. */
export interface StagePin {
  key: string
  n: number
  x: number
  y: number
  text: string
}

/** A logo's letter mark on the picture (the tech pack's "Logos and artwork"). */
export interface StageMark {
  letter: string
  x: number
  y: number
}

/** The window's editing: tap places a pin, a drag or the arrow keys move one, Enter goes to its words. */
export interface StageEdit {
  onPlace: (x: number, y: number) => void
  onMove: (key: string, x: number, y: number) => void
  onFocusWords: (key: string) => void
  /** The pin's name for a screen reader ("Pin 2: Zip pocket. Drag it, or use the arrow keys, to move it."). */
  labelOf: (pin: StagePin) => string
}

/**
 * owr-s4-7 (round 38 techStage; q-tech.css .qt-stage / .qt-pin / .qt-mark) — a picture with its numbered pins (red, a ring) and its
 * logo letters (dark, a ring), the whole picture in a 3:4 box, never cropped: a pin's place is a share of the PICTURE (the tech pack
 * PDF places it so), not of the box. Read-only: a pin's words are its title. With `edit`: tap the picture to place a pin; drag a pin
 * (pointer capture; a click right after a drag places nothing); the arrow keys move the focused pin (Shift: 5); Enter goes to its
 * words. A pin is 28 px with a 44 px place for a finger. `mini` (className) draws smaller letters (the logos window).
 */
export function PinStage({ src, alt, pins, marks = [], edit, className, empty, noWords = '' }: { src: string | null; alt: string; pins: readonly StagePin[]; marks?: readonly StageMark[]; edit?: StageEdit; className?: string; empty?: ReactNode; noWords?: string }) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ key: string; x: number; y: number } | null>(null)
  const draggedAt = useRef(0)
  const start = useRef<{ key: string; px: number; py: number; x: number; y: number; moved: boolean } | null>(null)

  const percentAt = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const box = canvasRef.current?.getBoundingClientRect()
    if (!box || box.width === 0 || box.height === 0) return null
    return { x: ((clientX - box.left) / box.width) * 100, y: ((clientY - box.top) / box.height) * 100 }
  }

  const place = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!edit || Date.now() - draggedAt.current < 350) return
    if ((event.target as HTMLElement).closest('.fw-pins-pin')) return
    const at = percentAt(event.clientX, event.clientY)
    if (at) edit.onPlace(clampPin(at.x), clampPin(at.y))
  }

  const down = (pin: StagePin) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!edit || event.button > 0) return
    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    start.current = { key: pin.key, px: event.clientX, py: event.clientY, x: pin.x, y: pin.y, moved: false }
  }
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const from = start.current
    const box = canvasRef.current?.getBoundingClientRect()
    if (!from || !box || box.width === 0 || box.height === 0) return
    if (!from.moved && Math.abs(event.clientX - from.px) + Math.abs(event.clientY - from.py) <= 3) return
    from.moved = true
    setDrag({ key: from.key, x: clampPin(from.x + ((event.clientX - from.px) / box.width) * 100), y: clampPin(from.y + ((event.clientY - from.py) / box.height) * 100) })
  }
  const up = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const from = start.current
    start.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    if (!from || !from.moved || !drag || drag.key !== from.key) {
      setDrag(null)
      return
    }
    draggedAt.current = Date.now()
    edit?.onMove(from.key, drag.x, drag.y)
    setDrag(null)
  }
  const key = (pin: StagePin) => (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!edit) return
    if (event.key === 'Enter') {
      event.preventDefault()
      edit.onFocusWords(pin.key)
      return
    }
    const step = arrowStep(event.key, event.shiftKey)
    if (!step) return
    event.preventDefault()
    edit.onMove(pin.key, pin.x + step.dx, pin.y + step.dy)
  }

  const shown = src && failed !== src ? src : null
  return (
    <div className={['fw-pins-frame', edit ? 'is-edit' : '', className ?? ''].filter(Boolean).join(' ')}>
      {shown ? (
        <div ref={canvasRef} className="fw-pins-canvas" onClick={edit ? place : undefined}>
          <img className="fw-pins-img" src={shown} alt={alt} draggable={false} onError={() => setFailed(shown)} />
          {marks.map((mark) => (
            <span key={`mark-${mark.letter}`} className="fw-pins-mark" style={{ left: `${mark.x}%`, top: `${mark.y}%` }} aria-hidden>
              {mark.letter}
            </span>
          ))}
          {pins.map((pin) => {
            const at = drag && drag.key === pin.key ? drag : pin
            const style = { left: `${at.x}%`, top: `${at.y}%` }
            return edit ? (
              <button
                key={pin.key}
                type="button"
                className={drag?.key === pin.key ? 'fw-pins-pin is-edit is-moving' : 'fw-pins-pin is-edit'}
                style={style}
                data-pin={pin.key}
                aria-label={edit.labelOf(pin)}
                onPointerDown={down(pin)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                onKeyDown={key(pin)}
                onClick={(event) => event.stopPropagation()}
              >
                {pin.n}
              </button>
            ) : (
              <span key={pin.key} className="fw-pins-pin" style={style} title={pin.text.trim() || noWords}>
                {pin.n}
              </span>
            )
          })}
        </div>
      ) : (
        <div className="fw-pins-empty">{empty}</div>
      )}
    </div>
  )
}
