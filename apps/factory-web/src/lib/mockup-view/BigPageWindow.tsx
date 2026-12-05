'use client'

import { useState, type ReactElement, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Download, Expand, FileText, Minus, Plus } from 'lucide-react'
import { Modal } from '../i18n/ds-parts' // the DS window with its words
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import './mockup-view.css'

/**
 * owr-s1-f14b (FINISH CHAT 11; the lead's A 2026-12-05: ONE window, both doors) — the design's big page window (prototype ui.js:245-250
 * `mockModal`): the whole page, 100 % to 300 % (it scrolls when bigger), the page before / next when there are several, Whole page,
 * Download (the door's route; a refusal said in the window). Lifted as it was from S2's BigPage (owr-s2-16, the office's Overview and its
 * "Zoom…"); the door gives the page as it draws it (the office: its print tile; the portal: its page sheet) and the words in its language.
 */

/** The zoom steps (100 % … 300 %). */
export const BIG_PAGE_ZOOMS = [1, 1.5, 2, 2.5, 3] as const

/** The window's words, in the door's language. */
export interface BigPageWords {
  readonly before: string
  readonly next: string
  /** "1 of 3" */
  readonly of: (i: number, n: number) => string
  readonly smaller: string
  readonly bigger: string
  /** "150 %" */
  readonly zoom: (pct: number) => string
  readonly whole: string
  readonly download: string
  readonly downloadFailed: string
}

export interface BigPageWindowProps {
  readonly title: string
  readonly subtitle: string
  /** The page shown (0-based) and how many pages there are. */
  readonly index: number
  readonly count: number
  readonly onIndex: (index: number) => void
  /** The page as the door draws it (it fills the width it is given). */
  readonly page: ReactNode
  readonly words: BigPageWords
  /** Download the page shown: true when it went, false when refused (the window says it). Absent: no Download. */
  readonly download?: (() => Promise<boolean>) | undefined
  readonly onClose: () => void
}

/** The big page window (see the module's head). Width 1180 on the DS size xl (owr-s2-24: the design's `.modal.wide.mkmodal`). */
export function BigPageWindow({ title, subtitle, index, count, onIndex, page, words, download, onClose }: BigPageWindowProps): ReactElement {
  const [zoom, setZoom] = useState<number>(1)
  const [refused, setRefused] = useState(false)
  const step = (by: number) => {
    setRefused(false)
    onIndex((index + by + count) % count)
  }
  const least = BIG_PAGE_ZOOMS[0]
  const most = BIG_PAGE_ZOOMS[BIG_PAGE_ZOOMS.length - 1]
  return (
    <Modal
      open
      onClose={onClose}
      icon={FileText}
      tone="red"
      title={title}
      subtitle={subtitle}
      size="xl"
      width={1180}
      className="fw-mkv-big"
      footer={
        <div className="fw-mkv-bigfoot">
          {count > 1 ? (
            <span className="fw-mkv-bigstep">
              <Button size="sm" variant="secondary" className="icon" aria-label={words.before} title={words.before} onClick={() => step(-1)}>
                <ChevronLeft size={16} aria-hidden />
              </Button>
              <span className="fw-mkv-bigof">{words.of(index + 1, count)}</span>
              <Button size="sm" variant="secondary" className="icon" aria-label={words.next} title={words.next} onClick={() => step(1)}>
                <ChevronRight size={16} aria-hidden />
              </Button>
            </span>
          ) : null}
          <span className="fw-mkv-bigzoom">
            <Button size="sm" variant="secondary" className="icon" aria-label={words.smaller} title={words.smaller} disabled={zoom <= least} onClick={() => setZoom((value) => Math.max(least, value - 0.5))}>
              <Minus size={16} aria-hidden />
            </Button>
            <span className="fw-mkv-bigpct">{words.zoom(Math.round(zoom * 100))}</span>
            <Button size="sm" variant="secondary" className="icon" aria-label={words.bigger} title={words.bigger} disabled={zoom >= most} onClick={() => setZoom((value) => Math.min(most, value + 0.5))}>
              <Plus size={16} aria-hidden />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setZoom(1)}>
              <Expand size={14} aria-hidden /> {words.whole}
            </Button>
            {download ? (
              <Button size="sm" variant="secondary" onClick={() => void download().then((done) => setRefused(!done))}>
                <Download size={14} aria-hidden /> {words.download}
              </Button>
            ) : null}
          </span>
        </div>
      }
    >
      {refused ? <Banner tone="danger" title={words.downloadFailed} /> : null}
      <div className="fw-mkv-bigscroll">
        <div className="fw-mkv-bigpage" style={{ width: `${Math.round(zoom * 100)}%` }}>
          {page}
        </div>
      </div>
    </Modal>
  )
}
