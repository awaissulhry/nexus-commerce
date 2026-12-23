'use client'

import { useState, type ReactNode } from 'react'
import { ArrowRightLeft, Camera, Check, CircleAlert, Hourglass, ImageIcon, Lock, Pause, Undo2, Users, type LucideIcon } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { RecordPicture } from '../../../../../../lib/record-picture/view/RecordPicture'
import { OrderPictureWindow } from '../../../../../../lib/record-picture/OrderPictureWindow'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import type { SaveOrderPicture } from '../../../../../../lib/record-picture/api'
import type { PictureChange } from '../../../../../../lib/record-picture/changed' // N9 (Session 3)
import type { PictureChoice } from '../../../../../../lib/record-picture/order-picture'
import type { PictureUpload } from '../../../../../../lib/record-picture/upload-ports' // owr-s2-13 (step 3)
import type { PictureSource } from '../../../../../../lib/record-picture/model'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import { Avatar } from '../../../../../../lib/record-thread/parts/Avatar' // owb-of-lm2: the band's letter faces
import { useFlowWords } from '../../flow-words'
import type { BandTag } from '../model'
import './band.css'

/**
 * owb-of5 step 1 (design plan § 5i; prototype rec.js orderBand) — the parts the order band puts in the record frame's slots: the
 * picture (a button that opens "The picture of the order" for who may change it — sales and the owner; the designer and the floor
 * see a plain picture), the tags beside the ONE state chip, People (the order's People card in a window) and Back's words. Draws
 * what it is given; fetches nothing (the ports come from the container).
 */

export interface BandPictureProps {
  readonly source: PictureSource
  readonly recordId: string
  /** "SO-2026-0142", "RQ-0012": the picture's name and the window's second line. */
  readonly number: string
  readonly subject?: string | null
  readonly version: number
  readonly fileId: string | null
  readonly read: ReadPictures | null
  /** The save door; null: this reader may not change the picture (a plain picture, no window). */
  readonly save: SaveOrderPicture | null
  readonly choices: readonly PictureChoice[]
  /** owr-s2-13 (step 3): the host's upload of a file of this order — "Choose an image or a PDF…" shows; absent: the files and the design only. */
  readonly upload?: PictureUpload | null
  readonly onSaved?: () => void
  /** N9 (owner round 2026-12-17, Session 3): who chose this picture and when — the window says it. */
  readonly changed?: PictureChange | null
}

export function BandPicture({ source, recordId, number, subject = null, version, fileId, read, save, choices, upload = null, onSaved, changed = null }: BandPictureProps) {
  const [open, setOpen] = useState(false)
  return (
    <span className={save ? 'fw-flow-bandpic is-door' : 'fw-flow-bandpic'}>
      {/* gh-s1-walk2-order (E17, S5's walk 2): the order read again after a save names the new picture — the band reads it again (it kept
          the old one until the page was loaded again). */}
      <RecordPicture key={fileId ?? 'design'} source={source} recordId={recordId} number={number} size="line" read={read} {...(save ? { onOpen: () => setOpen(true) } : {})} />
      {save ? <Camera size={12} aria-hidden className="fw-flow-bandpic-cam" /> : null}
      {save ? (
        <OrderPictureWindow open={open} onClose={() => setOpen(false)} number={number} subject={subject} record={{ source, recordId, read }} now={{ fileId, version }} choices={choices} save={save} upload={upload} changed={changed} onSaved={() => onSaved?.()} />
      ) : null}
    </span>
  )
}

/** The tags beside the state chip, in the design's order (model bandTagsOf). */
export function BandTags({ tags }: { readonly tags: readonly BandTag[] }) {
  const f = useFlowWords()
  return (
    <>
      {tags.map((tag) => {
        const Icon = BAND_TAG_ICON[tag.key]
        return (
          <Tag key={tag.kind} tone={tag.tone} {...(tag.className ? { className: tag.className } : {})}>
            {Icon ? <Icon size={12} aria-hidden /> : null} {f(tag.key, tag.params)}
          </Tag>
        )
      })}
    </>
  )
}

/**
 * owr-s2-39a (S1's look L9; prototype office.js:74-75 DESIGN_WORD + designChip, rec.js:80 the band's chips, ui.js:50 problemFlag): every band
 * flag carries the design's icon before its words — Customer on hold ⏸, the design's state (Waits for the customer's approval ⧗ · The
 * customer asks a change ⇄ · Design approved ✓), Restricted 🔒, problems ⚠, Remake ↺ (lucide, as the design's sprites).
 */
export const BAND_TAG_ICON: Readonly<Record<string, LucideIcon>> = Object.freeze({
  'tag.CUSTOMER_ON_HOLD': Pause,
  'tag.DESIGN_HELP': ImageIcon, // owr-s2-f1: the design's `image` sprite (office.js:74)
  'tag.DESIGN_WAITS': Hourglass,
  'tag.DESIGN_CHANGE': ArrowRightLeft,
  'tag.DESIGN_BEFORE': ArrowRightLeft,
  'tag.DESIGN_BACK': ArrowRightLeft,
  'tag.DESIGN_APPROVED': Check,
  'tag.RESTRICTED': Lock,
  'tag.PROBLEMS': CircleAlert,
  'tag.REMAKE': Undo2,
})

/**
 * People: a button that opens the order's People card in a window (the card is the host's). owb-of-lm2 (LOOK MATCH; prototype ui.js
 * peopleBtn): given the faces, an outline button with up to four letter faces and "4 people" (letters only, never a photo: K); without
 * them, today's quiet "People · 3".
 */
export function BandPeople({ count, number, faces, children }: { readonly count: number; readonly number: string; readonly faces?: readonly string[]; readonly children: ReactNode }) {
  const f = useFlowWords()
  const [open, setOpen] = useState(false)
  return (
    <>
      {faces ? (
        <Button size="sm" variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {faces.length > 0 ? (
            <span className="fw-flow-faces" aria-hidden="true">
              {faces.slice(0, 4).map((name, index) => (
                <Avatar key={`${index}:${name}`} name={name} size="sm" />
              ))}
            </span>
          ) : (
            <Users size={14} aria-hidden />
          )}{' '}
          {count > 0 ? f('lm.band.people', { count }) : f('people.button')}
        </Button>
      ) : (
        <Button size="sm" variant="quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Users size={14} aria-hidden /> {count > 0 ? f('people.count', { count }) : f('people.button')}
        </Button>
      )}
      <WindowShell open={open} onClose={() => setOpen(false)} icon={Users} tone="blue" title={f('people.window', { number })} size="lg">
        {open ? children : null}
      </WindowShell>
    </>
  )
}

/** Back's words (owr-b-56: ONE copy for every record band, lib/record-frame/back-words.ts). */
export { useBackWords } from '../../../../../../lib/record-frame/back-words'
