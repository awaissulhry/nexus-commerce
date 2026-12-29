'use client'

import { useEffect } from 'react'
import { AlarmClock, Check, CheckCircle2, ExternalLink, Eye, UserRound, X } from 'lucide-react'
import { Banner, Field, KeyValue, type KeyValueItem } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { DetailModal, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime, formatNumber } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useStateOf } from '../../../../lib/use-state-of'
import { decideKey, DECIDED_HERE, dueWords, offersVerb, OWN_KINDS, ownVerbHeld, ownVerbKey, rejectReasonProblem, verbHeld, verbKey, type Loaded, type LiveState, type Notice, type OwnVerb, type QueueItem, type QuoteReview, type ReviewState, type RowVerb } from '../model'
import { useReadFirst } from '../../approvals/read-first'
import { phraseText, sentenceText } from '../words'
import { Kbd } from '../../../../lib/keys/keys'

/** What the decide modal asks of the container: the quotes module's own approve and reject (each resolves true when done). */
export interface DecideActions {
  onApprove?: (key: string, note: string | null) => Promise<boolean>
  onReject?: (key: string, reason: string) => Promise<boolean>
  onRetryReview?: (key: string) => void
  /** Acknowledge an alert in its present condition (e). */
  onAcknowledge?: (key: string) => Promise<boolean>
  /** W2a: my task or mention done (e). */
  onDone?: (key: string) => Promise<boolean>
}

/** The verbs' dialogs the modal opens (the page owns them). */
type VerbDialog = { readonly kind: 'assign'; readonly key: string } | { readonly kind: 'resolve'; readonly key: string } | { readonly kind: 'snooze'; readonly key: string }

const SEVERITY_TONE = { HIGH: 'danger', MEDIUM: 'warning', LOW: 'neutral' } as const

/** Minor units as an amount in the person's language (the API sends integers: cents). */
const money = (minor: number, currency: string, locale: 'it' | 'en') => formatNumber(minor / 100, locale, { style: 'currency', currency })

/**
 * The decide modal (design home.today `decide`, W1; Owner answer O3 = A): one row of Today in a centred DetailModal,
 * J / K (and the arrows) to the next and previous row: "Work through N" is this modal from the first row on. A quote
 * approval is decided here with the quotes module's approve and reject (a reject needs a reason): its review shows the
 * rules it breaks, the request and the money the person's grains reach. No W1 row is a one-field change, so nothing is
 * approved from the list itself. Any other row says why it is the person's and what waits on it, and opens its own
 * review (mail to sort) or its record. An alert also takes the alert verbs here: Acknowledge (e), Assign to…, Resolve…,
 * each held with its reason when the person cannot use it now. Keys: a approves, r rejects, e acknowledges.
 */
