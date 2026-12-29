'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { ApiError } from '../../../../lib/api/errors'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { withAnyway } from '../../../../lib/window-shell/ask-anyway'
import { undoLost } from '../../../../lib/undo/model'
import { listTypes } from '../../settings/api'
import { createStyle, listBrands, listScales, startRevision, type BrandRow, type ScaleRow } from '../api'
import { CODE_TRIES, codeFromName, codeTry, isOwnKind, kindsOffered, type TypeChip } from '../list/list-model'
import { writeProblem } from '../problems'
import { fillDesign, makeLike, readOffer, undoMade, type Offer } from './api'
import { offeredTo, declarationStopOf, coloursOf, fillBodyOf, heldOf, likeBodyOf, madeWords, NEW_NS, newForm, ownCustomerOf, productOf, sizingOf, withProduct, withWay, type NewForm, type NewStart, answerOf } from './model'
import { NewProductWindow } from './view/NewProductWindow'

/**
 * "A new product": reads what it offers, makes it in one press, says it with its Undo and opens its page. Used by the product list (New
 * product…), by the card "What is still open" of a product that came with an order (the design named), and by a line of an order or a quote that needs
 * a product which is not there yet (its name and its customer named).
 *
 *   one key for one try   pressed again after a lost answer, a product is never made twice
 *   the guess             a design picked brings the product the app thinks it is like; the person's own pick stays
 */
export interface NewProduct {
  readonly open: (start?: NewStart) => void
  readonly window: ReactNode
}

const SEARCH_WAIT_MS = 250

