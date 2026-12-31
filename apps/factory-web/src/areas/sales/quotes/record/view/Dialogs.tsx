'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useStateOf } from '../../../../../lib/use-state-of'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import type { QuoteDetail } from '../../api'
import { decideHeld, linesWithoutPrice, mayWriteCost, onlyCostAsks, pendingRequest, productsWithoutCost, requestWords, ruleWord } from '../../model'
import type { QuoteDialog, QuoteRecordActions, QuoteRecordViewModel } from '../record-model'

const MAX = 500

/** A reason or note as typed: required ones need 3 characters; any at most 500. */
const textHeld = (text: string, required: boolean): string | null => {
  const length = text.trim().length
  if (required && length < 3) return 'dialog.held.reason'
  if (length > MAX) return 'dialog.held.long'
  return null
}

interface DialogSpec {
  title: string
  body: string
  field?: { label: string; hint?: string; required: boolean }
  go: string
  tone: 'primary' | 'danger'
  run: (text: string) => Promise<boolean> | undefined
  held?: string | null
  /** What a person has to know before the press, with the way to put it right. */
  first?: { title: string; body: string; door?: boolean; /** the way is this press */ press?: { label: string; onPress: () => void } } | null
}

/**
 * The record's small dialogs (design `quotes.askApproval`, `quotes.decide`, `quotes.makeVersion`, `quotes.cancel`): one
 * question each, its consequence in words, and one button that says what it does. ⌘↵ runs it; Esc closes and keeps the
 * record as it was. A reject and a cancel after sending need a reason.
 */
/** F-CQ-204: what the windows read of their host — the quote page's model, or a list's that opens them on a row (use-quote-dialog.ts). */
export type QuoteDialogsModel = Pick<QuoteRecordViewModel, 'dialog' | 'me' | 'can' | 'grains' | 'busy' | 'notice'>
export type QuoteDialogsActions = Pick<QuoteRecordActions, 'onDialog' | 'onAsk' | 'onWithdraw' | 'onApprove' | 'onReject' | 'onCancelQuote' | 'onRevise' | 'onNewLink' | 'onCostWindow'>

