'use client'

import { useEffect, useState } from 'react'
import { Camera, WifiOff, X } from 'lucide-react'
import { FloorButton, useConfirmFeedback } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useFloor } from '../../FloorApp'
import { uploadNoteFile } from '../../tasks/scans/api'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { FloorDoItAnyway } from '../../tasks/shared/view/FloorDoItAnyway'
import { photoNoteTry, sendPhotoNote } from '../api'
import type { HelpRead } from '../help/api'
import { mediaName } from '../help/model'
import { problemWords } from '../help/view/HelpWindowView'
import { MediaWindow } from '../help/view/MediaWindow'
import { FloatLine, useFloatShown } from '../../frame/view/FloatLine'
import { PHOTO_NOTE_KIND, photoHeld, photoNotePayload, photoWarningsOf, type PhotoRead } from './model'
// owr-s5-19 step 2 (look rows W-14 (t), W-6, W-97 (1)): a floor window names the basket by its NAME ("B-0001J2"), never its card code.
import { basketNameOf } from '../model'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import '../help/help2.css'

/**
 * owb-fl8 step 3 — the Photo tile of every basket and its window: the DS camera with "Keep faces out of the picture" → the photo
 * goes to the office as today's floor photo note on the basket's work order (uploadNoteFile of the Operation screen: imported, not
 * copied), the note through the queue. With no network the window says "Needs the network" (a photo cannot wait on the phone).
 * owr-s5-20 step 13 (look F4 (1); P: one tap, the window closes, the toast "Photo saved. The office sees it."): after Use photo the window
 * CLOSES and the floor's one short floating line says "Photo saved. The office sees it." (frame/view/FloatLine, as AskedLine) — no
 * "saved" text and Close left inside the window.
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C64): the note goes ONLINE FIRST (the photo is up, so the network is there; a
 * network failure keeps it on the phone under the same id, as before). A work order's thread closed in the office (409
 * `override/THREAD_CLOSED`) opens the floor's "Do it anyway…" (BASE's FloorDoItAnyway) over the photo: "Send the photo" sends the SAME
 * note (body, client id) with the reason — never queued — and it opens the thread again; Cancel sends nothing.
 */

/** owr-s5-20 step 13: the floating line after a photo went (`at`: when, ms; null: nothing to say). */
export function PhotoSavedLine({ at }: { readonly at: number | null }) {
  const t = useT('floor-help2')
  return useFloatShown(at) ? <FloatLine words={t('photo.saved')} /> : null
}

export interface PhotoProps {
  /** owr-s5-36: the help read + where the basket stands (the basket page's view carries `place`). */
  readonly read: HelpRead & PhotoRead
  readonly onChanged?: () => void
}

export function PhotoTile({ read, onChanged }: PhotoProps) {
  // owr-s5-40 step 2: the tile's word on two lines on an Urdu floor
  const fw = useFloorWords('floor-help2')
  const [open, setOpen] = useState(false)
  return (
    <>
      <FloorButton className="fw-h2-tile" variant="secondary" icon={<Camera />} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {fw('tile.photo')}
      </FloorButton>
      <PhotoWindow open={open} onClose={() => setOpen(false)} read={read} onChanged={onChanged} />
    </>
  )
}

export interface PhotoWindowProps extends PhotoProps {
  readonly open: boolean
  readonly onClose: () => void
}

