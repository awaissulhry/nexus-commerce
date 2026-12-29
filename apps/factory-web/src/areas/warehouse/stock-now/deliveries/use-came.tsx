'use client'

import { asJpegs, cannotGo } from './photos'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { NotGoodFault } from '@nexus/factory-domain/inventory/deliveries/came'
import { useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useLocale } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { quantity } from '../../../_shared/buying/model'
import { uploadClaimPhoto } from '../../../purchasing/claims/api'
import { uploadDdtPhoto } from '../../receipts/daily-api'
import { useStockWords } from '../words'
import { putInStock, readDeliveryWindow, takeBack, type CameAnswer, type DeliveryFacts } from './api'
import { bodyOf, cameHeld, cameOf, draftOf, hidesFromList, nameOf, numberOf, typed, type CameDraft, type CameLineDraft, type Phrase } from './model'
import { CameWindow, type CameWindowModel } from './view/CameWindow'
import { NotGoodWindow } from './view/NotGoodWindow'
import { wordFor } from '@nexus/factory-domain/product/units/words'

/**
 * "It came…" for every page that takes a delivery in (Stock › Deliveries, Buying › Ordered, an order's page): it reads what is still to come,
 * keeps what the person changed, puts the delivery in stock with ONE command, sends the photos up, and says what happened with its Undo. The
 * supplier hears what was wrong when the Undo is over; the server holds the message, not this page.
 */
type State = CameWindowModel & { readonly purchaseOrderId: string }

function refusalOf(error: unknown): Phrase {
  if (!isApiError(error)) return { key: 'came.problem.lost' }
  if (error.kind === 'forbidden') return { key: 'came.problem.forbidden' }
  if (error.kind === 'not_found') return { key: 'came.problem.gone' }
  const paths = error.issues.map((issue) => String(issue.path))
  if (paths.some((path) => path.endsWith('/version'))) return { key: 'came.problem.changed' }
  if (paths.some((path) => path.endsWith('NEEDS_YES_FIRST'))) return { key: 'came.problem.yesFirst' }
  if (paths.some((path) => path.endsWith('/quantity'))) return { key: 'came.problem.tooMuch' }
  if (paths.some((path) => path.endsWith('/contactId'))) return { key: 'came.problem.contact' }
  return { key: 'came.problem.other' }
}