export function DecideModal({
  items,
  keys,
  open,
  total,
  reviews,
  busy,
  live,
  notice,
  onGo,
  onClose,
  onDialog,
  paused,
  alertRecords = {},
  actions,
}: {
  items: readonly QueueItem[]
  keys: readonly string[]
  open: string | null
  total: number | null
  reviews: Readonly<Record<string, ReviewState>>
  busy: boolean
  live: LiveState
  notice: Notice | null
  onGo: (key: string) => void
  onClose: () => void
  onDialog: (dialog: VerbDialog) => void
  /** Another dialog (assign, resolve) is open over the modal: its keys wait. */
  paused: boolean
  /** W2a: where an exception rule's alert's record opens, by row key. */
  alertRecords?: Readonly<Record<string, Loaded<string>>>
  actions?: DecideActions
}) {
  const t = useT('home')
  const locale = useLocale()
  const item = open ? (items.find((entry) => entry.key === open) ?? null) : null
  const decidedHere = item !== null && DECIDED_HERE.has(item.kind)
  const review = item && decidedHere ? (reviews[item.key] ?? { status: 'loading' as const }) : null
  const ready = review?.status === 'ready' ? review.data : null
  // They belong to the item that is open: the next one starts empty while it is drawn.
  const [rejecting, setRejecting] = useStateOf([open], false)
  const [reason, setReason] = useStateOf([open], '')
  const [tried, setTried] = useStateOf([open], false)

  // The next row comes into this window by itself: it takes an answer once it is read and has stood here for a moment, never from a key that is held.
  const { waits, counts } = useReadFirst(item && (!decidedHere || ready) ? item.key : null)
  const canDecide = ready !== null && ready.decidable && !busy && !waits
  const approve = () => {
    if (!item || !canDecide) return
    void actions?.onApprove?.(item.key, null)
  }
  const startReject = () => {
    if (canDecide) setRejecting(true)
  }

  const heldOf = (verb: RowVerb) => {
    if (!item) return null
    const held = verbHeld(item, verb, { live, busy })
    if (held === null && waits) return t('today.band.reading')
    return held === null ? null : t(held, { name: item.actions.acknowledged?.by.name ?? '' })
  }
  const acknowledge = () => {
    if (item && heldOf('ACKNOWLEDGE') === null) void actions?.onAcknowledge?.(item.key)
  }
  const ownHeld = (verb: OwnVerb) => {
    if (!item) return null
    const held = ownVerbHeld(item, verb, { live, busy }) ?? (waits ? 'today.band.reading' : null)
    return held === null ? null : t(held)
  }
  const own = (verb: OwnVerb) => {
    if (!item || ownHeld(verb) !== null) return
    if (verb === 'DONE') void actions?.onDone?.(item.key)
    else onDialog({ kind: 'snooze', key: item.key })
  }
  const isOwn = item !== null && OWN_KINDS.has(item.kind)

  // W2a: e is Done on my task or mention, h snoozes (that, or an alert the reader may snooze).
  useEffect(() => {
    if (!item || decidedHere || paused) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const inField = target?.closest('input, textarea, select, [contenteditable="true"]') != null
      const verb = ownVerbKey(event.key, { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, inField })
      if (!verb || !offersVerb(item, verb) || (verb === 'DONE' && !isOwn)) return
      event.preventDefault()
      if (counts(event)) own(verb)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // e acknowledges an alert (never in a text field, never with a modifier, never under another dialog).
  useEffect(() => {
    if (!item || decidedHere || item.category !== 'ALERT' || item.actions.verbs.length === 0 || paused) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const inField = target?.closest('input, textarea, select, [contenteditable="true"]') != null
      if (verbKey(event.key, { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, inField }) !== 'acknowledge') return
      event.preventDefault()
      if (counts(event)) acknowledge()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // a approves, r rejects (never in a text field, never with a modifier; the DetailModal keeps J / K).
  useEffect(() => {
    if (!item || !decidedHere || rejecting || paused) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const inField = target?.closest('input, textarea, select, [contenteditable="true"]') != null
      const action = decideKey(event.key, { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, inField })
      if (!action) return
      event.preventDefault()
      if (!counts(event)) return
      if (action === 'approve') approve()
      else startReject()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!item) return null
  const due = dueWords(item.due)
  const problem = rejectReasonProblem(reason)
  const held = !ready ? t('today.decide.reading') : !ready.decidable ? t('today.decide.notWaiting') : waits ? t('today.decide.reading') : undefined

  const facts: KeyValueItem[] = [
    { label: t('today.decide.why'), value: phraseText(item.words.why, t, locale) },
    ...(item.words.blocks ? [{ label: t('today.decide.blocks'), value: phraseText(item.words.blocks, t, locale) }] : []),
    ...(due ? [{ label: t('today.decide.due'), value: t(due.key, { count: due.count, date: formatDate(due.date, { locale }) }) }] : []),
    { label: t('today.decide.since'), value: `${formatDateTime(item.since, { locale })} · ${t(item.ageDays === 0 ? 'today.row.ageToday' : 'today.row.age', { count: item.ageDays })}` },
    // A quote's review shows its money itself; any other row shows what the person's grains reach.
    ...(!decidedHere && item.figures?.netAmount !== undefined ? [{ label: t('today.decide.value'), value: money(item.figures.netAmount, item.figures.currency, locale) }] : []),
    ...(!decidedHere && item.figures?.purchaseAmount !== undefined ? [{ label: t('today.decide.purchaseValue'), value: money(item.figures.purchaseAmount, item.figures.currency, locale) }] : []),
    ...(item.actions.assigned
      ? [{ label: t('today.decide.assigned'), value: t(item.actions.assigned.to.me ? 'today.marks.assignedYou' : 'today.marks.assigned', { name: item.actions.assigned.to.name, by: item.actions.assigned.by.name }) }]
      : []),
    ...(item.actions.acknowledged
      ? [{ label: t('today.decide.acknowledged'), value: t(item.actions.acknowledged.by.me ? 'today.marks.acknowledgedYou' : 'today.marks.acknowledged', { name: item.actions.acknowledged.by.name, time: formatDateTime(item.actions.acknowledged.at, { locale }) }) }]
      : []),
  ]

  const footer = decidedHere ? (
    <div className="fw-today-decide-foot">
      <a className="fw-today-record" href={item.href}>
        {t('today.decide.openRecord', { record: item.record.label })} <ExternalLink size={12} aria-hidden />
      </a>
      <span className="fw-today-decide-buttons">
        <Button variant="secondary" onClick={startReject} heldReason={canDecide ? undefined : held}>
          <X size={14} aria-hidden /> {t('today.decide.reject.button')} <Kbd>R</Kbd>
        </Button>
        <Button variant="primary" onClick={approve} heldReason={canDecide ? undefined : (busy ? t('today.decide.busy') : held)}>
          <Check size={14} aria-hidden /> {t('today.decide.approve')} <Kbd>A</Kbd>
        </Button>
      </span>
    </div>
  ) : isOwn ? (
    // W2a: my task or a mention: Done (the kind's main verb, e) and Snooze (h); the task or the note's record opens.
    <div className="fw-today-decide-foot">
      <a className="fw-today-record" href={item.href}>
        {t(item.kind === 'TASK_DUE' ? 'today.own.openTask' : 'today.decide.openRecord', { record: item.record.label })} <ExternalLink size={12} aria-hidden />
      </a>
      <span className="fw-today-decide-buttons">
        <Button variant="secondary" onClick={() => own('SNOOZE')} heldReason={ownHeld('SNOOZE') ?? undefined}>
          <AlarmClock size={14} aria-hidden /> {t('today.own.snooze')} <Kbd>H</Kbd>
        </Button>
        <Button variant="primary" onClick={() => own('DONE')} heldReason={ownHeld('DONE') ?? undefined}>
          <CheckCircle2 size={14} aria-hidden /> {t('today.own.done')} <Kbd>E</Kbd>
        </Button>
      </span>
    </div>
  ) : item.kind === 'RULE_ALERT' ? (
    // W2a: an exception rule's alert is handled in the alert itself (Home › Alerts, its own page); here, its record.
    <div className="fw-today-decide-foot">
      <span className="fw-today-muted">{t('today.ruleAlert.handled')}</span>
      {(() => {
        const found = alertRecords[item.key] ?? { status: 'loading' as const }
        return (
          <Button variant="primary" asChild={found.status === 'ready'} heldReason={found.status === 'loading' ? t('today.ruleAlert.reading') : found.status === 'error' ? t(found.problem) : undefined}>
            {found.status === 'ready' ? (
              <a href={found.data}>
                {t('today.decide.openRecord', { record: item.record.label })} <ExternalLink size={12} aria-hidden />
              </a>
            ) : (
              <span>{t('today.decide.openRecord', { record: item.record.label })}</span>
            )}
          </Button>
        )
      })()}
    </div>
  ) : item.category === 'ALERT' ? (
    // An alert: its verbs here (the primary is Acknowledge, design: "the kind's main verb"), and its record.
    <div className="fw-today-decide-foot">
      <a className="fw-today-record" href={item.href}>
        {t('today.decide.openRecord', { record: item.record.label })} <ExternalLink size={12} aria-hidden />
      </a>
      <span className="fw-today-decide-buttons">
        <Button variant="secondary" onClick={() => onDialog({ kind: 'assign', key: item.key })} heldReason={heldOf('ASSIGN') ?? undefined}>
          <UserRound size={14} aria-hidden /> {t('today.actions.assign')}
        </Button>
        {/* A person was hurt: nobody takes the row away by hand, so there is no such button. */}
        {item.actions.verbs.includes('RESOLVE') && (
          <Button variant="secondary" onClick={() => onDialog({ kind: 'resolve', key: item.key })} heldReason={heldOf('RESOLVE') ?? undefined}>
            <CheckCircle2 size={14} aria-hidden /> {t('today.actions.resolve')}
          </Button>
        )}
        {offersVerb(item, 'SNOOZE') && (
          <Button variant="secondary" onClick={() => own('SNOOZE')} heldReason={ownHeld('SNOOZE') ?? undefined}>
            <AlarmClock size={14} aria-hidden /> {t('today.own.snooze')} <Kbd>H</Kbd>
          </Button>
        )}
        <Button variant="primary" onClick={acknowledge} heldReason={heldOf('ACKNOWLEDGE') ?? undefined}>
          <Eye size={14} aria-hidden /> {t('today.actions.acknowledge')} <Kbd>E</Kbd>
        </Button>
      </span>
    </div>
  ) : (
    <div className="fw-today-decide-foot">
      <span className="fw-today-muted">{t(item.reviewHref ? 'today.decide.ownReview' : item.decide === 'REVIEW' ? 'today.decide.ownPage' : 'today.decide.onRecord')}</span>
      <Button variant="primary" asChild>
        <a href={item.reviewHref ?? item.href}>
          {t(item.reviewHref ? 'today.decide.openReview' : 'today.decide.openRecord', { record: item.record.label })} <ExternalLink size={12} aria-hidden />
        </a>
      </Button>
    </div>
  )

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={item.record.label}
        subtitle={sentenceText(item, t, locale)}
        meta={
          <span className="fw-today-decide-meta">
            <Tag tone={SEVERITY_TONE[item.severity]}>{t(`today.severity.${item.severity}`)}</Tag>
            <Tag tone="neutral">{t(`today.kind.${item.kind}`) === `today.kind.${item.kind}` ? item.kind : t(`today.kind.${item.kind}`)}</Tag>
          </span>
        }
        nav={{ ids: keys, current: item.key, onGo, noun: t('today.decide.noun'), offset: 0, total: total ?? keys.length }}
        loading={decidedHere && review?.status === 'loading'}
        error={decidedHere && review?.status === 'error' ? t(review.problem) : undefined}
        onRetry={decidedHere ? () => actions?.onRetryReview?.(item.key) : undefined}
        footer={footer}
      >
        <div className="fw-today-decide">
          {notice && <Banner tone={notice.tone} title={t(notice.key, notice.params)} />}
          {ready && <QuoteReviewBody review={ready} />}
          <KeyValue items={facts} />
        </div>
      </DetailModal>

      <Modal
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={t('today.decide.reject.title', { record: item.record.label })}
        footer={
          <span className="fw-today-decide-buttons">
            <Button variant="secondary" onClick={() => setRejecting(false)}>
              {t('today.decide.reject.cancel')}
            </Button>
            <Button
              variant="danger"
              heldReason={busy ? t('today.decide.busy') : undefined}
              onClick={async () => {
                setTried(true)
                if (problem || !item) return
                const done = await actions?.onReject?.(item.key, reason)
                if (done !== false) setRejecting(false)
              }}
            >
              {t('today.decide.reject.confirm')}
            </Button>
          </span>
        }
      >
        <Field label={t('today.decide.reject.reason')} required hint={t('today.decide.reject.hint')} error={tried && problem ? t(problem) : undefined}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} limit={1000} autoFocus />
        </Field>
      </Modal>
    </>
  )
}

/** A quote approval's review: the quote, the rules it breaks and the request (money only as the grains allow). */
function QuoteReviewBody({ review }: { review: QuoteReview }) {
  const t = useT('home')
  const locale = useLocale()
  const facts: KeyValueItem[] = [
    { label: t('today.review.customer'), value: review.customer },
    { label: t('today.review.revision'), value: t('today.review.revisionValue', { revision: review.revision }) },
    ...(review.netAmount !== null ? [{ label: t('today.review.value'), value: money(review.netAmount, review.currency, locale) }] : []),
    ...(review.marginPct !== null
      ? [{ label: t('today.review.margin'), value: `${formatNumber(Number(review.marginPct), locale, { maximumFractionDigits: 1 })} %`, hint: review.marginFloorPct !== null ? t('today.review.floor', { floor: review.marginFloorPct }) : undefined }]
      : []),
    ...(review.validUntil ? [{ label: t('today.review.validUntil'), value: formatDate(review.validUntil, { locale }) }] : []),
  ]
  return (
    <div className="fw-today-review">
      {!review.decidable && <Banner tone="info" title={t('today.decide.notWaiting')} />}
      <KeyValue items={facts} />
      {review.rules.length > 0 && (
        <div>
          <h3 className="fw-today-group-h">{t('today.review.rules')}</h3>
          <ul className="fw-today-review-rules">
            {review.rules.map((rule) => (
              <li key={rule.reason}>{rule.message}</li>
            ))}
          </ul>
        </div>
      )}
      {review.request && (
        <p className="fw-today-muted">
          {t('today.review.asked', { at: formatDateTime(review.request.askedAt, { locale }) })}
          {review.request.note ? ` — “${review.request.note}”` : ''}
        </p>
      )}
    </div>
  )
}
