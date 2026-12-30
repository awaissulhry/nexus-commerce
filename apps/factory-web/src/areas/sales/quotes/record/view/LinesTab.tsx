'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Inbox, Plus, Search, ShieldAlert, Trash2 } from 'lucide-react'
import { Banner, Card, EmptyState, Field, KeyValue, Menu, RecordLayout, SummaryTable, type MenuItemDef } from '@nexus/ui/components'
import { SizeGridEditor, SizeGridView, type SizeGridIssue } from '@nexus/ui/grid/size-grid/index'
import { Button, Checkbox, InfoTip, Input, Pill, RadioCard, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { TypedInput } from '../../../../../lib/typed-cell/TypedInput'
import { formatDate } from '../../../../../lib/i18n/format'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { QuoteDetail, QuoteLine, StyleDetail } from '../../api'
import { paidWithVat } from '../../../../../lib/lines-grid/vat-on-top'
import { offerPrices } from '../../without-vat'
import { certificateIssues, customerSeesOf, customerSeesWords, gridShapeOf, gridValueOf, isEditable, laidOver, listPriceState, marginTone, mayWriteCost, money, offListPct, onlyCostAsks, percent, ruleWord, styleBlocks, styleTags, unitPrice, unitsOf, type NextStepView, type StyleBlock } from '../../model'
import type { QuoteRecordActions, QuoteRecordViewModel } from '../record-model'
import { sizeGridWords } from './grid-copy'
import { lineOfColour } from '../lines/key'
import type { QuoteDepthSlots } from '../lines-depth/slots'
import { needsApprovalKey, parsePrice } from '../../model' // B-CP-012
import { requestWithdrawnOf } from '../../model' // owr-b-22a (22a.5)
import { sized } from '../../../../../lib/size'

/**
 * The Lines tab (design `quote.lines.*`): "Add a style" (type a style, pick its colours, Add: its grid opens ready for
 * numbers; `n` focuses the box), one block per style (colourways × sizes in one keyboard grid, autosaved; each colour
 * line's price, its net and — with the grains — its cost and margin %), and the summary rail (totals, VAT, deposit,
 * margin against the floor, approval, the next step). Read-only from the moment the version leaves Draft.
 */
export function LinesTab({ quote, model, actions, step, depth }: { quote: QuoteDetail; model: QuoteRecordViewModel; actions?: QuoteRecordActions; step: NextStepView; /** B-W2b-316: warnings, Blocks | Table, paste, block ⋯ (lines-depth/slots.ts). */ depth?: QuoteDepthSlots }) {
  const t = useT('sales')
  const editable = isEditable(quote, model.can)
  const blocks = useMemo(() => {
    const own = styleBlocks(quote.lines)
    for (const styleId of Object.keys(model.pendingColourways)) {
      if (own.some((block) => block.styleId === styleId)) continue
      const style = model.styles[styleId]
      if (style) own.push({ styleId, code: style.code, name: style.name, revision: null, lines: [] })
    }
    return own
  }, [quote.lines, model.pendingColourways, model.styles])

  return (
    <RecordLayout
      asideLabel={t('summary.label')}
      main={
        <div className="fw-quo-stack">
          {depth?.linesTop}
          {editable && <Composer model={model} actions={actions} extra={depth?.composerExtra} />}
          {depth?.linesTable ? (
            depth.linesTable
          ) : blocks.length === 0 ? (
            <Card padded>
              <EmptyState title={t('lines.empty.title')} description={t(editable ? 'lines.empty.body' : 'lines.empty.bodyReadOnly')} />
            </Card>
          ) : (
            blocks.map((block) => <StyleBlockCard key={block.styleId} block={block} quote={quote} model={model} actions={actions} editable={editable} depthItems={depth?.blockItems?.(block)} /* B-W2b-343 */ blockPrices={depth?.blockPrices?.(block)} />)
          )}
          {editable && (
            <p className="fw-quo-hint fw-quo-tablefoot">
              {t('lines.autosave')} <InfoTip tip={t('lines.keys')} size={14} />
            </p>
          )}
        </div>
      }
      aside={<SummaryRail quote={quote} model={model} actions={actions} step={step} />}
    />
  )
}

function Composer({ model, actions, extra }: { model: QuoteRecordViewModel; actions?: QuoteRecordActions; extra?: ReactNode }) {
  const t = useT('sales')
  const { composer } = model
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(composer.query)
  const typed = useRef(false)
  // A style was added (the container cleared the composer): the box empties for the next one.
  const cleared = composer.query === '' && composer.results === null && !composer.chosen
  // The machine empties it, so nothing is looked for: the list would come back and push the new line under the edge.
  useEffect(() => {
    if (!cleared) return
    typed.current = false
    setQuery('')
  }, [cleared])
  const search = useRef(actions?.onComposerQuery)
  search.current = actions?.onComposerQuery
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => search.current?.(query), 250)
    return () => clearTimeout(timer)
  }, [query])
  // n: the Style box, from anywhere on the tab (not while typing).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      event.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const chosen = composer.chosen
  const held = !chosen ? t('composer.held.style') : composer.picked.length === 0 ? t('composer.held.colour') : model.busy ? t('held.busy') : null

  return (
    <Card padded className="fw-quo-composer">
      <h2 className="fw-quo-h2">{t('composer.title')}</h2>
      <Field label={t('composer.style')} hint={t('composer.styleHint')}>
        <Input
          ref={input}
          value={query}
          type="search"
          leadingIcon={<Search size={14} aria-hidden />}
          placeholder={t('composer.placeholder')}
          autoComplete="off"
          onChange={(event) => {
            typed.current = true
            setQuery(event.target.value)
          }}
          aria-keyshortcuts="n"
        />
      </Field>
      {composer.problem ? (
        <Banner tone="danger" title={t(composer.problem)} />
      ) : composer.results === null && query.trim() !== '' && !chosen ? (
        <p className="fw-quo-hint" role="status">
          <Spinner size={14} /> {t('composer.searching')}
        </p>
      ) : composer.results && !chosen ? (
        <fieldset className="fw-quo-choices">
          <legend className="fw-quo-legend" aria-live="polite">
            {composer.results.length === 0 ? t('composer.none') : t('composer.found', { count: composer.results.length })}
          </legend>
          {composer.results.map((style) => (
            <RadioCard
              key={style.id}
              variant="row"
              name="fw-q-style"
              value={style.id}
              checked={false}
              onChange={() => actions?.onComposerPick?.(style.id)}
              title={`${style.code} · ${style.name}`}
              description={
                <span className="fw-quo-tags">
                  {style.season && <Tag>{style.season}</Tag>}
                  {styleTags(style).map((tag) => (
                    <Tag key={tag} tone={tag === 'style.released' ? 'success' : tag === 'style.estimate' ? 'warning' : 'neutral'}>
                      {t(tag)}
                    </Tag>
                  ))}
                  {style.ppeClass && <Tag tone="info">{t('style.ppeClass', { value: style.ppeClass })}</Tag>}
                  <span className="fw-quo-hint">{sized(style.sizes.join(' · '))}</span>
                </span>
              }
            />
          ))}
        </fieldset>
      ) : null}
      {!chosen && actions?.onNewProduct && (query.trim() !== '' ? composer.results !== null : true) ? (
        <div>
          <Button size="sm" variant={composer.results?.length === 0 ? 'primary' : 'quiet'} onClick={() => actions.onNewProduct?.(query.trim())}>
            <Plus size={14} aria-hidden /> {query.trim() === '' ? t('composer.new') : t('composer.newNamed', { name: query.trim() })}
          </Button>
        </div>
      ) : null}
      {chosen && (
        <div className="fw-quo-chosen">
          <div className="fw-quo-chosen-head">
            <strong>
              {chosen.code} · {chosen.name}
            </strong>
            <Button size="sm" variant="quiet" onClick={() => actions?.onComposerClear?.()}>
              {t('composer.change')}
            </Button>
          </div>
          <fieldset className="fw-quo-colours">
            <legend className="fw-quo-legend">{t('composer.colours')}</legend>
            {chosen.colourways
              .filter((colourway) => colourway.status === 'ACTIVE')
              .map((colourway) => (
                <Checkbox
                  key={colourway.id}
                  className="fw-q-colour"
                  checked={composer.picked.includes(colourway.id)}
                  onChange={() => actions?.onComposerToggle?.(colourway.id)}
                  label={
                    <span className="fw-quo-inline">
                      {colourway.colour?.hex && <span className="fw-quo-swatch" style={{ background: colourway.colour.hex }} aria-hidden />}
                      {colourway.code} · {colourway.name}
                    </span>
                  }
                />
              ))}
          </fieldset>
          {chosen.revisionState !== 'RELEASED' && <p className="fw-quo-hint">{t(chosen.revisionState === 'DRAFT' ? 'composer.estimate' : 'composer.noCost')}</p>}
          <div>
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onComposerAdd?.()}>
              <Plus size={14} aria-hidden /> {t('composer.add', { count: composer.picked.length })}
            </Button>
          </div>
        </div>
      )}
      {extra}
    </Card>
  )
}

