'use client'

import { drawnLater } from '@nexus/factory-domain/numbering/format'
import { useEffect } from 'react'
import Link from 'next/link'
import { FileX } from 'lucide-react'
import { Banner, Card, EmptyState, Field, KeyValue, RecordLayout } from '@nexus/ui/components'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react' // F-CP-113
import { DetailHeader } from '@nexus/ui/patterns'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { DateField, Textarea, Timeline } from '../../../../../lib/i18n/ds-parts'
import { DetailModal, Modal } from '../../../../../lib/i18n/ds-parts' // F-CP-113: the window and the Discard question
import { formatDate } from '../../../../../lib/i18n/format'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { money, percent } from '../../../quotes/model'
import { issuePhrases, namesOf, piecesOf } from '../../daily-model'
import { dayInstant, type Phrase } from '../../model'
import { LinesEditor } from '../../record/view/LinesEditor'
import { confirmHeld, dateProblems, previewByKey, previewStopsOf, sentLines, type NewOrderActions, type NewOrderModel } from '../new-model'
// B-TH-231: the customer's files, held until Confirm.
import { CustomerFiles, FilesOutcome } from './CustomerFiles'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow' // owr-s2-ov2a: the override kit's ONE window
import '../../orders.css'

/**
 * SCR-039 (draft) — a typed New order (design pop:orders.new → "Lines tab editable until 'Confirm order'"; SAL-202):
 * the band "New order · <customer>" with "Not saved yet" (od-w2.3, S2-B5: "draft" names the shared draft order now), the number it will get and Confirm order (held with its
 * reason: no line yet, a price not read, a problem the API names); the order's dates and an internal note; the lines
 * editor (styles, colours, sizes, prices; an empty price is the customer's list price); the summary rail priced by the
 * API as it is typed — net, VAT, gross, the deposit and the payment schedule the order will get, the problems in words.
 * Nothing is written before Confirm order; this tab keeps the lines if it is reloaded.
 * F-CP-146: a person without the price grain reads "Priced from <customer>'s price list" above the lines and sends no price.
 * F-CP-113: two frames of the ONE view — the page (its band) and the window (NewOrderWindow: a DS DetailModal over the customer page,
 * the band's title, facts and buttons in its header); every part is the same. Discard asks first when something is typed.
 */
export function NewOrderView({ model, actions }: { model: NewOrderModel; actions?: NewOrderActions }) {
  return (
    <WithMessages namespaces={['orders', 'sales', 'lists']}>
      <NewOrder model={model} actions={actions} frame="page" />
    </WithMessages>
  )
}

/** F-CP-113: the same New order in a large centred window (the customer page's door); × / Esc closes it, the typed lines kept. */
export function NewOrderWindow({ model, actions }: { model: NewOrderModel; actions?: NewOrderActions }) {
  return (
    <WithMessages namespaces={['orders', 'sales', 'lists']}>
      <NewOrder model={model} actions={actions} frame="window" />
    </WithMessages>
  )
}

