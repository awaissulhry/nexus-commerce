'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Send, Tag as TagIcon } from 'lucide-react'
import { Banner, Field, SummaryTable, useToast } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, Skeleton } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { formatDate, formatMoney } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { readAgreed } from '../../../finance/agreed-prices/api'
import { keepAgreedPrices } from '../keep-agreed'
import { agreePrice, readPrice, setPrice, takeAgreedBack, takePriceBack, type PriceOf, type PriceView } from './api'
import { askStartsOn, bodyOf, fieldOf, fieldProblem, goesFree, heldOf, keepable, lineTotal, mayAgree, priceIn, priceStays, problemOf, REASON_MIN, someFixed, sumOf, type Problem, type TypedPrices } from './model'
import { usePriceWords } from './words'
import './set-price.css'
import { pageYear } from '../../../../lib/i18n/clock'
import { sized } from '../../../../lib/size'
import { paidWithVat } from '../../../../lib/lines-grid/vat-on-top'

/**
 * "Set the price" of one order, for who sees prices: every line with its field, the sum, and two ticks — the customer must say yes (asked on its
 * Home; the order never waits for it) and keep it as the agreed price of the year. One press; the message has its Undo until the customer answers.
 * The same window on Today, on the order before and after its Confirm, and from "What waits".
 */