function StyleBlockCard({ block, quote, model, actions, editable, depthItems = [], blockPrices }: { block: StyleBlock; quote: QuoteDetail; model: QuoteRecordViewModel; actions?: QuoteRecordActions; editable: boolean; depthItems?: MenuItemDef[]; /** B-W2b-343: the block's discount and price by size. */ blockPrices?: ReactNode }) {
  const t = useT('sales')
  const locale = useLocale()
  const style: StyleDetail | null = model.styles[block.styleId] ?? null
  const pending = model.pendingColourways[block.styleId] ?? []
  const shape = gridShapeOf(block.lines, style, pending)
  const value = laidOver(gridValueOf(block.lines), model.drafts[block.styleId])
  const copy = useMemo(() => sizeGridWords(t), [t])
  const [confirmRemove, setConfirmRemove] = useState(false)
  // Added a moment ago: the pieces are typed next.
  const grid = useRef<HTMLDivElement>(null)
  const now = model.justAdded?.styleId === block.styleId ? model.justAdded : null
  useEffect(() => {
    if (now) grid.current?.querySelector('input')?.focus()
  }, [now])
  const refused = certificateIssues(block.lines)
  const issues: SizeGridIssue[] = refused.map((item) => ({ colour: item.colour, size: item.size, tone: 'warning', message: t('lines.certificate', { size: item.size }) }))
  const currency = quote.current.currency
  const missingColourways = style ? style.colourways.filter((colourway) => colourway.status === 'ACTIVE' && !shape.colours.some((colour) => colour.key === colourway.id)) : []
  const revision = block.revision ?? block.lines.find((line) => line.styleRevision)?.styleRevision ?? null

  // What a private customer pays for a price, with their VAT.
  const paidOf = (price: string | undefined) => {
    const paid = paidWithVat(price, offerPrices(quote).vatOnTop, currency, locale)
    return paid ? <span className="fw-quo-hint">{t('lines.paid', { price: paid })}</span> : null
  }
  const priceRows = shape.colours.map((colour) => {
    // B-W2b-382: the colour row's size-grid line (a fee line of the same colourway is not its price).
    const line: QuoteLine | undefined = lineOfColour(block.lines, colour.key)
    const key = `${block.styleId}:${colour.key}`
    const typedPrice = model.prices[key]
    const tone = line ? marginTone(line.marginPct, quote.current.marginFloorPct) : null
    return {
      id: colour.key,
      cells: [
        <span key="c" className="fw-quo-cell">
          {colour.label}
        </span>,
        line ? String(line.quantity) : '0',
        model.grains.price ? (
          editable ? (
            <span className="fw-quo-cell">
            <TypedInput
              of={`${key}:price`}
              size="sm"
              fieldClassName="fw-quo-price"
              inputMode="decimal"
              what={t('lines.priceOf', { colour: colour.label })}
              says={typedPrice ?? line?.unitPrice ?? ''}
              placeholder={t('lines.pricePlaceholder')}
              plain={(text) => parsePrice(text) ?? text.trim()}
              onWrite={async (text) => (await actions?.onPrice?.(block.styleId, colour.key, text)) ?? true}
            />
            {paidOf(typedPrice ?? line?.unitPrice)}
            </span>
          ) : (
            <span className="fw-quo-cell">
              {unitPrice(line?.unitPrice, currency, locale)}
              {paidOf(line?.unitPrice)}
            </span>
          )
        ) : (
          '—'
        ),
        // B-W2a-49: the customer's list price for this colour line, and how far the offered price is from it.
        model.grains.price ? <ListPriceCell key="l" line={line} currency={currency} editable={editable} onUseList={(lineId) => actions?.onUseListPrice?.(lineId)} /> : '—',
        model.grains.price ? money(line?.netAmount, currency, locale) : '—',
        ...(model.grains.cost ? [line ? <CostCell key="cost" line={line} currency={currency} may={mayWriteCost(quote, model.can, model.grains)} onOpen={() => actions?.onCostWindow?.(true)} /> : '—'] : []),
        ...(model.grains.margin
          ? [
              line && line.marginPct !== undefined ? (
                <span key="m" className="fw-quo-inline fw-money" /* N18: hides with the amounts */>
                  {percent(line.marginPct, locale)}
                  {tone === 'warning' || tone === 'danger' ? <Tag tone={tone}>{t('lines.belowFloor')}</Tag> : null}
                </span>
              ) : (
                '—'
              ),
            ]
          : []),
      ],
    }
  })
  const columns = [t('lines.col.colour'), t('lines.col.pieces'), t(quote.current.priceBasis === 'GROSS' ? 'lines.col.unitGross' : 'lines.col.unitNet'), t('lines.col.list'), t('lines.col.net'), ...(model.grains.cost ? [t('lines.col.unitCost')] : []), ...(model.grains.margin ? [t('lines.col.margin')] : [])]

  return (
    <Card padded className="fw-quo-block">
      <div className="fw-quo-block-head">
        <div className="fw-quo-block-title">
          <h3 className="fw-quo-h3">
            {block.code} · {block.name}
          </h3>
          <span className="fw-quo-tags">
            {revision ? (
              <Tag tone={revision.status === 'RELEASED' ? 'success' : 'warning'}>{t(revision.status === 'RELEASED' ? 'lines.revReleased' : 'lines.revEstimate', { revision: revision.revision })}</Tag>
            ) : block.lines.length > 0 ? (
              <Tag tone="danger">{t('lines.noCostSheet')}</Tag>
            ) : null}
            {refused.length > 0 && (
              <Tag tone="warning">
                <ShieldAlert size={11} aria-hidden /> {t('lines.certificateCount', { count: refused.length })}
              </Tag>
            )}
            {style === null && block.lines.length > 0 && <Tag>{t('lines.styleUnread')}</Tag>}
          </span>
        </div>
        {(editable || depthItems.length > 0) && (
          <Menu
            label={t('lines.blockMenu')}
            align="right"
            items={[
              ...(editable ? missingColourways.map((colourway) => ({ id: `add-${colourway.id}`, label: t('lines.addColour', { colour: `${colourway.code} · ${colourway.name}` }), icon: <Plus size={14} aria-hidden />, onSelect: () => actions?.onAddColourway?.(block.styleId, colourway.id) })) : []),
              // B-W2b-316: Open line (the drawer) per colour line, Fill by curve.
              ...depthItems,
              ...(editable ? [{ id: 'remove', label: t('lines.removeStyle'), tone: 'danger' as const, icon: <Trash2 size={14} aria-hidden />, onSelect: () => setConfirmRemove(true) }] : []),
            ]}
          />
        )}
      </div>
      <div className="fw-quo-gridbox" ref={grid}>
      {editable ? (
        <SizeGridEditor colours={shape.colours} sizes={shape.sizes} value={value} onChange={(next) => actions?.onCells?.(block.styleId, next, value)} issues={issues} caption={t('grid.captionOf', { style: block.code })} locale={INTL_LOCALE[locale]} copy={copy} />
      ) : (
        <SizeGridView colours={shape.colours} sizes={shape.sizes} value={value} caption={t('grid.captionOf', { style: block.code })} locale={INTL_LOCALE[locale]} copy={copy} />
      )}
      </div>
      <SummaryTable label={t('lines.pricesOf', { style: block.code })} columns={columns} rows={priceRows} density="roomy" stackOnPhone align={columns.map((_, index) => (index === 0 ? 'left' : 'right'))} />
      {/* B-W2b-343: Discount % and Price by size (the second price row of the design). */}
      {blockPrices}
      {confirmRemove && (
        <Modal
          open
          onClose={() => setConfirmRemove(false)}
          title={t('lines.removeTitle', { style: block.code })}
          size="sm"
          footer={
            <>
              <Button onClick={() => setConfirmRemove(false)}>{t('common.keep')}</Button>
              <Button
                variant="danger"
                heldReason={model.busy ? t('held.busy') : null}
                onClick={() => {
                  setConfirmRemove(false)
                  actions?.onRemoveBlock?.(block.styleId)
                }}
              >
                {t('lines.removeGo', { count: block.lines.length })}
              </Button>
            </>
          }
        >
          <p className="fw-quo-hint">{t('lines.removeBody', { count: block.lines.length })}</p>
        </Modal>
      )}
    </Card>
  )
}