function NewOrder({ model, actions, frame }: { model: NewOrderModel; actions?: NewOrderActions; frame: 'page' | 'window' }) {
  const t = useT('orders')
  const locale = useLocale()
  const listHref = `${model.prefix}/sales/orders`
  const party = model.party.status === 'ready' ? model.party.value : null
  // B-TH-231: once the order is made (its files still attaching or refused) the page never makes it twice.
  const made = Boolean(model.files?.made)
  const held: Phrase | null = made ? { key: 'newOrder.held.made' } : confirmHeld({ can: model.can, draft: model.draft, preview: model.preview, today: model.today, busy: model.busy })
  const heldText = held ? t(held.key, held.params) : null
  const dates = dateProblems(model.draft, model.today)
  const { nets, prices } = previewByKey(model.draft, model.preview.value)
  const pieces = model.draft.lines.reduce((sum, line) => sum + piecesOf(line), 0)

  // ⌘↵ confirms (not inside a dialog); leaving with lines typed asks first. F-CP-113: the window listens on its own body.
  useEffect(() => {
    if (frame === 'window') return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
      if ((event.target as HTMLElement | null)?.closest('[role="dialog"]')) return
      event.preventDefault()
      if (!heldText) actions?.onConfirm?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    if (pieces === 0 || model.busy) return
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [pieces, model.busy])

  if (!model.header || model.party.status !== 'ready') {
    const state = !model.header ? 'missing' : model.party.status
    // F-CP-113: the window reads its customer in its own body (Reading… / the problem and Try again).
    if (frame === 'window')
      return (
        <DetailModal
          open
          onClose={() => actions?.onClose?.()}
          title={t('newOrder.pageTitle')}
          loading={state === 'loading'}
          error={model.party.status === 'error' ? t(model.party.problem) : state === 'missing' ? t('newOrder.state.missing.title') : undefined}
          onRetry={model.party.status === 'error' ? () => actions?.onRetry?.() : undefined}
        />
      )
    return (
      <div className="fw-so">
        <div className="fw-so-band">
          <DetailHeader backAsChild backLabel={<Link href={listHref}>{t('record.back')}</Link>} title={state === 'loading' ? <Skeleton width={260} height={22} /> : t('newOrder.pageTitle')} />
        </div>
        <Card padded aria-busy={state === 'loading' || undefined}>
          {state === 'loading' ? (
            <p className="fw-so-hint" role="status">
              <Spinner size={14} /> {t('newOrder.reading')}
            </p>
          ) : (
            <EmptyState
              icon={<FileX size={24} aria-hidden />}
              title={t(`newOrder.state.${state === 'error' ? 'error' : 'missing'}.title`)}
              description={model.party.status === 'error' ? t(model.party.problem) : t('newOrder.state.missing.body')}
              action={
                model.party.status === 'error' ? (
                  <Button size="sm" onClick={() => actions?.onRetry?.()}>
                    {t('common.retry')}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link href={`${listHref}?new=1`}>{t('newOrder.startAgain')}</Link>
                  </Button>
                )
              }
            />
          )}
        </Card>
      </div>
    )
  }

  const preview = model.preview.value
  const priced = preview?.order ?? null
  const sent = sentLines(model.draft)
  const label = (index: number) => {
    const line = sent[index]
    if (!line) return null
    const names = namesOf(line, null, model.styles[line.styleId])
    return `${names.style} · ${names.colour}`
  }
  // owr-s2-ov3 (BLOCKS A15–A18): the override kit's stops in the API's own words (asked with a reason at Confirm); the rest by place.
  const split: ReturnType<typeof previewStopsOf> = preview && !preview.ok ? previewStopsOf(preview.problems) : { stops: [], rest: [] }
  const problems = issuePhrases(split.rest, label)
  const currency = priced?.currency ?? 'EUR'
  const noTax = priced?.taxMode === null // no tax details yet: VAT is added later
  const contact = party?.contacts.find((entry) => entry.id === model.header?.contactId) ?? null

  // ---- F-CP-113: the band's parts, drawn by the page's band or the window's header ----
  const buttons = (
    <span className="fw-so-actions">
      <Button size="sm" onClick={() => actions?.onDiscard?.()} heldReason={made ? t('newOrder.held.made') : model.busy ? t('held.busy') : null}>
        {t('newOrder.discard')}
      </Button>
      <Button size="sm" variant="primary" heldReason={heldText} onClick={() => actions?.onConfirm?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
        {model.busy ? t('common.working') : t('newOrder.confirm')}
      </Button>
    </span>
  )
  const facts = (
    <span className="fw-so-meta">
      <Pill tone="neutral">{t('newOrder.draft')}</Pill>
      <span className="fw-so-hint" role="status">
        {model.number === undefined ? t('newOrder.numberLoading') : model.number === null ? t('newOrder.numberUnknown') : t(drawnLater(model.number) ? 'newOrder.numberDrawn' : 'newOrder.number', { number: model.number })}
      </span>
      {model.header.customerRef && <Tag tone="neutral">{t('record.customerRef', { ref: model.header.customerRef })}</Tag>}
      {contact && <Tag tone="neutral">{t('newOrder.contactIs', { name: contact.name })}</Tag>}
    </span>
  )
  const title = (
    <span className="fw-so-title">
      {t('newOrder.pageTitle')} <span className="fw-so-title-sub">· {party?.legalName ?? '—'}</span>
    </span>
  )
  // F-CP-113: Discard loses what was typed — asked first (the editor sets `discardAsk`).
  const ask = model.discardAsk ? (
    <Modal
      open
      size="sm"
      title={t('newOrder.discardAsk.title')}
      onClose={() => actions?.onDiscardCancel?.()}
      footer={
        <>
          <Button variant="secondary" data-autofocus onClick={() => actions?.onDiscardCancel?.()}>
            {t('newOrder.discardAsk.keep')}
          </Button>
          <Button variant="danger" onClick={() => actions?.onDiscardConfirm?.()}>
            {t('newOrder.discard')}
          </Button>
        </>
      }
    >
      <p>{t('newOrder.discardAsk.body', { lines: model.draft.lines.length })}</p>
    </Modal>
  ) : null
  // owr-s2-ov2a (S4's BLOCKS A20 / A21; the override kit): "Confirm order" refused with warnings only — why, kept in the history; its act
  // is "Confirm order" itself.
  const anyway = (
    <DoItAnywayWindow
      open={Boolean(model.anyway)}
      onClose={() => actions?.onAnywayClose?.()}
      warnings={model.anyway ?? []}
      act={{ words: t('newOrder.confirm'), run: (override) => actions?.onConfirmAnyway?.(override), busy: model.busy }}
    />
  )
  const body = (
    <>
      {model.problem && <Banner tone="danger" title={t(model.problem.key, model.problem.params)} />}
      {/* B-TH-231: once the order is made its files' outcome replaces "nothing is saved" (the page stays only for them). */}
      {model.files?.made ? <FilesOutcome model={model.files} actions={actions?.files} /> : <Banner tone="info" title={t('newOrder.nothingSaved')} />}

      <RecordLayout
        asideLabel={t('summary.label')}
        main={
          <div className="fw-so-stack">
            <Card padded>
              <h2 className="fw-so-h2">{t('newOrder.details')}</h2>
              <div className="fw-so-two">
                <Field label={t('newOrder.requested')} hint={t('newOrder.requestedHint')} error={dates.requestedDate ? t(dates.requestedDate) : undefined}>
                  <DateField value={model.draft.requestedDate} onChange={(value) => actions?.onField?.('requestedDate', value)} min={model.today} locale={INTL_LOCALE[locale]} ariaLabel={t('newOrder.requested')} />
                </Field>
                <Field label={t('newOrder.promise')} hint={t('newOrder.promiseHint')} error={dates.promiseDate ? t(dates.promiseDate) : undefined}>
                  <DateField value={model.draft.promiseDate} onChange={(value) => actions?.onField?.('promiseDate', value)} min={model.today} locale={INTL_LOCALE[locale]} ariaLabel={t('newOrder.promise')} />
                </Field>
              </div>
              <Field label={t('newOrder.note')} hint={t('newOrder.noteHint')}>
                <Textarea value={model.draft.internalNote} onChange={(event) => actions?.onField?.('internalNote', event.target.value)} rows={2} maxLength={2000} />
              </Field>
            </Card>
            {/* F-CP-146 (money wall D1-c): without the price grain no price is typed or sent — the lines take the customer's price list. */}
            {!model.can.price && <p className="fw-so-hint">{t('priced.fromList', { customer: party?.legalName ?? '—' })}</p>}
            <LinesEditor
              model={{ mode: 'new', lines: model.draft.lines, order: null, styles: model.styles, composer: model.composer, price: model.can.price, currency, priceBasis: priced?.priceBasis ?? 'NET', nets: model.can.price ? nets : undefined, listPrices: prices, busy: model.busy, newLineOptions: model.newLineOptions /* B-W2b-374 */ }}
              actions={{ onCells: actions?.onCells, onPrice: actions?.onPrice, onSizesToFollow: actions?.onSizesToFollow /* owr-s2-ov2b */, onComposerQuery: actions?.onComposerQuery, onComposerPick: actions?.onComposerPick, onComposerToggle: actions?.onComposerToggle, onComposerAdd: actions?.onComposerAdd }}
            />
            {model.files && <CustomerFiles model={model.files} actions={actions?.files} />}
          </div>
        }
        aside={
          <div className="fw-so-rail">
            <Card padded>
              <h2 className="fw-so-h2">{t('summary.title')}</h2>
              <div aria-live="polite">
                {model.preview.phase === 'reading' && (
                  <p className="fw-so-hint" role="status">
                    <Spinner size={12} /> {t('newOrder.pricing')}
                  </p>
                )}
                {model.preview.phase === 'failed' && (
                  <Banner
                    tone="danger"
                    title={t(model.preview.problem ?? 'problem.read.internal')}
                    action={
                      <Button size="sm" onClick={() => actions?.onRetry?.()}>
                        {t('common.retry')}
                      </Button>
                    }
                  />
                )}
                <KeyValue
                  dense
                  labelCase="sentence"
                  items={[
                    { label: t('summary.lines'), value: t('summary.linesValue', { lines: sent.length, units: pieces }) },
                    ...(model.can.price
                      ? [
                          { label: t('summary.net'), value: money(priced?.netAmount, currency, locale) },
                          { label: t('summary.vat'), value: noTax ? t('summary.vatLater') : money(priced?.vatAmount, currency, locale) },
                          { label: t(noTax ? 'summary.totalNoVat' : priced?.priceBasis === 'GROSS' ? 'summary.grossConsumer' : 'summary.gross'), value: <strong>{money(priced?.grossAmount, currency, locale)}</strong> },
                          {
                            label: t('summary.deposit'),
                            value: !priced ? '—' : priced.depositPct ? t('newOrder.depositValue', { pct: percent(priced.depositPct, locale), amount: money(priced.depositAmount, currency, locale) }) : t('summary.depositNotNeeded'),
                          },
                        ]
                      : [{ label: t('summary.money'), value: t('summary.noPrice') }]),
                    { label: t('newOrder.terms'), value: priced?.paymentTerms ?? party?.paymentTerms ?? t('newOrder.termsNone') },
                    ...(model.can.cost ? [{ label: t('summary.cost'), value: priced?.costAmount === null || priced?.costAmount === undefined ? t('summary.costIncomplete') : money(priced.costAmount, currency, locale) }] : []),
                  ]}
                />
              </div>
            </Card>
            <Card padded>
              <h2 className="fw-so-h2">{t('schedule.title')}</h2>
              {!priced || priced.schedule.length === 0 ? (
                <p className="fw-so-hint">{priced ? t('schedule.empty') : t('newOrder.scheduleLater')}</p>
              ) : (
                <Timeline
                  label={t('schedule.label')}
                  steps={priced.schedule.map((step) => ({
                    key: String(step.seq),
                    tone: 'info',
                    label: (
                      <span className="fw-so-inline">
                        <span>{step.sharePct ? t('schedule.stepShare', { kind: t(`schedule.kind.${step.kind}`), share: percent(step.sharePct, locale) }) : t(`schedule.kind.${step.kind}`)}</span>
                        {model.can.price && <strong>{money(step.amount, currency, locale)}</strong>}
                      </span>
                    ),
                    detail: step.dueDate ? t('schedule.due', { date: formatDate(dayInstant(step.dueDate), { locale }) }) : t(`schedule.when.${step.kind}`),
                  }))}
                />
              )}
            </Card>
            {problems.length + split.stops.length > 0 && (
              <Card padded>
                <h2 className="fw-so-h2">{t('newOrder.problems', { count: problems.length + split.stops.length })}</h2>
                <ul className="fw-so-list">
                  {problems.map((entry, index) => (
                    <li key={`${entry.key}-${index}`}>{t(entry.key, entry.params)}</li>
                  ))}
                  {split.stops.map((words) => (
                    <li key={`stop-${words}`}>{words}</li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        }
      />
    </>
  )
  if (frame === 'window') {
    // ⌘↵ confirms from anywhere in the window (not from a dialog above it: the options window, the Discard question).
    const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
      if ((event.target as HTMLElement | null)?.closest('[role="dialog"]') !== event.currentTarget.closest('[role="dialog"]')) return
      event.preventDefault()
      if (!heldText) actions?.onConfirm?.()
    }
    return (
      <>
        <DetailModal open onClose={() => actions?.onClose?.()} title={title} meta={facts} actions={buttons}>
          <div className="fw-so" onKeyDown={onKey}>
            {body}
          </div>
        </DetailModal>
        {ask}
        {anyway}
      </>
    )
  }
  return (
    <div className="fw-so">
      <div className="fw-so-band">
        <DetailHeader backAsChild backLabel={<Link href={listHref}>{t('record.back')}</Link>} title={title} actions={buttons} />
        <div className="fw-so-meta-row">{facts}</div>
      </div>
      {body}
      {ask}
      {anyway}
    </div>
  )
}
