'use client'

import { useId, useState } from 'react'
import { Field } from '@nexus/ui/components'
import { Button, Input, Select, Spinner } from '@nexus/ui/primitives'
import type { ReturnableLine, ReturnLine } from '../../api'
import { asksWhy, EMPTY_DECISION, returnableKey } from '../../model'
import type { RmaActions, RmaModel } from '../../view-model'
import { say, useWords } from '../../view/parts'

/**
 * What must be known before the goods of a row may go anywhere (its rules: factory-domain sales/returns/rules.ts):
 *   a free row (the customer's own words)   "Which garment is it?" — one of the garments this customer got, the return's own order first;
 *                                           not among them: a protective garment or not. Until somebody says it, it counts as one. The
 *                                           answer can be changed until the row is decided; a garment picked stays.
 *   back into stock with a named fault      why, in a few words; it is kept with the decision.
 */
export function WhichGarment({ line, model, actions }: { line: ReturnLine; model: RmaModel; actions?: RmaActions }) {
  if (line.kind !== 'FREE' || line.disposition !== null) return null
  return line.asksWhich ? <Ask line={line} model={model} actions={actions} /> : <Said line={line} model={model} actions={actions} />
}

/** Under the decision: why it goes back into stock all the same; decided, the reason that was kept. */
export function RestockWhy({ line, model, actions }: { line: ReturnLine; model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  if (line.disposition !== null) return line.outcomeReason ? <p className="fw-q-hint">{t('decide.whyKept', { why: line.outcomeReason })}</p> : null
  return asksWhy(model.decisions[line.id] ?? EMPTY_DECISION, line) ? <Why line={line} model={model} actions={actions} /> : null
}

/** The free rows, above the lines: said before the goods arrive, the warehouse sees it at the door. */
export function WhichGarments({ model, actions }: { model: RmaModel; actions?: RmaActions }) {
  return (
    <>
      {model.rma.lines
        .filter((line) => line.kind === 'FREE' && line.disposition === null)
        .map((line) => (
          <WhichGarment key={line.id} line={line} model={model} actions={actions} />
        ))}
    </>
  )
}

/** What this row can be: enough pieces left; the return's own order first. */
export function garmentsFor(line: Pick<ReturnLine, 'quantity'>, returnable: readonly ReturnableLine[], orderId: string | null): readonly ReturnableLine[] {
  const fit = returnable.filter((entry) => entry.left >= line.quantity)
  const own = (entry: ReturnableLine) => orderId !== null && entry.order?.id === orderId
  return [...fit.filter(own), ...fit.filter((entry) => !own(entry))]
}

function heldWords(model: RmaModel, t: ReturnType<typeof useWords>): string | null {
  return !model.can.manage ? t('which.held') : model.offline ? t('held.offline') : model.which?.busy ? t('quality:common.working') : null
}

function Ask({ line, model, actions }: { line: ReturnLine; model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  const id = useId()
  const [picked, setPicked] = useState('')
  const which = model.which
  const garments = garmentsFor(line, which?.returnable ?? [], model.rma.salesOrder?.id ?? null)
  const sold = garments.find((entry) => returnableKey(entry) === picked) ?? null
  const held = heldWords(model, t)
  return (
    <section className="fw-q-stack" aria-label={t('which.title', { seq: line.seq })}>
      <strong>{t('which.title', { seq: line.seq })}</strong>
      <span className="fw-q-hint">{t('which.why', { words: line.description })}</span>
      {which?.refused?.lineId === line.id && <span role="alert">{say(t, which.refused.words)}</span>}
      {which?.problem ? (
        <span className="fw-q-actions" role="alert">
          {t(which.problem)}
          <Button size="sm" onClick={() => actions?.onWhichAgain?.()}>
            {t('which.again')}
          </Button>
        </span>
      ) : (
        <Field label={t('which.garment')} htmlFor={id} hint={which?.returnable && garments.length === 0 ? t('which.none') : undefined}>
          <span className="fw-q-actions">
            <Select id={id} value={sold ? picked : ''} disabled={held !== null || garments.length === 0} onChange={(event) => setPicked(event.target.value)}>
              <option value="">{model.can.manage && !which?.returnable ? t('which.reading') : t('which.pick')}</option>
              {garments.map((entry) => (
                <option key={returnableKey(entry)} value={returnableKey(entry)}>
                  {[entry.description, entry.order ? t('which.order', { number: entry.order.number }) : null, entry.ppe ? t('newReturn.ppe') : null].filter(Boolean).join(' · ')}
                </option>
              ))}
            </Select>
            <Button size="sm" variant="primary" heldReason={held ?? (sold ? null : t('which.pickFirst'))} onClick={() => sold && actions?.onWhichGarment?.(line.id, sold)}>
              {which?.busy === line.id ? <Spinner size={12} /> : null} {t('which.this')}
            </Button>
          </span>
        </Field>
      )}
      <span className="fw-q-actions" role="group" aria-label={t('which.notThere')}>
        <span className="fw-q-hint">{t('which.notThere')}</span>
        <Button size="sm" heldReason={held} onClick={() => actions?.onProtective?.(line.id, true)}>
          {t('which.yes')}
        </Button>
        <Button size="sm" heldReason={held} onClick={() => actions?.onProtective?.(line.id, false)}>
          {t('which.no')}
        </Button>
      </span>
    </section>
  )
}

function Said({ line, model, actions }: { line: ReturnLine; model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  return (
    <span className="fw-q-actions">
      <span>{t(line.protective ? 'which.saidYes' : 'which.saidNo', { seq: line.seq })}</span>
      {model.which?.refused?.lineId === line.id && <span role="alert">{say(t, model.which.refused.words)}</span>}
      <Button size="sm" heldReason={heldWords(model, t)} aria-label={t('which.changeOf', { seq: line.seq })} onClick={() => actions?.onProtective?.(line.id, null)}>
        {t('which.change')}
      </Button>
    </span>
  )
}

function Why({ line, model, actions }: { line: ReturnLine; model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  const id = useId()
  return (
    <Field label={t('decide.why')} hint={t('decide.whyHint')} required htmlFor={id}>
      <Input id={id} value={model.decisions[line.id]?.why ?? ''} maxLength={500} onChange={(event) => actions?.onDecision?.(line.id, { why: event.target.value })} />
    </Field>
  )
}