export function PhotoWindow({ open, onClose, read, onChanged }: PhotoWindowProps) {
  const t = useT('floor-help2')
  const tb = useT(BASKET_NS)
  // owr-s5-n1 (look17b L17b-2 (2)): the window's x says the floor's Close in Urdu
  const labels = useFloorWindowLabels()
  const { api, queue, online, sessionEnded } = useFloor()
  const feedback = useConfirmFeedback()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  // owr-s5-20 step 13: when the last photo went (its floating line's moment); null: none.
  const [savedAt, setSavedAt] = useState<number | null>(null)
  // owr-ov-c5c6-web (C64): the note the office stopped (as it was sent: its body and client id) and its warnings, for "Do it anyway…".
  const [anyway, setAnyway] = useState<{ readonly payload: Readonly<Record<string, unknown>>; readonly clientEventId: string; readonly warnings: readonly OverrideWarning[] } | null>(null)

  useEffect(() => {
    if (open) {
      setFailed(null)
      setAnyway(null)
    }
  }, [open])

  const close = () => {
    if (busy) return
    onClose()
  }

  const saved = () => {
    setBusy(false)
    feedback('success')
    // owr-s5-20 step 13: the window closes; the floating line says the photo is saved and the office sees it.
    setSavedAt(Date.now())
    onClose()
    onChanged?.()
  }

  const send = async (blob: Blob) => {
    setBusy(true)
    setFailed(null)
    const up = await uploadNoteFile(api, read.basket.workOrderId, blob, mediaName(read.basket.code, 'photo', new Date(), blob.type))
    if (!up.ok) {
      setBusy(false)
      if (up.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setFailed(problemWords(t, up.problem, tb))
    }
    // owr-ov-c5c6-web (C64): online first, one client id for the try and the note kept on the phone.
    const payload = photoNotePayload(read, up.value.fileId)
    const clientEventId = newIdempotencyKey()
    let sent: Awaited<ReturnType<typeof sendPhotoNote>>
    try {
      sent = await sendPhotoNote(api, queue, online, payload, clientEventId)
    } catch {
      setBusy(false)
      feedback('error')
      return setFailed(t('window.failed'))
    }
    if (!sent.kept && !sent.answer.ok) {
      setBusy(false)
      if (sent.answer.problem.kind === 'signedOut') return void sessionEnded()
      const warnings = photoWarningsOf(sent.answer.problem, t)
      feedback(warnings ? 'warning' : 'error')
      return warnings ? setAnyway({ payload, clientEventId, warnings }) : setFailed(problemWords(t, sent.answer.problem, tb))
    }
    saved()
  }

  // owr-ov-c5c6-web (C64): "Send the photo" — the same note with the reason (online only); the window closes first, then the photo's.
  const sendAnyway = async (override: OverrideInput) => {
    const held = anyway
    if (!held || busy) return
    setBusy(true)
    const answer = await photoNoteTry(api, held.payload, held.clientEventId, override)
    setAnyway(null)
    if (!answer.ok) {
      setBusy(false)
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setFailed(problemWords(t, answer.problem, tb))
    }
    // As a note that went at once: My record on this device keeps it.
    queue.remember?.(PHOTO_NOTE_KIND, held.payload, held.clientEventId)
    saved()
  }

  const closeAnyway = () => {
    if (busy) return
    setAnyway(null)
    onClose()
  }

  const held = photoHeld(online)
  const line = <PhotoSavedLine at={savedAt} />
  if (open && held) {
    return (
      <>
        <Modal
          open
          onClose={close}
          title={t('photo.title', { code: basketNameOf(read.basket.code) })}
          size="md"
          sheet
          className="fw-floor-dialog"
          labels={labels}
          footer={
            <FloorButton size="lg" variant="quiet" icon={<X />} onClick={close}>
              {t('window.close')}
            </FloorButton>
          }
        >
          <div className="fw-h2-window">
            <TaskLine tone="warning" icon={<WifiOff />} alert>
              {t('photo.offline')}
            </TaskLine>
          </div>
        </Modal>
        {line}
      </>
    )
  }
  return (
    <>
      <MediaWindow open={open && !anyway ? { kind: 'PHOTO', title: t('photo.title', { code: basketNameOf(read.basket.code) }) } : null} busy={busy} failed={failed} onPhoto={(blob) => void send(blob)} onVoice={() => undefined} onClose={close} />
      {/* owr-ov-c5c6-web (C64): the kit's floor window over the photo, its button the photo's own act. */}
      <FloorDoItAnyway open={open && anyway !== null} onClose={closeAnyway} warnings={anyway?.warnings ?? []} act={{ words: t('photo.send'), icon: <Camera />, busy, run: (override) => void sendAnyway(override) }} />
      {line}
    </>
  )
}
