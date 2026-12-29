'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { listSites } from '../../../_shared/buying/api'
import { uploadDdtPhoto } from '../../receipts/daily-api'
import { useStockWords } from '../words'
import { readLoose, takeBack, takeInLoose, type LooseAnswer } from './api'
import { keepFor, lineOf, looseBody, looseHeld, looseRefusal, newLine } from './loose-model'
import { LooseWindow, type LooseState } from './view/LooseWindow'

/** How long the last letter waits before the names are asked: typing asks once, not at every letter. */
const TYPING_MS = 180

/**
 * "Goods without an order…": reads the suppliers and materials to pick, keeps what is typed, takes the goods in with one command: in stock
 * when who may decide says they are ours, with its Undo; else aside. A new supplier and new materials are made by the same command.
 */
export function useLooseWindow({ api, companyId, onChanged, onOrder }: { readonly api: ApiClient; readonly companyId: string | null; readonly onChanged: () => void; /** The window "It came…" of an order. */ readonly onOrder: (purchaseOrderId: string) => void }) {
  const t = useStockWords()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const prefix = companyPrefix(useOfficeSession().company?.code ?? '')
  const [state, setState] = useState<LooseState | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lines = useRef(0)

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
    setState({ sites: [], siteId: '', choices: null, supplier: null, supplierQ: '', itemQ: '', asking: null, answered: false, lines: [], paper: '', note: '', keep: false, photos: [], busy: false, problem: null })
    try {
      const sites = await listSites(api, companyId)
      const siteId = sites[0]?.id ?? ''
      setState((current) => (current ? { ...current, sites, siteId, ...(siteId ? {} : { problem: { key: 'loose.noSite' } }) } : current))
      if (siteId) await find(siteId, '', true)
    } catch {
      setState((current) => (current ? { ...current, problem: { key: 'readFailed' } } : current))
    }
  }, [api, companyId, find])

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
    try {
      const done = await takeInLoose(api, looseBody(state), key.current)
      setState(null)
      said(done, state.choices.may.takeBack, state.lines.length)
      onChanged()
      let lost = 0
      for (const photo of state.photos) await uploadDdtPhoto(api, done.receipt.id, photo, photo.name).catch(() => lost++)
      if (lost > 0) toast(t('done.photosLost', { count: lost }), 'danger')
    } catch (error) {
      key.current = newIdempotencyKey()
      const problem = !isApiError(error) ? { key: 'came.problem.lost' } : error.kind === 'forbidden' ? { key: 'came.problem.forbidden' } : looseRefusal(error.issues.map((issue) => String(issue.path)), state.supplier?.name ?? '')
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
  return { open, element }
}