/** The summary rail (`quote.lines.summary`): the deal at a glance while typing, one polite live region for the totals. */
export function SummaryRail({ quote, model, actions, step }: { quote: QuoteDetail; model: QuoteRecordViewModel; actions?: QuoteRecordActions; step: NextStepView }) {
  const t = useT('sales')
  const locale = useLocale()
  const current = quote.current
  const currency = current.currency
  const tone = marginTone(current.marginPct, current.marginFloorPct)
  const broken = quote.approval.rules.filter((rule) => rule.broken)
  const reasons = broken.map((rule) => t(ruleWord(rule))).join(' · ') // B-CP-012
  // Only the cost is missing, and this person may write it: that is the next step, not a question to somebody else.
  const costFirst = step.step === 'askApproval' && onlyCostAsks(quote) && mayWriteCost(quote, model.can, model.grains)
  const items = [
    { label: t('summary.lines'), value: t('summary.linesValue', { lines: quote.lines.length, units: unitsOf(quote.lines) }) },
    ...(model.grains.price
      ? [
          { label: t('summary.net'), value: money(current.netAmount, currency, locale) },
          ...(current.vat ?? []).map((entry, index) => ({ label: entry.nature ? t('summary.vatNature', { nature: entry.nature }) : t('summary.vatRate', { rate: percent(entry.rate, locale) }), value: money(entry.vat, currency, locale), key: index })),
          ...(current.taxMode === null ? [{ label: t('summary.vatLabel'), value: t('summary.vatLater') }] : []),
          { label: t(current.taxMode === null ? 'summary.totalNoVat' : current.priceBasis === 'GROSS' ? 'summary.grossConsumer' : 'summary.gross'), value: <strong>{money(current.grossAmount, currency, locale)}</strong> },
          {
            label: t('summary.deposit'),
            value: current.depositPct && current.depositAmount ? t('summary.depositValue', { pct: percent(current.depositPct, locale), kind: t(`depositKind.${current.depositKind ?? 'ACCONTO'}`), amount: money(current.depositAmount, currency, locale) }) : t('summary.noDeposit'),
          },
        ]
      : [{ label: t('summary.money'), value: t('summary.noPrice') }]),
    ...(model.grains.cost ? [{ label: t('summary.cost'), value: current.costComplete ? money(current.costAmount, currency, locale) : t('summary.costIncomplete') }] : []),
    ...(model.grains.cost && model.grains.margin && current.marginAmount !== undefined ? [{ label: t('summary.marginAmount'), value: money(current.marginAmount, currency, locale) }] : []),
  ]
  const shortcut = step.step === 'send' ? 'action.send' : step.step === 'askApproval' ? 'action.ask' : null
  return (
    <div className="fw-quo-rail">
      <Card padded>
        <h2 className="fw-quo-h2">{t('summary.title')}</h2>
        <div aria-live="polite">
          <KeyValue dense labelCase="sentence" items={items.map(({ label, value }) => ({ label, value }))} />
        </div>
        {model.grains.margin && (
          <div className={`fw-quo-meter tone-${tone ?? 'neutral'}`}>
            <span className="fw-quo-meter-label">{t('summary.margin')}</span>
            <span className="fw-quo-meter-value fw-money" /* N18: the margin figures hide with the amounts */>
              {current.marginPct === null || current.marginPct === undefined
                ? t('summary.marginUnknown')
                : tone === 'success'
                  ? t('summary.marginOver', { pct: percent(current.marginPct, locale), floor: percent(current.marginFloorPct, locale) })
                  : t('summary.marginUnder', { pct: percent(current.marginPct, locale), floor: percent(current.marginFloorPct, locale) })}
            </span>
          </div>
        )}
        <p className="fw-quo-rail-approval">
          {/* B-CP-012: no readable reason (Sales: the margin floor is the margin grain's) → "Needs approval" alone. */}
          {quote.approval.needed ? t(needsApprovalKey(reasons, 'summary'), { reasons }) : t('summary.noApproval')}
        </p>
        {current.validUntil && <p className="fw-quo-hint">{t('summary.validUntil', { date: new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${current.validUntil}T00:00:00Z`)) })}</p>}
        <QuoteTrail quote={quote} model={model} />
        {costFirst && (
          <Button size="sm" variant="primary" onClick={() => actions?.onCostWindow?.(true)}>
            {t('lines.costWrite')}
          </Button>
        )}
        {shortcut && !costFirst && (
          <Button
            size="sm"
            variant="primary"
            heldReason={step.held ? t(step.held.key, step.held.params) : null}
            onClick={() => (step.step === 'send' ? actions?.onOpenSend?.() : actions?.onDialog?.('ask'))}
          >
            {t(shortcut)}
          </Button>
        )}
        {quote.issues.filter((issue) => issue.severity !== 'INFO').length > 0 && (
          <ul className="fw-quo-issues" aria-label={t('summary.issues')}>
            {quote.issues
              .filter((issue) => issue.severity !== 'INFO')
              .map((issue, index) => (
                <li key={`${issue.code}-${index}`}>
                  <Pill tone={issue.severity === 'WARNING' ? 'warning' : 'danger'}>{t(`severity.${issue.severity}`)}</Pill> {t(`issue.${issue.code}`, { size: issue.size ?? '' })}
                </li>
              ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

// ---- owr-b-22a (brief owr-b-22 B3; B-TH-257 / B-TH-078's words, moved from the band): where the quote came from, what the customer reads
// of it, when the customer withdrew the request (22a.5) and the accepted quote's order — the deal's facts in its summary, each line as
// it read in the band (a link only with the right).
function QuoteTrail({ quote, model }: { quote: QuoteDetail; model: QuoteRecordViewModel }) {
  const t = useT('sales')
  const locale = useLocale()
  const madeFrom = quote.madeFrom ?? null
  const sees = customerSeesOf(quote)
  const order = quote.order ?? null
  const madeOrder = order?.state === 'MADE' && order.id && order.number ? { id: order.id, number: order.number, cancelled: order.status === 'CANCELLED' } : null
  const withdrawn = requestWithdrawnOf(quote) // 22a.5: the band says "Withdrawn"; when, here
  if (!madeFrom && !sees && !madeOrder && !withdrawn) return null
  return (
    <div className="fw-q-trail">
      {madeFrom && (
        <p className="fw-quo-hint">
          {model.readsRequests ? (
            <Link href={`${model.prefix}/sales/incoming/${encodeURIComponent(madeFrom.inquiryId)}`}>
              <Inbox size={12} aria-hidden /> {t('record.madeFrom', { number: madeFrom.number })}
            </Link>
          ) : (
            t('record.madeFromPlain', { number: madeFrom.number })
          )}
        </p>
      )}
      {sees && <p className="fw-quo-hint">{t('record.customerSees', { state: customerSeesWords(sees, locale) })}</p>}
      {withdrawn && <p className="fw-quo-hint">{withdrawn.at ? t('record.requestWithdrawnOn', { date: formatDate(withdrawn.at, { locale }) }) : t('record.requestWithdrawn')}</p>}
      {madeOrder && (
        <p className="fw-quo-hint">
          {model.orders?.view ? (
            <Link href={`${model.prefix}/sales/orders/${encodeURIComponent(madeOrder.id)}`}>{t(madeOrder.cancelled ? 'record.orderCancelled' : 'record.order', { number: madeOrder.number })}</Link>
          ) : (
            t(madeOrder.cancelled ? 'record.orderCancelledPlain' : 'record.orderPlain', { number: madeOrder.number })
          )}
        </p>
      )}
    </div>
  )
}
// ---- end owr-b-22a

/** What a piece costs: known, a rough standard, written by hand, or not yet — who sets the costs writes it from here. */
function CostCell({ line, currency, may, onOpen }: { line: QuoteLine; currency: string; may: boolean; onOpen: () => void }) {
  const t = useT('sales')
  const locale = useLocale()
  const rough = line.costRough === true
  if (line.costComplete && !line.costByHand && !(rough && may)) return <>{unitPrice(line.unitCost, currency, locale)}</>
  return (
    <span className="fw-quo-cell">
      {line.costComplete ? unitPrice(line.unitCost, currency, locale) : may ? null : t('lines.costMissing')}{' '}
      {may ? (
        <Button size="sm" variant={line.costComplete ? 'quiet' : 'secondary'} onClick={onOpen}>
          {t(rough ? 'lines.costRoughChange' : line.costComplete ? 'lines.costByHandChange' : 'lines.costWrite')}
        </Button>
      ) : line.costComplete ? (
        <span className="fw-quo-hint">{t('lines.costByHand')}</span>
      ) : null}
    </span>
  )
}

/** A colour line's list price (B-W2a-49, from the customer's price list) and its distance from the offered price. */
function ListPriceCell({ line, currency, editable, onUseList }: { line: QuoteLine | undefined; currency: string; editable: boolean; onUseList: (lineId: string) => void }) {
  const t = useT('sales')
  const locale = useLocale()
  if (!line) return <span>—</span>
  const state = listPriceState(line)
  if (state === 'noList') return <span className="fw-quo-hint">{t('lines.noList')}</span>
  const pct = offListPct(line)
  return (
    <span className="fw-quo-inline">
      {unitPrice(line.listUnitPrice, currency, locale)}
      {state !== 'atList' && pct && <Tag tone={state === 'below' ? 'warning' : 'info'}>{t(state === 'below' ? 'lines.belowList' : 'lines.aboveList', { pct: percent(String(Math.abs(Number(pct))), locale) })}</Tag>}
      {state !== 'atList' && editable && (
        <Button size="sm" variant="quiet" onClick={() => onUseList(line.id)} aria-label={t('lines.useListOf', { colour: line.colourway.code })}>
          {t('lines.useList')}
        </Button>
      )}
    </span>
  )
}