export function useNewProduct(host: {
  readonly companyId: string | null
  /** The person may list the customers (parties.view). */
  readonly brands: boolean
  /** A product is made or filled: open its page. */
  readonly onMade: (styleId: string, name: string) => void
  /** Something changed that the page behind reads. */
  readonly onChanged: () => void
  readonly onClosed?: () => void
  /** Closed without a product: nothing was made. */
  readonly onCancel?: () => void
}): NewProduct {
  const api = useOfficeApi()
  const t = useT(NEW_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [form, setForm] = useState<NewForm | null>(null)
  const [offer, setOffer] = useState<Offer | null>(null)
  const [find, setFind] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [scales, setScales] = useState<ScaleRow[] | null>(null)
  const [types, setTypes] = useState<readonly TypeChip[] | null>(null)
  const [brands, setBrands] = useState<readonly BrandRow[] | null>(null)
  const tp = useT('products')
  const kinds = useMemo(() => kindsOffered(types, (kind) => tp(`productType.${kind}`)), [tp, types])
  const customers = useMemo(() => brands?.map((brand) => ({ id: brand.id, name: brand.tradeName ?? brand.legalName })) ?? null, [brands])
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** "No" was stopped: the product can be made with the question open. */
  const [later, setLater] = useState(false)
  const [round, setRound] = useState(0)
  /** What an empty product is made with (the kinds, the size lists) could not be read: the window says it, and the next press reads it again. */
  const [unread, setUnread] = useState(false)
  const [again, setAgain] = useState(0)
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)
  /** The first product of a factory: there is none to be like, so the window starts on the empty one, until the person picks a way. */
  const picked = useRef(false)
  const isOpen = form !== null
  const designId = form?.way === 'DESIGN' ? (form.designId ?? undefined) : undefined
  const forId = form?.them?.id ?? null

  useEffect(() => {
    if (!isOpen) return
    const controller = new AbortController()
    const wait = setTimeout(
      () =>
        void readOffer(api, { designId, customerId: forId ?? undefined, find }, controller.signal)
          .then((all) => {
            const next = offeredTo(all, forId)
            setOffer(next)
            // The design's guess is picked until the person picks another; a product picked before stays while it is listed.
            setForm((current) => {
              if (current?.way === 'LIKE' && !picked.current && find === '' && next.products.length === 0) return withWay(current, 'EMPTY', next)
              if (!current || current.way !== 'DESIGN') return current
              const design = current.designId ?? next.designs[0]?.id ?? null
              const guess = current.fromId === null && design === (designId ?? null) ? next.products.find((product) => product.id === next.guess) : undefined
              return { ...(guess ? withProduct(current, guess) : current), designId: design }
            })
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return
            // The design was filled or taken meanwhile: read the list without it.
            if (designId && error instanceof ApiError && error.status === 404) {
              setProblem(t('problem.gone'))
              setForm((current) => (current ? { ...current, designId: null, fromId: null } : current))
            } else setProblem(t('problem.read'))
          }),
      find ? SEARCH_WAIT_MS : 0,
    )
    return () => {
      clearTimeout(wait)
      controller.abort()
    }
  }, [api, designId, find, forId, isOpen, round, t])

  // The kinds and the customers it can be for: read once, when the window first opens. Without them both follow the product it is like.
  const { companyId, brands: mayBrands } = host
  useEffect(() => {
    if (!isOpen || types !== null) return
    let live = true
    listTypes(api, companyId)
      .then((rows) => (live ? setTypes(rows.filter((row) => row.status === 'ACTIVE').map((row) => ({ id: row.id, name: row.name, productType: row.productType, says: row.effective.defaults.defaultPpeCategory?.value ?? null }))) : undefined))
      .catch(() => (live ? setUnread(true) : undefined))
    if (mayBrands)
      listBrands(api)
        .then((rows) => (live ? setBrands(rows) : undefined))
        .catch(() => undefined)
    return () => {
      live = false
    }
  }, [again, api, companyId, isOpen, mayBrands, types])

  useEffect(() => {
    if (form?.way !== 'EMPTY' || scales !== null) return
    let live = true
    listScales(api, host.companyId)
      .then((rows) => (live ? setScales(rows) : undefined))
      .catch(() => (live ? setUnread(true) : undefined))
    return () => {
      live = false
    }
  }, [again, api, form?.way, host.companyId, scales])

  const open = useCallback((start: NewStart = {}) => {
    picked.current = start.way !== undefined
    setForm(newForm(start))
    setOffer(null)
    setFind('')
    setChoosing(false)
    setTried(false)
    setProblem(null)
    setUnread(false)
  }, [])
  const close = () => {
    setForm(null)
    host.onClosed?.()
  }

  const held = form ? heldOf(form, offer, { kinds: kinds.length, scales: scales?.length ?? null }) : null

  /** EMPTY without its lists: while they come, the button shows that it works, so no press is lost. */
  const listsMissing = form?.way === 'EMPTY' && (scales === null || types === null)

  /** The one try's key: the same body sent again is the same act. */
  const keyFor = (body: unknown): string => {
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    return key.current.key
  }

  /** `later`: this person may not say "no" of riding clothing; the product is made, and who keeps the declarations answers. */
  const makeEmpty = async (now: NewForm, later = false): Promise<void> => {
    const kind = kinds.find((one) => one.id === now.kindId)
    const sizing = sizingOf(now, scales ?? [])!
    const make = async (attempt: number): Promise<{ id: string }> => {
      try {
        return await withAnyway((override) => createStyle(api, { ...(override ? { override } : {}), companyId: host.companyId, code: codeTry(codeFromName(now.name), attempt), name: now.name.trim(), productType: kind?.productType ?? 'JACKET', productTypeProfileId: kind && isOwnKind(kind) ? kind.id : null, season: null, brandPartyId: now.brandPartyId, ...ownCustomerOf(now), ...sizing, ...answerOf(now.protects === true, kind, later), colourways: coloursOf(now.colours) }))
      } catch (error) {
        if (attempt < CODE_TRIES && writeProblem(error).key === 'problem.write.codeTaken') return make(attempt + 1)
        throw error
      }
    }
    const style = await make(1)
    await startRevision(api, style.id).catch(() => undefined)
    close()
    host.onChanged()
    host.onMade(style.id, now.name.trim())
  }

  const make = async (later = false): Promise<void> => {
    if (!form || busy) return
    if (listsMissing && unread) {
      setUnread(false)
      setAgain((current) => current + 1)
    }
    if (held || listsMissing) {
      setTried(true)
      return
    }
    setBusy(true)
    setProblem(null)
    setLater(false)
    try {
      if (form.way === 'EMPTY') return await makeEmpty(form, later)
      const way = form.way
      // Two bodies, each for its own door.
      const like = way === 'LIKE' ? likeBodyOf(form, offer, t) : null
      const fill = way === 'LIKE' ? null : fillBodyOf(form, offer, t)
      const body = like ?? fill
      if (!body) return
      const idempotencyKey = keyFor({ way, designId: form.designId, body })
      const made = like ? await makeLike(api, like, idempotencyKey) : await fillDesign(api, form.designId!, fill!, idempotencyKey)
      key.current = null
      close()
      const said = madeWords(made, way, t)
      if (made.mayUndo)
        doneWithUndo({
          message: said,
          undone: t('said.undone'),
          undo: async (undoKey) => {
            await undoMade(api, made.product.id, undoKey)
          },
          refusal: (error) => (error instanceof ApiError && error.status === 409 ? t('problem.ordered') : null),
          onAnswer: host.onChanged,
        })
      else toast(said, 'success')
      host.onChanged()
      host.onMade(made.product.id, made.product.name)
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null
      const stopped = form.way === 'EMPTY' ? declarationStopOf(error) : null
      if (undoLost(error)) setProblem(t('problem.lost'))
      else if (stopped) {
        // A "no" of riding clothing: closed without a reason, nothing happened; without the right, who may is said, and the product can be made without it.
        setProblem(stopped === 'STOP' ? t('protects.stopped') : null)
        setLater(stopped === 'STOP')
      } else {
        key.current = null
        setProblem(t(status === 403 ? 'problem.forbidden' : status === 409 || status === 404 ? 'problem.gone' : (status === 400 || status === 422) && form.kindId !== productOf(offer, form)?.kindId ? 'problem.kindFits' : 'problem.failed'))
        if (status === 409 || status === 404) setRound((current) => current + 1)
      }
    } finally {
      setBusy(false)
    }
  }

  return {
    open,
    window: form ? (
      <NewProductWindow
        model={{ later, form, offer, find, choosing, kinds: form.way === 'EMPTY' ? kinds : kinds.filter(isOwnKind), customers, lists: scales, reading: listsMissing && !unread, busy, held: held ? t(held) : null, heldAt: held === 'held.kind' ? 'KIND' : held === 'held.protects' ? 'PROTECTS' : 'NAME', tried, problem: problem ?? (listsMissing && unread ? t('problem.lists') : null) }}
        actions={{
          onLater: () => void make(true),
          // The usual size lists were made: they are read, and the field shows the first.
          onLists: () => setScales(null),
          onForm: (next) => {
            setForm(next)
            setProblem(null)
            setLater(false)
            if (next.way !== form.way) {
              picked.current = true
              setTried(false)
              setFind('')
              setChoosing(false)
            }
          },
          onFind: setFind,
          onChoosing: (on) => {
            setChoosing(on)
            setFind('')
          },
          onMake: () => void make(),
          onClose: () => {
            close()
            host.onCancel?.()
          },
        }}
      />
    ) : null,
  }
}
