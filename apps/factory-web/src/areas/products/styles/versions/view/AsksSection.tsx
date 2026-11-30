'use client'

import { ArrowLeftRight, Check, Send } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { PartReading, Section } from '../../../../../lib/record-sections/Kit'
import { useWords } from '../../../changes/parts'
import { useProductWords } from '../../record/product-words'
import { ASK_MAX, ASK_TONE, askLinesOf, markDoneOf, type AsksActions, type AsksModel } from '../asks-model'
import { shortDay } from '../history-model'

/**
 * owr-s4-8 step 3 — "Changes asked" (design prototype prod.js prodChanges; walks 64, 66): the asks of the product, newest first, each
 * with its words, "<who> · <day>" and its flag Open / Done; "Mark as done" (check) on an open one for who holds today's change right
 * (held with why on one's own ask: four eyes); under them "What must change?" (For example: a wider collar, 200) → "Ask for the change"
 * (send). Yellow while one is open. Without the read right it says so in one line; without the ask right there is no field.
 */
export function AsksSection({ model, actions }: { model: AsksModel | undefined; actions?: AsksActions }) {
  const { t, tp } = useProductWords()
  const { t: tc, say, locale } = useWords()
  if (!model) return null
  const part = model.part
  const rows = part.status === 'ready' ? askLinesOf(part.value.rows, model.me) : []
  const open = rows.filter((row) => row.state === 'open').length
  const answer = !model.can.view ? t('versions.asks.held') : part.status === 'ready' && rows.length === 0 ? t('versions.asks.none') : undefined
  return (
    <Section id="pd-vr-asks" icon={<ArrowLeftRight />} tone={open > 0 ? 'yellow' : 'slate'} count={rows.length || null} title={t('versions.asks.title')} answer={answer} info={<p>{t('versions.asks.info')}</p>}>
      {!model.can.view ? null : part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <Banner
          tone="danger"
          title={t('versions.asks.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry?.()}>
              {t('versions.asks.retry')}
            </Button>
          }
        >
          {tc(part.problem)}
        </Banner>
      ) : rows.length > 0 ? (
        <ul className="fw-pd-reqs" aria-label={t('versions.asks.title')}>
          {rows.map((row) => {
            const mark = markDoneOf(row, model.can, model.busy)
            return (
              <li key={row.id} className="fw-pd-req">
                <ArrowLeftRight size={14} aria-hidden />
                <span className="fw-pd-req-text">
                  <span>{row.text}</span>
                  {/* owr-s4-14b (SP-22 / SP-23; prod.js:136 `fmtT(c.t).slice(0, 5)`): the day as the design, "26/11". */}
                  <small>{[say(row.who), shortDay(row.at, locale)].filter(Boolean).join(' · ')}</small>
                </span>
                <Pill tone={ASK_TONE[row.state]}>{t(`versions.asks.state.${row.state}`)}</Pill>
                {mark === 'hidden' ? null : (
                  <Button size="sm" heldReason={mark === 'own' ? t('versions.asks.ownHeld') : mark === 'busy' ? tp('held.busy') : null} onClick={() => actions?.onDone?.(row.id)} aria-label={t('versions.asks.markDoneOf', { text: row.text })}>
                    <Check size={14} aria-hidden /> {t('versions.asks.markDone')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
      {part.status === 'ready' && !part.value.complete ? <p className="fw-st-hint">{t('versions.asks.newest', { count: rows.length })}</p> : null}
      {model.can.request ? <AskForm model={model} actions={actions} /> : null}
      {model.problem?.ns === 'changes' ? <Banner tone="danger" title={tc(model.problem.key)} /> : null}
      {/* The last write in words (the prototype's toast "The change is asked." / "Done."). */}
      {model.said ? (
        <p className="fw-pd-said" role="status">
          <Check size={14} aria-hidden /> {t(model.said)}
        </p>
      ) : null}
    </Section>
  )
}

/** "What must change?" → "Ask for the change": one field (the ask's reason, S4 lead), Enter sends; empty → "Write what must change first." */
function AskForm({ model, actions }: { model: AsksModel; actions?: AsksActions }) {
  const { t, tp } = useProductWords()
  return (
    <form
      className="fw-pd-ask"
      onSubmit={(event) => {
        event.preventDefault()
        actions?.onAsk?.()
      }}
    >
      <div className="fw-pd-ask-field">
        <Field label={t('versions.asks.field')} error={model.problem?.ns === 'overview' ? t(model.problem.key) : undefined}>
          <Input value={model.text} maxLength={ASK_MAX} placeholder={t('versions.asks.placeholder')} onChange={(event) => actions?.onText?.(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" size="sm" heldReason={model.busy ? tp('held.busy') : null}>
        <Send size={14} aria-hidden /> {t('versions.asks.ask')}
      </Button>
    </form>
  )
}