export function useCameWindow({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const t = useStockWords()
  const locale = useLocale()
  const comma = locale === 'it'
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const session = useOfficeSession()
  // The company's rule for leather stands with the rules of the floor.
  const settingsHref = session.permissions.includes('production.settings.view') && session.permissions.includes('purchasing.view') ? `${companyPrefix(session.company?.code ?? '')}/production/settings` : null
  const [state, setState] = useState<State | null>(null)
  const [bad, setBad] = useState<{ readonly lineId: string; readonly hideKey: string | null } | null>(null)
  const [stops, setStops] = useState<readonly OverrideWarning[] | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)
  const now = useRef(state)
  now.current = state

  const load = useCallback(
    async (purchaseOrderId: string) => {
      const id = ++read.current
      setState({ purchaseOrderId, facts: { status: 'loading' }, draft: null, photos: [], paperPhotos: [], busy: false, problem: null })
      try {
        const facts = await readDeliveryWindow(api, purchaseOrderId)
        if (id === read.current) setState((current) => (current ? { ...current, facts: { status: 'ready', value: facts }, draft: draftOf(facts, comma) } : current))
      } catch {
        if (id === read.current) setState((current) => (current ? { ...current, facts: { status: 'error' } } : current))
      }
    },
    [api, comma],
  )
  const open = useCallback(
    (purchaseOrderId: string) => {
      key.current = newIdempotencyKey()
      setBad(null)
      setStops(null)
      void load(purchaseOrderId)
    },
    [load],
  )
  const close = useCallback(() => {
    if (now.current?.busy) return
    read.current++
    setState(null)
    setBad(null)
    setStops(null)
  }, [])

  const change = useCallback((next: Partial<CameDraft>) => setState((current) => (current?.draft ? { ...current, problem: null, draft: { ...current.draft, ...next } } : current)), [])
  const changeLine = useCallback((id: string, next: Partial<CameLineDraft>) => setState((current) => (current?.draft ? { ...current, problem: null, draft: { ...current.draft, lines: current.draft.lines.map((line) => (line.id === id ? { ...line, ...next } : line)) } } : current)), [])

  /** The photos go up after the delivery is in stock; the message to the supplier waits for them on the server. */
  const sendPhotos = useCallback(
    async (done: CameAnswer, photos: readonly File[], paperPhotos: readonly File[]) => {
      let lost = 0
      const claim = done.badDelivery
      for (const photo of claim ? photos : []) await uploadClaimPhoto(api, claim!.id, photo, photo.name).catch(() => lost++)
      for (const photo of paperPhotos) await uploadDdtPhoto(api, done.receipt.id, photo, photo.name).catch(() => lost++)
      if (lost > 0) toast(t('done.photosLost', { count: lost }), 'danger')
    },
    [api, t, toast],
  )

  const said = useCallback(
    (facts: DeliveryFacts, done: CameAnswer) => {
      if (done.waitsForYes) return toast(t('done.waitsYes', { number: done.receipt.number }), 'info')
      const parts = [
        t('done.inStock', { count: done.things }),
        ...done.onHold.slice(0, 2).map((part) => t('done.onHold', { quantity: quantity(part.quantity, locale), uom: wordFor(quantity(part.quantity, locale), t(`uom.${part.uom}`)), thing: part.name })),
        ...(done.missing.length > 0 ? [t('done.missing', { count: done.missing.length })] : []),
        ...(done.telling ? [t(`done.${done.telling.how}`, { supplier: facts.supplier.name })] : []),
        ...(done.tags.printing > 0 ? [t('done.tags', { count: done.tags.printing })] : []),
      ]
      const message = parts.join(' ')
      // Who may take a delivery back sees the Undo; for the others the message is plain, as the window said before the press.
      if (!facts.may.takeBack) return toast(message, 'success')
      doneWithUndo({
        message,
        undone: t('done.back', { supplier: facts.supplier.name }),
        undo: async (undoKey) => {
          await takeBack(api, done.receipt.id, null, undoKey)
        },
        refusal: (error) => (isApiError(error) ? t('done.backNo') : null),
        onAnswer: onChanged,
      })
    },
    [api, doneWithUndo, locale, onChanged, t, toast],
  )

  const press = useCallback(
    async (passed?: OverrideInput) => {
      const current = now.current
      if (!current || current.busy || current.facts.status !== 'ready' || !current.draft) return
      const facts = current.facts.value
      if (cameHeld(facts, current.draft)) return
      setState({ ...current, busy: true, problem: null })
      try {
        const done = await putInStock(api, { ...bodyOf(facts, current.draft, current.photos.length), ...(passed ? { override: passed } : {}) }, key.current)
        setState(null)
        setStops(null)
        said(facts, done)
        onChanged()
        await sendPhotos(done, current.photos, current.paperPhotos)
      } catch (error) {
        key.current = newIdempotencyKey()
        const warnings = overrideWarningsOf(error)
        setState((state) => (state ? { ...state, busy: false, problem: warnings ? null : refusalOf(error) } : state))
        setStops(warnings ?? null)
      }
    },
    [api, onChanged, said, sendPhotos],
  )

  const facts = state?.facts.status === 'ready' ? state.facts.value : null
  const badLine = bad && facts && state?.draft ? { line: facts.lines.find((line) => line.purchaseOrderLineId === bad.lineId)!, own: state.draft.lines.find((line) => line.id === bad.lineId)! } : null
  const badHide = badLine && bad?.hideKey ? (badLine.own.hides.find((hide) => hide.key === bad.hideKey) ?? null) : null

  const doneBad = (fault: NotGoodFault, count: string, word: string) => {
    if (!bad || !badLine) return
    if (badHide) changeLine(bad.lineId, { hides: badLine.own.hides.map((hide) => (hide.key === badHide.key ? { ...hide, notGood: { fault, word } } : hide)) })
    else changeLine(bad.lineId, { notGood: { fault, quantity: count, word } })
    setBad(null)
  }

  const element: ReactNode = state ? (
    <>
      <CameWindow
        model={{ ...state, settingsHref }}
        actions={{
          onDraft: change,
          onLine: changeLine,
          onNotGood: (lineId, hideKey) => setBad({ lineId, hideKey }),
          onListText: (lineId, text) => {
            const list = hidesFromList(text, facts?.grades ?? [], comma)
            if (list.hides.length > 0) changeLine(lineId, { hides: list.hides })
          },
          onPhotos: (photos) => {
            setState((current) => (current ? { ...current, photos } : current))
            if (cannotGo(photos) === 0) return
            // Made ready while the person goes on; what they took away or added meanwhile stays as they left it.
            void asJpegs(photos).then((ready) => setState((current) => (current ? { ...current, photos: current.photos.map((photo) => ready[photos.indexOf(photo)] ?? photo) } : current)))
          },
          onPaperPhotos: (paperPhotos) => setState((current) => (current ? { ...current, paperPhotos } : current)),
          onPress: () => void press(),
          onRetry: () => void load(state.purchaseOrderId),
          onClose: close,
        }}
      />
      {badLine ? (
        <NotGoodWindow
          key={`${bad!.lineId}-${bad!.hideKey ?? ''}`}
          ask={{
            thing: badHide ? t('bad.hide', { number: badLine.own.hides.indexOf(badHide) + 1, thing: nameOf(badLine.line) }) : nameOf(badLine.line),
            came: t('bad.came', { quantity: badHide ? badHide.area : quantity(cameOf(badLine.line, badLine.own) ?? '0', locale), uom: t(`uom.${badLine.line.uom}`) }),
            quantity: badHide ? null : (badLine.own.notGood?.quantity ?? typed(numberOf(badLine.own.came) ?? '', comma)),
            uom: t(`uom.${badLine.line.uom}`),
            fault: (badHide ? badHide.notGood?.fault : badLine.own.notGood?.fault) ?? null,
            word: (badHide ? badHide.notGood?.word : badLine.own.notGood?.word) ?? '',
          }}
          onDone={doneBad}
          onGood={
            (badHide ? badHide.notGood : badLine.own.notGood)
              ? () => {
                  if (badHide) changeLine(bad!.lineId, { hides: badLine.own.hides.map((hide) => (hide.key === badHide.key ? { ...hide, notGood: null } : hide)) })
                  else changeLine(bad!.lineId, { notGood: null })
                  setBad(null)
                }
              : null
          }
          onClose={() => setBad(null)}
        />
      ) : null}
      <DoItAnywayWindow open={stops !== null} onClose={() => setStops(null)} warnings={stops ?? []} problem={null} act={{ words: t('came.press'), run: (passed) => void press(passed), busy: state.busy }} />
    </>
  ) : null

  return { open, close, element }
}
