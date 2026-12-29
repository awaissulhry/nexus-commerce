'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { firstPlant, listSites } from '../../../_shared/buying/api'
import { photoAddress, uploadDdtPhoto, uploadNotePhoto } from '../../receipts/daily-api'
import { useStockWords } from '../words'
import { useLocale } from '../../../../lib/i18n/provider'
import { readLoose, readNote, takeBack, takeInLoose, writeNote, type DoorNote, type LooseAnswer } from './api'
import { draftOfNote, keepFor, lineOf, looseBody, looseHeld, looseRefusal, newLine, noteBody, onlyWords } from './loose-model'
import { LooseWindow, type LooseState } from './view/LooseWindow'
import { useOfficeScope } from '../../../../shell/scope/scope-context'

/** How long the last letter waits before the names are asked: typing asks once, not at every letter. */
const TYPING_MS = 180

/**
 * "Goods without an order…": reads the suppliers and materials to pick, keeps what is typed, takes the goods in with one command: in stock
 * when who may decide says they are ours, with its Undo; else aside. A new supplier and new materials are made by the same command.
 */
export function useLooseWindow({ api, companyId, onChanged, onOrder }: { readonly api: ApiClient; readonly companyId: string | null; readonly onChanged: () => void; /** The window "It came…" of an order. */ readonly onOrder: (purchaseOrderId: string) => void }) {
  const chosen = useOfficeScope().siteId
  const t = useStockWords()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const mayAddSite = session.permissions.includes('sites.manage')
  const [state, setState] = useState<LooseState | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lines = useRef(0)
  const comma = useLocale() === 'it'

  const find = useCallback(
    async (siteId: string, q: string, first = false) => {
      const id = ++read.current
      try {
        const choices = await readLoose(api, siteId, q)
        if (id === read.current) setState((current) => (current ? { ...current, choices, answered: true, ...(first ? { keep: choices.may.keep } : {}) } : current))
      } catch {
        if (id === read.current) setState((current) => (current ? { ...current, problem: { key: 'readFailed' } } : current))
      }
    },
    [api],
  )
  const ask = (siteId: string, q: string) => {
    clearTimeout(wait.current)
    if (q.trim() !== '') wait.current = setTimeout(() => void find(siteId, q), TYPING_MS)
  }
  const open = useCallback(async () => {
    key.current = newIdempotencyKey()
    setState({ sites: [], siteId: '', choices: null, supplier: null, supplierQ: '', itemQ: '', asking: null, answered: false, lines: [], paper: '', word: '', note: null, shown: null, keep: false, photos: [], busy: false, problem: null })
    try {
      const sites = await listSites(api, companyId)
      const siteId = firstPlant(sites, chosen)?.id ?? ''
      setState((current) => (current ? { ...current, sites, siteId, ...(siteId ? {} : { problem: { key: 'loose.noSite' }, newSiteHref: mayAddSite ? `${prefix}/admin/companies?new=site${companyId ? `&company=${encodeURIComponent(companyId)}` : ''}` : null }) } : current))
      if (siteId) await find(siteId, '', true)
    } catch {
      setState((current) => (current ? { ...current, problem: { key: 'readFailed' } } : current))
    }
  }, [api, chosen, companyId, find, mayAddSite, prefix])

  /** The window filled in from what was written at the door; what is ours by now is looked up by its name. */
  const openNote = useCallback(
    async (row: DoorNote) => {
      await open()
      // Taken before anything is read: the slow answer of a note that was closed meanwhile fills no other one's window.
      const id = ++read.current
      // Its photo may have come after the list was read.
      const note = await readNote(api, row.id).catch(() => row)
      if (id !== read.current) return
      try {
        const usual = await readLoose(api, note.site.id, '')
        const [suppliers, items] = [[...(await readLoose(api, note.site.id, note.supplier.name)).suppliers], [] as (typeof usual.items)[number][]]
        for (const line of note.lines) items.push(...(await readLoose(api, note.site.id, line.name)).items)
        if (id !== read.current) return
        const draft = draftOfNote(note, { suppliers, items }, comma)
        setState((current) => (current ? { ...current, ...draft, choices: usual, answered: true, keep: keepFor(draft.supplier, usual.may.keep) } : current))
      } catch {
        if (id === read.current) setState((current) => (current ? { ...current, problem: { key: 'readFailed' } } : current))
      }
    },
    [api, comma, open],
  )

  const change = (next: Partial<LooseState>) => setState((current) => (current ? { ...current, problem: null, ...next } : current))
  const said = (done: LooseAnswer, mayTakeBack: boolean, things: number) => {
    if (!done.inStock) return toast(done.buyer ? t('loose.done', { place: done.waitsAt ?? '', name: done.buyer }) : t('loose.doneNobody', { place: done.waitsAt ?? '' }), 'success')
    const message = (
      <>
        {t('done.inStock', { count: things })} {done.tags.printing > 0 ? t('done.tags', { count: done.tags.printing }) : null}
        {done.tags.printing === 0 && done.hides > 0 ? (
          <>
            {t('loose.noPrinter', { count: done.hides })} <Link className="fw-undo-link" href={`${prefix}/warehouse/receipts/${done.receipt.id}/tags`}>{t('loose.onPaper')}</Link>
          </>
        ) : null}
      </>
    )
    if (!mayTakeBack) return toast(message, 'success')
    doneWithUndo({
      message,
      undone: t(done.made.supplier || done.made.materials.length > 0 ? 'loose.undoneNames' : 'loose.undone'),
      undo: async (undoKey) => {
        await takeBack(api, done.receipt.id, null, undoKey)
      },
      refusal: (error) => (isApiError(error) ? t('done.backNo') : null),
      onAnswer: onChanged,
    })
  }
  const press = async () => {
    if (!state || state.busy || !state.choices || looseHeld(state)) return
    setState({ ...state, busy: true, problem: null })
    const sendPhotos = async (send: (photo: File) => Promise<unknown>) => {
      let lost = 0
      for (const photo of state.photos) await send(photo).catch(() => lost++)
      if (lost > 0) toast(t('done.photosLost', { count: lost }), 'danger')
    }
    try {
      if (onlyWords(state)) {
        const { asked, note } = await writeNote(api, noteBody(state), key.current)
        setState(null)
        toast(asked ? t('loose.written', { name: asked }) : t('loose.writtenNobody'), 'success')
        onChanged()
        return void (await sendPhotos((photo) => uploadNotePhoto(api, note.id, photo, photo.name)))
      }
      const done = await takeInLoose(api, looseBody(state), key.current)
      setState(null)
      said(done, state.choices.may.takeBack, state.lines.length)
      onChanged()
      await sendPhotos((photo) => uploadDdtPhoto(api, done.receipt.id, photo, photo.name))
    } catch (error) {
      key.current = newIdempotencyKey()
      // Two people had the same note open: the second one hears that, and not something about the numbers.
      const now = state.note && isApiError(error) ? await readNote(api, state.note.id).catch(() => null) : null
      const problem = now && now.status !== 'WAITING' ? { key: 'loose.noteGone', params: { name: now.endedBy ?? t('notes.somebody') } } : !isApiError(error) ? { key: 'came.problem.lost' } : error.kind === 'forbidden' ? { key: 'came.problem.forbidden' } : looseRefusal(error.issues.map((issue) => String(issue.path)), state.supplier?.name ?? '')
      setState((current) => (current ? { ...current, busy: false, problem } : current))
    }
  }

  const element: ReactNode = state ? (
    <LooseWindow
      state={state}
      actions={{
        onSite: (siteId) => {
          change({ siteId, supplier: null, lines: [], choices: null, answered: false })
          void find(siteId, '', true)
        },
        onFindSupplier: (q) => {
          change({ supplier: null, supplierQ: q, asking: 'supplier', answered: false })
          ask(state.siteId, q)
        },
        onSupplier: (supplier) => change({ supplier, supplierQ: '', asking: null, keep: keepFor(supplier, state.choices?.may.keep ?? false) }),
        onOrder: (id) => {
          setState(null)
          onOrder(id)
        },
        onFindItem: (q) => {
          change({ itemQ: q, asking: 'item', answered: false })
          ask(state.siteId, q)
        },
        onItem: (item) => change({ itemQ: '', asking: null, lines: [...state.lines, lineOf(item, `l${++lines.current}`)] }),
        onNewItem: (name) => change({ itemQ: '', asking: null, lines: [...state.lines, newLine(name, `l${++lines.current}`)] }),
        onLine: (lineKey, next) => change({ lines: next === null ? state.lines.filter((line) => line.key !== lineKey) : state.lines.map((line) => (line.key === lineKey ? { ...line, ...next } : line)) }),
        onDraft: change,
        onPhoto: (fileId) => {
          if (state.shown?.id === fileId) return setState((current) => (current ? { ...current, shown: null } : current))
          photoAddress(api, fileId).then(
            (url) => setState((current) => (current?.note?.photos.includes(fileId) ? { ...current, shown: { id: fileId, url } } : current)),
            () => toast(t('readFailed'), 'danger'),
          )
        },
        // Its address lives for a minute: a new one for the file.
        onPhotoUndrawn: () => {
          const shown = state.shown
          if (!shown) return
          photoAddress(api, shown.id).then(
            (url) => setState((current) => (current?.shown?.id === shown.id ? { ...current, shown: { id: shown.id, url, undrawn: true } } : current)),
            () => toast(t('readFailed'), 'danger'),
          )
        },
        onPhotos: (photos) => change({ photos }),
        onPress: () => void press(),
        onClose: () => {
          if (state.busy) return
          clearTimeout(wait.current)
          read.current++
          setState(null)
        },
      }}
    />
  ) : null
  return { open, openNote, element }
}