export function QuoteDialogs({ quote, model, actions, linesHref, alone }: { quote: QuoteDetail; model: QuoteDialogsModel; actions?: QuoteDialogsActions; /** Beside the reader's own ask, in the windows that ask and decide it (lib/alone). */ alone?: ReactNode; /** Where the lines and their prices are typed. */ linesHref: string }) {
  const t = useT('sales')
  const [text, setText] = useStateOf([model.dialog], '')
  // The act was refused while this window is open: why stands here, not behind it.
  const [refused, setRefused] = useStateOf([model.dialog], false)
  const request = pendingRequest(quote)
  // The request that stood here when the window was opened: withdrawn, changed and asked anew meanwhile, it is another one, and nobody has read it.
  const [opened] = useStateOf([model.dialog], request?.id ?? null)
  if (!model.dialog) return null
  const close = () => actions?.onDialog?.(null)
  const broken = quote.approval.rules.filter((rule) => rule.broken).map((rule) => t(ruleWord(rule))).join(' · ')
  // owr-s4-ec (BLOCKS E28): a line priced 0 (a free piece or a replacement) goes for approval WITH a reason: the note is asked. Of everybody: which
  // lines have no price stands on the page for who reads no prices too (the rule about it does not).
  const zero = linesWithoutPrice(quote)
  const zeroTitle = t('dialog.zero.title', { count: zero.length, lines: zero.join(', ') })
  // What it costs is not written: the way that needs nobody's yes is said first (where the page has that window; a list's window says it alone).
  const costUnknown = quote.approval.rules.some((rule) => rule.broken && ruleWord(rule) === 'reason.COST_UNKNOWN')
  const costly = costUnknown ? productsWithoutCost(quote) : []
  const mayCost = mayWriteCost(quote, model.can, model.grains) && !!actions?.onCostWindow
  const costFirst = costly.length === 0 ? null : {
    title: t('dialog.cost.title', { count: costly.length, products: costly.map((product) => product.name).join(', ') }),
    body: t(!mayCost ? 'dialog.cost.other' : quote.approval.another ? 'dialog.cost.writeSeen' : 'dialog.cost.write'),
    ...(mayCost ? { press: { label: t('lines.costWrite'), onPress: () => actions?.onCostWindow?.(true) } } : {}),
  }
  const decide = decideHeld(quote, model.me, model.can, model.grains) ?? (request && opened !== request.id ? 'dialog.askedAnew' : null)
  const next = quote.currentRevision + 1
  const specs: Record<QuoteDialog, DialogSpec> = {
    ask: {
      title: t('dialog.ask.title'),
      body: broken && !onlyCostAsks(quote) ? t('dialog.ask.body', { reasons: broken }) : t('dialog.ask.bodyPlain'),
      field: zero.length > 0 ? { label: t('dialog.zero.why'), hint: t('dialog.zero.whyHint'), required: true } : { label: t('dialog.ask.note'), hint: t('dialog.ask.noteHint'), required: false },
      go: t('dialog.ask.go'),
      tone: 'primary',
      run: (value) => actions?.onAsk?.(value),
      first: zero.length > 0 ? { title: zeroTitle, body: t(model.grains.price ? 'dialog.zero.type' : 'dialog.zero.other'), door: model.grains.price } : costFirst,
      held: zero.length > 0 && text.trim().length < 3 ? t(model.grains.price ? 'dialog.zero.held' : 'dialog.zero.heldOther') : null,
    },
    withdraw: { title: t('dialog.withdraw.title'), body: t('dialog.withdraw.body'), field: { label: t('dialog.reason'), required: false }, go: t('dialog.withdraw.go'), tone: 'primary', run: (value) => actions?.onWithdraw?.(value) },
    approve: {
      title: t('dialog.approve.title', { number: quote.number }),
      body: t('dialog.approve.body', { reasons: request ? requestWords(request.reasons, quote.approval.rules).map((key) => t(key)).join(' · ') : broken }),
      field: { label: t('dialog.approve.note'), required: false },
      go: t('action.approve'),
      tone: 'primary',
      run: (value) => actions?.onApprove?.(value),
      held: decide ? t(decide) : null,
      first: zero.length > 0 ? { title: zeroTitle, body: request?.requestNote ? t('dialog.zero.approveWhy', { note: request.requestNote }) : t('dialog.zero.approve') } : null,
    },
    reject: { title: t('dialog.reject.title'), body: t('dialog.reject.body'), field: { label: t('dialog.reason'), hint: t('dialog.reject.hint'), required: true }, go: t('action.reject'), tone: 'danger', run: (value) => actions?.onReject?.(value), held: decide ? t(decide) : null },
    cancel: {
      title: t('dialog.cancel.title', { number: quote.number }),
      body: t(quote.current.status === 'SENT' ? 'dialog.cancel.bodySent' : 'dialog.cancel.body'),
      field: { label: t('dialog.reason'), required: quote.current.status === 'SENT' },
      go: t('dialog.cancel.go'),
      tone: 'danger',
      run: (value) => actions?.onCancelQuote?.(value),
    },
    revise: { title: t('dialog.revise.title', { next }), body: t('dialog.revise.body', { revision: quote.currentRevision, next }), field: { label: t('dialog.revise.note'), hint: t('dialog.revise.noteHint'), required: false }, go: t('dialog.revise.go', { next }), tone: 'primary', run: (value) => actions?.onRevise?.(value) },
    newLink: { title: t('dialog.newLink.title'), body: t('dialog.newLink.body', { email: quote.contact?.email ?? '—' }), go: t('dialog.newLink.go'), tone: 'primary', run: () => actions?.onNewLink?.() },
    reopen: { title: t('dialog.reopen.title'), body: t('dialog.reopen.body'), field: { label: t('dialog.reason'), required: false }, go: t('dialog.reopen.go'), tone: 'primary', run: (value) => actions?.onWithdraw?.(value) },
  }
  const spec = specs[model.dialog]
  const typed = spec.field ? textHeld(text, spec.field.required) : null
  const held = spec.held ?? (typed ? t(typed) : null) ?? (model.busy ? t('held.busy') : null)
  const go = () => {
    if (held) return
    setRefused(false)
    void spec.run(text)?.then((done) => (done ? close() : setRefused(true)))
  }
  return (
    <Modal
      open
      onClose={close}
      title={spec.title}
      size="md"
      footer={
        <>
          <Button onClick={close}>{t('common.back')}</Button>
          <Button variant={spec.tone} heldReason={held} onClick={go} aria-keyshortcuts="Meta+Enter Control+Enter">
            {spec.go}
          </Button>
        </>
      }
    >
      <div
        className="fw-quo-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            go()
          }
        }}
      >
        <p className="fw-quo-hint">{spec.body}</p>
        {spec.first && (
          <Banner
            tone="warning"
            title={spec.first.title}
            action={
              spec.first.door ? (
                <Button size="sm" asChild>
                  <Link href={linesHref} onClick={close}>
                    {t('dialog.zero.press')}
                  </Link>
                </Button>
              ) : spec.first.press ? (
                <Button size="sm" onClick={spec.first.press.onPress}>
                  {spec.first.press.label}
                </Button>
              ) : undefined
            }
          >
            {spec.first.body}
          </Banner>
        )}
        {model.dialog === 'ask' || model.dialog === 'approve' ? alone : null}
        {spec.field && (
          <Field label={spec.field.label} hint={spec.field.hint} required={spec.field.required}>
            <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} maxLength={MAX} />
          </Field>
        )}
        {refused && model.notice?.tone === 'danger' && !model.busy && <Banner tone="danger" title={t(model.notice.key, model.notice.params)} />}
      </div>
    </Modal>
  )
}
