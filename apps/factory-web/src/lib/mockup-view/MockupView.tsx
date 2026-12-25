'use client'

import type { CSSProperties, ReactNode } from 'react'
import { Expand } from 'lucide-react'
import { fileTagOf } from '../record-thread/card/model'
import './mockup-view.css'

/**
 * owr-s2-where (the Owner's two pictures of 2026-12-02: the portal's "Where your order is" and the office's "Where it is now"; prototype
 * ui.js:207-238 mockPage / mockViewer, v2.css:689 `.fic`, :718-732 `.mock` `.mk-stage` `.mk-zoom` `.mk-cap` `.mk-strip`) — the ONE face of an
 * order's design page in both doors: the stage (the sunken dotted ground, the page whole in an A4 landscape box, never cut; the whole
 * stage opens the page big, its dark "Open big" pill shown on hover and focus, always on a touch screen), the file row (the file's type
 * tile — PDF red, JPG / PNG blue, XLSX / XLS / CSV green, else grey — its name, its size line, the end slot for "1 of 3") and the strip of
 * the lines' pages (112 px pages, the pressed one ringed in the primary colour). Draws its props; fetches nothing. Each door brings its
 * own page picture: the office S3's PageThumb, the portal MockSheet below.
 */

/** A design page drawn (a PDF's first page, or the picture): its picture and its own sides (any unit: its shape). */
export interface MockupSheet {
  readonly src: string
  readonly width: number
  readonly height: number
}
/** The pages drawn, by file id; 'failed': it could not be drawn. */
export type MockupSheets = ReadonlyMap<string, MockupSheet | 'failed'>

/** The file's type as the design's tile: its letters on its colour (the shared file tag rule, record-thread `fileTagOf`). */
export function FileTag({ name, contentType = null }: { readonly name: string; readonly contentType?: string | null }): ReactNode {
  const tag = fileTagOf({ name, contentType: contentType ?? '' })
  const dot = name.lastIndexOf('.')
  const letters = tag?.letters ?? (dot > 0 ? name.slice(dot + 1).toUpperCase().slice(0, 4) : '')
  return (
    <span className={`fw-mk-fic is-${tag?.tone ?? 'neutral'}`} aria-hidden="true">
      {letters || 'FILE'}
    </span>
  )
}

/** The stage: the page whole on the dotted ground; with `open`, the whole stage is ONE door to the page big. */
export function MockStage({ children, open, openLabel, openTitle, openShort, plain = false }: { readonly children: ReactNode; /** Opens the page big (the door's own element: the focus goes back to it). */ readonly open?: ((returnTo: HTMLElement) => void) | null; readonly openLabel?: string; /** The door's hint (P/ui.js:231 "Open it big"); absent: its label. */ readonly openTitle?: string; readonly openShort?: string; /** A stage with no page (the quiet "no mockup yet" face). */ readonly plain?: boolean }): ReactNode {
  return (
    <div className={`fw-mk-stage${open ? ' is-door' : ''}${plain ? ' is-plain' : ''}`}>
      <span className="fw-mk-fit">{children}</span>
      {open ? (
        <button type="button" className="fw-mk-door" aria-label={openLabel} title={openTitle ?? openLabel} onClick={(event) => open(event.currentTarget)}>
          <span className="fw-mk-zoom">
            <Expand size={13} aria-hidden />
            <span>{openShort}</span>
          </span>
        </button>
      ) : null}
    </div>
  )
}

/**
 * One page as white paper in its own shape (an upright page stays upright), fitted whole in its box: its picture, or the host's own
 * content laid on the paper (`children`), or a quiet line while it draws.
 */
export function MockSheet({ src = null, width, height, waiting = '', alt = '', children }: { readonly src?: string | null; /** The page's own sides (any unit): its shape. */ readonly width: number; readonly height: number; readonly waiting?: string; readonly alt?: string; readonly children?: ReactNode }): ReactNode {
  const upright = height >= width
  const style: CSSProperties = { aspectRatio: `${Math.max(1, width)} / ${Math.max(1, height)}`, ...(upright ? { height: '100%' } : { width: '100%' }) }
  return (
    <span className="fw-mk-sheet" style={style}>
      {src ? <img className="fw-mk-sheet-img" src={src} alt={alt} /> : children ? <span className="fw-mk-sheet-in">{children}</span> : <span className="fw-mk-sheet-wait">{waiting}</span>}
    </span>
  )
}

/** A file row: the type tile (or the host's own tile), the name and its line, and the end slot ("1 of 3", a button). */
export function MockCap({ tile, name, sub, end, wrap = false }: { readonly tile: ReactNode; readonly name: ReactNode; readonly sub: ReactNode; readonly end?: ReactNode; /** The name wraps (a sentence), never cut; a file name stays on one line with its ellipsis. */ readonly wrap?: boolean }): ReactNode {
  return (
    <div className="fw-mk-cap">
      {tile}
      <span className="fw-mk-fn">
        <span className={`fw-mk-name${wrap ? ' is-wrap' : ''}`} title={!wrap && typeof name === 'string' ? name : undefined}>{name}</span>
        <span className="fw-mk-sub">{sub}</span>
      </span>
      {end ?? null}
    </div>
  )
}

/** The strip of the lines' pages: one 112 px button a page; the page shown is pressed. */
export function MockStrip({ label, children }: { readonly label: string; readonly children: ReactNode }): ReactNode {
  return (
    <div className="fw-mk-strip" role="group" aria-label={label}>
      {children}
    </div>
  )
}

export function MockThumb({ pressed, label, title, onPick, children }: { readonly pressed: boolean; readonly label: string; readonly title?: string; readonly onPick: () => void; readonly children: ReactNode }): ReactNode {
  return (
    <button type="button" className="fw-mk-th" aria-pressed={pressed} aria-label={label} title={title} onClick={onPick}>
      <span className="fw-mk-thb">{children}</span>
    </button>
  )
}