export function SetPriceWindow({ of, onClose, onDone }: { readonly of: PriceOf; readonly onClose: () => void; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const p = usePriceWords()
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [view, setView] = useState<PriceView | null>(null)
  const [typed, setTyped] = useState<TypedPrices>({})
  const [ask, setAsk] = useState<boolean | null>(null)
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [why, setWhy] = useState('')
  const [how, setHow] = useState('')
  // One key while the body is the same: a press after a lost answer never sets it twice.
  const key = useRef<{ body: string; key: string } | null>(null)
  const { kind, recordId } = of
  const record = useMemo<PriceOf>(() => ({ kind, recordId }), [kind, recordId])

  useEffect(() => {
    const abort = new AbortController()
    readPrice(api, record, abort.signal).then(setView, () => (abort.signal.aborted ? undefined : setProblem({ key: 'problem.read' })))
    return () => abort.abort()
  }, [api, record])

  const asks = ask ?? (view ? askStartsOn(view) : false)
  const held = heldOf(view, typed, asks, busy, why)
  const kept = view ? keepable(view, typed) : []
  const mayKeep = session.permissions.includes('pricelists.manage') && view?.currency === 'EUR' && kept.length > 0
  const year = pageYear()
  const number = view?.number ?? p('noNumber')
  const money = (value: number | null) => (value === null || !view ? '—' : formatMoney(value, view.currency, locale))

  const send = () => {
    if (!view || held) return
    const body = bodyOf(view, typed, asks, why)
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    setPrice(api, record, body, key.current.key).then(
      (made) => {
        onClose()
        onDone()
        const message = p(made.view.state.second === 'WAITS' ? (asks ? 'done.asksAfter' : 'done.second') : asks ? 'done.asked' : 'done.saved', { number })
        const { givenId } = made
        if (made.undo && givenId) {
          doneWithUndo({
            message,
            undo: async (undoKey) => void (await takePriceBack(api, record, givenId, undoKey)),
            undone: p('done.undone', { number }),
            refusal: (error) => (isApiError(error) && error.kind === 'conflict' ? p('done.answered') : null),
            onAnswer: onDone,
          })
        } else toast(message, 'success')
        if (keep && mayKeep) void keepThem(view, kept).then((all) => (all ? undefined : toast(p('done.kept'), 'warning')))
      },
      (error: unknown) => {
        setBusy(false)
        // Read again, for the next press; what was typed stays in its field.
        if (isApiError(error) && error.kind === 'conflict') void readPrice(api, record).then(setView, () => undefined)
        setProblem(problemOf(error, locale))
      },
    )
  }

  /** "They said yes elsewhere": the words stand on the order, its invoice waits no more. */
  const agree = () => {
    if (!view || busy || how.trim().length < REASON_MIN) return
    const text = `agreed:${how.trim()}`
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    agreePrice(api, record, how.trim(), key.current.key).then(
      ({ agreedId }) => {
        onClose()
        onDone()
        doneWithUndo({ message: p('agree.done', { number }), undo: async (undoKey) => void (await takeAgreedBack(api, record, agreedId, undoKey)), undone: p('agree.undone', { number }), refusal: () => null, onAnswer: onDone })
      },
      (error: unknown) => {
        setBusy(false)
        if (isApiError(error) && error.kind === 'conflict') void readPrice(api, record).then(setView, () => undefined)
        setProblem(problemOf(error, locale))
      },
    )
  }

  /** The prices kept as the agreed ones of the year, by the customer's own sheet; the order has them already, so one that does not go undoes nothing. */
  async function keepThem(now: PriceView, prices: typeof kept): Promise<boolean> {
    try {
      const sheet = (await readAgreed(api, { partyId: now.partyId })).sheets.find((found) => found.party.id === now.partyId) ?? null
      const lines = now.lines.map((line) => ({ id: line.lineId, kind: 'SIZE_GRID', styleId: line.styleId ?? '', material: line.materialValueId ? { valueId: line.materialValueId, name: line.material ?? '' } : null, quantity: line.pieces, takenOut: false }))
      return (await keepAgreedPrices(api, { lines, priceBasis: 'NET', currency: now.currency } as unknown as Parameters<typeof keepAgreedPrices>[1], sheet, prices)).length === 0
    } catch {
      return false
    }
  }

  return (
    <WindowShell
      open
      size="lg"
      icon={TagIcon}
      tone="emerald"
      onClose={onClose}
      title={p('title')}
      subtitle={view ? [number, view.subject || null, view.customer].filter(Boolean).join(' · ') : undefined}
      closeHeld={busy ? p('held.busy') : null}
      more={view ? <span className="fw-sp-note">{p(priceStays(view) ? 'staysNote' : 'backNote')}</span> : undefined}
      act={{ words: p(asks ? 'send' : 'save'), icon: asks ? <Send aria-hidden /> : undefined, held: held ? p(held.key, held.count === undefined ? undefined : { count: held.count }) : null, busy, onAct: send }}
    >
      <div className="fw-sp">
        {problem ? <Banner tone="danger" title={problem.words ?? p(problem.key ?? 'problem.failed')} /> : null}
        {view && someFixed(view) ? <Banner tone="info" title={p('left')} /> : null}
        {view?.state.state === 'TOO_HIGH' ? (
          <Banner tone="warning" title={p('tooHigh', { customer: view.customer })}>
            {view.state.words ? `“${view.state.words}”` : null}
          </Banner>
        ) : null}
        {view?.state.second ? <Banner tone={view.state.second === 'NO' ? 'warning' : 'info'} title={p(`second.${view.state.second}`, { customer: view.customer })} /> : null}
        {view?.state.state === 'WAITS' ? <Banner tone="info" title={p('waits', { customer: view.customer })} /> : null}
        {view === null ? (
          problem ? null : <Skeleton height={96} />
        ) : (
          <>
            <SummaryTable
              label={p('title')}
              columns={[p('col.what'), p('col.pieces'), p('col.each'), p('col.total')]}
              align={[undefined, 'right', 'right', 'right']}
              widths={[undefined, '72px', '150px', '130px']}
              density="roomy"
              stackOnPhone
              rows={[
                ...view.lines.map((line, index) => ({
                  id: line.lineId,
                  cells: [
                    <span key="what">
                      <b>{line.what}</b>
                      <span className="nds-summary-sub">{[line.material, line.agreed ? p('agreed') : line.from === 'LIST' ? p('fromList') : null, line.listed ? p('listed', { price: money(Number(line.listed)) }) : null, line.bySize && typed[line.lineId] === undefined ? p('bySize', { sizes: line.bySize.map((size) => `${sized(size.size)} ${money(Number(size.price))}`).join(', ') }) : null].filter(Boolean).join(' · ')}</span>
                    </span>,
                    String(line.pieces),
                    <span key="each" className="fw-sp-each">
                      <Input className="fw-sp-field" aria-invalid={fieldProblem(line, typed) !== null || undefined} aria-describedby={fieldProblem(line, typed) ? `fw-sp-most-${line.lineId}` : undefined} inputMode="decimal" autoFocus={index === 0} disabled={!line.open} value={fieldOf(line, typed)} aria-label={p('field', { what: line.what })} onChange={(event) => setTyped((now) => ({ ...now, [line.lineId]: event.target.value }))} />
                      {paidWithVat(priceIn(line, typed), view.vatOnTop, view.currency, locale) ? <span className="nds-summary-sub">{p('paid', { price: paidWithVat(priceIn(line, typed), view.vatOnTop, view.currency, locale)! })}</span> : null}
                      {fieldProblem(line, typed) ? (
                        <span id={`fw-sp-most-${line.lineId}`} className="fw-sp-most">
                          {p(fieldProblem(line, typed)!)}
                        </span>
                      ) : null}
                    </span>,
                    money(lineTotal(line, typed)),
                  ],
                })),
                ...(view.lines.length > 1 ? [{ id: 'sum', tone: 'total' as const, cells: [p('sum'), '', '', money(sumOf(view, typed))] }] : []),
              ]}
            />
            {view.agreedElsewhere ? <Banner tone="info" title={p('agreedElsewhere', { by: view.agreedElsewhere.by ?? '—', on: formatDate(view.agreedElsewhere.at, { locale }) })}>{`“${view.agreedElsewhere.words}”`}</Banner> : null}
            {mayAgree(view, typed) ? (
              <div className="fw-sp-agree">
                <Banner tone="warning" title={p(`waitsFor.${view.invoiceWaits}`, { customer: view.customer })} />
                <Field label={p('agree.title')}>
                  <Input value={how} maxLength={300} placeholder={p('agree.example')} onChange={(event) => setHow(event.target.value)} />
                </Field>
                <Button size="sm" heldReason={busy ? p('held.busy') : how.trim().length < REASON_MIN ? p('agree.held') : null} onClick={agree}>
                  {p('agree.press')}
                </Button>
              </div>
            ) : null}
            {view && goesFree(view, typed) ? (
              <Field label={p('free.title')} required>
                <Input value={why} maxLength={300} placeholder={p('free.example')} onChange={(event) => setWhy(event.target.value)} />
              </Field>
            ) : null}
            <div className="fw-sp-ticks">
              <CheckboxCard title={p('ask.title', { customer: view.customer })} description={p(view.heard ? 'ask.words' : 'ask.nobody', { customer: view.customer })} checked={asks} selected={asks} disabled={!view.heard || !view.open} onChange={(event) => setAsk(event.target.checked)} />
              {mayKeep ? <CheckboxCard title={p('keep.title', { year })} description={p('keep.words', { customer: view.customer, count: kept.length })} checked={keep} selected={keep} onChange={(event) => setKeep(event.target.checked)} /> : null}
            </div>
          </>
        )}
      </div>
    </WindowShell>
  )
}
