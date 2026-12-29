'use client'

import { AsksPassword } from '../pdf/opens-here'
import { useEffect, useRef, useState } from 'react'
import { isApiError } from '../api/errors'
import { useLocale } from '../i18n/provider'
import type { OrderPictureSaved, SaveOrderPicture } from './api'
import { pictureChanged, type ReadPictures } from './cache'
import { changedWords, type PictureChange } from './changed'
import type { PictureSource } from './model'
import { isPictureFile, openPictureState, orderPictureViewOf, refusedWith, saveRefusalOf, uploadDone, uploadStarted, usedAs, useHeldOf, useStarted, type OrderPictureState, type PictureChoice } from './order-picture'
import { OrderPictureWindowView } from './view/OrderPictureWindowView'

/** The upload port a host gives the window: its own upload for this order's files; answers the new file as a choice. */
export type UploadPictureFile = (file: File) => Promise<PictureChoice>

export interface OrderPictureWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The order's number in words ("Your order 12", "SO-2026-0142") and its subject: the window's second line. */
  readonly number: string
  readonly subject?: string | null
  /** The record whose picture this is, as its lists draw it (`source` `order` / `portalOrder` / `customerOrder` …, the host's batch read). */
  readonly record: { readonly source: PictureSource; readonly recordId: string; readonly read?: ReadPictures | null }
  /** The saved picture (null: the design of the first line) and the record's version the save sends back. */
  readonly now: { readonly fileId: string | null; readonly version: number }
  /** N9 (owner round 2026-12-17, Session 3 PR 2; picture 20): who chose the picture and when, as the record's read says it. */
  readonly changed?: PictureChange | null
  /** The order's files that may be its picture: the host's walled read (an image or a PDF the customer can open). */
  readonly choices: readonly PictureChoice[]
  /** Save: the host's door (`orderPictureSaver(api, orderPicturePath(door, record, id))`). */
  readonly save: SaveOrderPicture
  /** Upload: the host's own upload of an order file; absent: the window offers only the order's files and the design. */
  readonly upload?: UploadPictureFile | null
  /** No file can come from outside now: the window says so in the place of the upload. */
  readonly closed?: boolean
  /** After a save: the answer (the host refreshes its rows; the window stays open on the new picture). */
  readonly onSaved?: (saved: OrderPictureSaved) => void
}

/**
 * owb-b4 w4.3 — the window "The picture of the order" with its state: it opens on the saved picture. owr-s2-11 (M-115, walks 108 / 109 /
 * 113 / 114; prototype oplus.js `coverModal` — moved on purpose: it was radios + Cancel · Save): "Use as the picture" on a file, "Back to
 * the design of the first line" and a picture from the computer (the host's upload port, then used) each SAVE AT ONCE through the host's
 * port (`orders.picture.set` through its door). A refusal is said in words (409: the picture changed meanwhile, close and open again; 404:
 * out of reach; 400: not an allowed file); a save that worked forgets the record's kept picture (the next mount reads the new one), tells
 * the host and stays open on the new picture; Close leaves. Not a view: it holds state and calls the ports; the view draws its model.
 */
export function OrderPictureWindow({ open, onClose, number, subject = null, record, now, changed = null, choices, save, upload: port, closed = false, onSaved }: OrderPictureWindowProps) {
  const upload = closed ? null : port
  const locale = useLocale()
  const [state, setState] = useState<OrderPictureState>(() => openPictureState(now, choices))
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  // Each opening starts from the saved picture and the host's files.
  useEffect(() => {
    if (open) setState(openPictureState(now, choices))
    // `now` and `choices` are read when the window opens, not on every host render.
  }, [open])

  /** Use a file (or the design: null) as the picture at once, with the version the window holds. */
  const saveAs = (fileId: string | null, from: OrderPictureState = state) => {
    if (useHeldOf(from) || from.now.fileId === fileId) return
    const body = { fileId, version: from.now.version }
    setState((current) => useStarted(current, fileId))
    save(body).then(
      (saved) => {
        pictureChanged(record.source, record.recordId) // N9 (Session 3 PR 2): + every place that draws it now reads it again
        if (live.current) setState((current) => usedAs(current, { fileId: saved.pictureFileId, version: saved.version }))
        onSaved?.(saved)
      },
      (error: unknown) => live.current && setState((current) => refusedWith(current, saveRefusalOf(isApiError(error) ? error.kind : null))),
    )
  }

  const onFiles = (files: File[]) => {
    const file = files[0]
    if (!file || !upload || useHeldOf(state)) return
    if (!isPictureFile(file)) return setState((current) => refusedWith(current, 'NOT_ALLOWED'))
    setState(uploadStarted)
    upload(file).then(
      (choice) => {
        if (!live.current) return
        // The computer's file is the picture at once (as the design: a file chosen there IS the choice).
        const next = uploadDone({ ...state, busy: 'uploading' }, choice)
        setState((current) => uploadDone(current, choice))
        saveAs(choice.fileId, next)
      },
      (error: unknown) => live.current && setState((current) => refusedWith(current, error instanceof AsksPassword ? 'ASKS_PASSWORD' : 'UPLOAD_FAILED')),
    )
  }

  const close = () => {
    if (state.busy === 'saving') return
    onClose()
  }

  return <OrderPictureWindowView model={{ open, number, subject, record, view: orderPictureViewOf(state), changed: changedWords(changed, locale), canUpload: !!upload, closed }} actions={{ onClose: close, onUse: (fileId) => saveAs(fileId), onFiles }} />
}
