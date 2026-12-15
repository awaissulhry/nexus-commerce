'use client'

/**
 * One proposal card (boards F01FbaAutoHome, F05FbaDraftReview and their phone boards; spec P2 §B2): open (SKU table with
 * band, cover now → after, the runway, Ours, Amazon says vs ours; "Why N units" waterfall, the runway at full size, Show
 * the maths; Skip / Edit quantities / Approve → draft), collapsed, Watch only, and approved (folded to its draft).
 * The view owns the reads, the writes and the edit state; this file draws.
 */
import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronUp, CircleCheck, Clock, History, Info, Pencil, RotateCcw, Undo2, X, ArrowRight } from 'lucide-react'

import { RunwayChart } from '@/design-system/charts/runway'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, Disclosure, Menu, Modal, SummaryTable, Thumbnail, type MenuItemDef } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, NumberStepper, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { NEED_WATERFALL_GOOD } from '../fbaWaterfall'
import { supplyStoryHref } from '../skus/skusModel'

import {
  COPY, bandPill, STATUS_TONE, STATUS_WORDS, activeLines, amazonWords, approveLine, approvedWords, capPill, cardSubline,
  cardTitle, changedLines, coverText, editStep, editedTotal, isWaiting, observedSubline, packText, runwayProps, tableLines, waitNotice,
  waitOursWords, waitingLines, waitsWords, waterfallSteps, whenText,
  type ApproveOutcome, type Edits, type LineEdit, type OpenDraft, type Proposal, type ProposalLine,
} from './proposalsModel'
import s from './proposals.module.css'

const n = (v: number) => Math.round(v).toLocaleString('en-GB')
const units = (v: number) => `${n(v)}`

export interface CardActions {
  open: () => void
  close: () => void
  approve: () => void
  /** Skip the card (productIds absent) or some lines, with a reason. */
  skip: (reason: string, productIds?: string[]) => void
  undo: () => void
  openDraft: (planId: string) => void
  startEdit: () => void
  cancelEdit: () => void
  resetEdit: () => void
  setEdit: (productId: string, change: Partial<LineEdit>) => void
  skipMenu: (open: boolean) => void
}

export interface ProposalCardProps {
  proposal: Proposal
  open: boolean
  phone: boolean
  draft: OpenDraft | null
  timeZone: string
  heldReason: string | null
  /** A write of this card is running. */
  busy: boolean
  edits: Edits | null
  skipOpen: boolean
  outcome: ApproveOutcome | null
  /** The card was decided here (show its state); else the server's status draws it. */
  justDecided: boolean
  error: string | null
  actions: CardActions
}

function BandPill({ band }: { band: Proposal['worstBand'] }) {
  if (!band) return null
  const pill = bandPill(band)
  return <Pill tone={pill.tone} dot>{pill.words}</Pill>
}

function SkuCell({ line }: { line: ProposalLine }) {
  return (
    <span className={s.sku}>
      {/* R1: 32 px thumbs on every grid (board F01) — the compact density's box, outside a grid too. */}
      <GridDensityProvider value="compact"><Thumbnail src={line.imageUrl} alt={line.name ?? line.sku} hoverPreview={false} /></GridDensityProvider>
      <span className={s.skuWords}>
        <span className={s.skuName}>{line.name ?? line.sku}</span>
        <span className={s.mono}>{line.sku}</span>
      </span>
    </span>
  )
}

/** X12: the amber line above the table — whose send waits for own stock, why, what happens next; its Supply story. */
function WaitNotices({ proposal, phone }: { proposal: Proposal; phone: boolean }) {
  const waiting = waitingLines(proposal)
  if (!waiting.length) return null
  return (
    <>
      {waiting.map((l) => {
        const w = waitNotice(l)
        return (
          <Banner
            key={l.productId}
            tone="warning"
            icon={<Clock size={16} aria-hidden />}
            title={w.title}
            action={<Button variant="link" size="sm" touch={phone} asChild><Link href={supplyStoryHref(l.sku, proposal.market)}><History size={14} aria-hidden /> {COPY.supplyStory}</Link></Button>}
          >
            {w.words}
          </Banner>
        )
      })}
    </>
  )
}

/** The card's sub line and, when a SKU waits, "1 SKU waits for own stock" (amber). */
function Subline({ text, proposal }: { text: string; proposal: Proposal }) {
  const waits = waitsWords(proposal)
  return <p className={s.sub}>{text}{waits && <> · <span className={s.waits}>{waits}</span></>}</p>
}

function AmazonMeter({ line, value }: { line: ProposalLine; value: number }) {
  const w = amazonWords(line, value, new Date())
  const max = Math.max(value, w.says ?? 0, 1) * 1.25
  return (
    <StageBar
      variant="meter"
      size="sm"
      label={`Amazon says vs ours, ${line.sku}`}
      max={max}
      segments={[{ id: 'ours', label: value !== line.proposedUnits ? 'You' : 'Ours', value, tone: 'cat-1' }]}
      markers={w.says != null ? [{ at: w.says, label: 'Amazon says' }] : []}
      words={<span className={w.stale ? s.muted : undefined}>{w.text}</span>}
      wordsText={w.text}
    />
  )
}

function SkipMenu({ label, items, open, onOpenChange, phone, ariaLabel, icon }: {
  label: ReactNode; items: MenuItemDef[]; open?: boolean; onOpenChange?: (o: boolean) => void; phone: boolean; ariaLabel?: string; icon?: boolean
}) {
  return (
    <Menu
      label={label}
      items={items}
      open={open}
      onOpenChange={onOpenChange}
      touch={phone}
      triggerProps={ariaLabel ? { 'aria-label': ariaLabel, ...(icon ? { className: s.iconMenu } : {}) } : undefined}
    />
  )
}

/** The reason items of a skip menu (the card's, or one line's). "Other…" asks for words in the card. */
function skipItems(onReason: (reason: string) => void, onOther: () => void, withSnooze: boolean): MenuItemDef[] {
  return [
    ...COPY.skipReasons.map((r) => ({ id: r, label: r, onSelect: () => onReason(r) })),
    { id: 'other', label: COPY.other, onSelect: onOther },
    ...(withSnooze ? [{ id: 'sep', separator: true }, { id: 'snooze', label: COPY.snooze, disabled: true, description: COPY.snoozeHeld }] : []),
  ]
}

export function ProposalCard(props: ProposalCardProps) {
  const { proposal: p, open, phone, draft, timeZone, heldReason, busy, edits, skipOpen, outcome, justDecided, error, actions } = props
  const [focusSku, setFocusSku] = useState<string | null>(null)
  const [other, setOther] = useState<{ productIds?: string[]; text: string } | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [whyOpen, setWhyOpen] = useState(false)
  const title = cardTitle(p)
  const lines = activeLines(p)
  /** The table's lines: the ones that send and the ones that wait for own stock (X12; never in totals or approve). */
  const shownLines = tableLines(p)
  const editing = !!edits
  const total = edits ? editedTotal(p, edits) : p.units
  const changed = edits ? changedLines(p, edits) : []
  const reasonMissing = changed.some((c) => !c.reason)
  const approveHeld = heldReason ?? (busy ? 'Working…' : editing && reasonMissing ? COPY.reasonNeeded : null)
  const headId = `proposal-${p.id}`

  /* ── approved (F05: folded to its draft) ── */
  if (p.status === 'APPROVED' || (p.status === 'SKIPPED' && justDecided)) {
    if (p.status === 'SKIPPED') {
      return (
        <section className={s.card} aria-labelledby={headId} data-proposal={p.id}>
          <div className={s.foldRow}>
            <div className={s.titleBlock}>
              <h3 id={headId} className={s.title}><X size={16} aria-hidden /> Skipped · {title}</h3>
              <p className={s.sub}>{p.skipReason ? `Reason: ${p.skipReason}. ` : ''}Skip keeps the card in the run log. Tomorrow&apos;s run proposes again unless a rule changes.</p>
            </div>
            <div className={s.actions}>
              <Button variant="secondary" touch={phone} onClick={actions.undo} heldReason={heldReason ?? (busy ? 'Working…' : null)}><Undo2 size={14} aria-hidden /> {COPY.undo}</Button>
            </div>
          </div>
          {error && <p className={s.error} role="alert">{error}</p>}
        </section>
      )
    }
    const words = approvedWords(p, outcome, draft && draft.id === p.planId ? draft : null, timeZone, p.decidedBy ?? 'you')
    return (
      <div className={s.stack} data-proposal={p.id}>
        {justDecided && (
          <Banner
            tone={words.banner.tone}
            title={words.banner.title}
            action={p.planId ? <Button variant="secondary" touch={phone} onClick={() => actions.openDraft(p.planId!)}>{COPY.open}</Button> : undefined}
          >
            {words.banner.text}
          </Banner>
        )}
        <section className={s.card} aria-labelledby={headId}>
          <div className={s.foldRow}>
            <div className={s.titleBlock}>
              <h3 id={headId} className={s.title}><CircleCheck size={16} aria-hidden /> {words.title}</h3>
              <p className={s.sub}>{words.line}</p>
            </div>
            <div className={s.actions}>
              <Button variant="secondary" touch={phone} onClick={actions.undo} heldReason={heldReason ?? (busy ? 'Working…' : null)}><Undo2 size={14} aria-hidden /> {COPY.undo}</Button>
              {p.planId && <Button variant="primary" touch={phone} onClick={() => actions.openDraft(p.planId!)}><ArrowRight size={14} aria-hidden /> {COPY.open}</Button>}
            </div>
          </div>
          {error && <p className={s.error} role="alert">{error}</p>}
        </section>
      </div>
    )
  }

  const observed = p.status === 'OBSERVED'
  const pills = (
    <span className={s.pills}>
      {!observed && p.worstBand && <><span className={s.muted}>{COPY.worst}</span><BandPill band={p.worstBand} /></>}
      <Pill tone={STATUS_TONE[p.status]}>{STATUS_WORDS[p.status]}</Pill>
    </span>
  )

  /* ── collapsed ── */
  if (!open) {
    return (
      <section className={s.card} aria-labelledby={headId} data-proposal={p.id} data-collapsed>
        <div className={phone ? s.collapsedPhone : s.collapsed}>
          <div className={s.titleBlock}>
            <h3 id={headId} className={s.title}>{title}</h3>
            {observed ? <p className={s.sub}>{observedSubline(p)}</p> : <Subline proposal={p} text={cardSubline(p, timeZone, phone).replace(/ · run .*$/, '')} />}
          </div>
          <div className={s.collapsedEnd}>
            {pills}
            {observed ? (
              <Button variant="secondary" touch={phone} heldReason={COPY.observedHeld}>{COPY.approveObserved}</Button>
            ) : p.status === 'PENDING' ? (
              <Button variant="primary" touch={phone} onClick={actions.approve} heldReason={approveHeld}><Check size={14} aria-hidden /> {COPY.approveShort(p.units)}</Button>
            ) : null}
            <Button variant="quiet" touch={phone} onClick={actions.open} aria-expanded={false} aria-label={`Open ${title}`}><ChevronDown size={16} aria-hidden /></Button>
          </div>
        </div>
        {error && <p className={s.error} role="alert">{error}</p>}
      </section>
    )
  }

  /* ── open ── */
  const focus = shownLines.find((l) => l.productId === focusSku) ?? shownLines[0] ?? null
  const valueOf = (l: ProposalLine) => edits?.[l.productId]?.units ?? l.units
  const appr = approveLine(p, draft)
  const lineSkipItems = (l: ProposalLine) => skipItems((r) => actions.skip(r, [l.productId]), () => setOther({ productIds: [l.productId], text: '' }), false)
  const cardSkipItems = skipItems((r) => actions.skip(r), () => setOther({ text: '' }), true)

  const oursCell = (l: ProposalLine) => {
    const v = valueOf(l)
    const pill = capPill(l)
    if (isWaiting(l)) {
      return (
        <span className={s.ours}>
          <span className={s.oursN}>{waitOursWords(l)}</span>
          {pill && <Pill tone="warning" title={pill.title}>{pill.label}</Pill>}
        </span>
      )
    }
    if (editing && !observed) {
      return (
        <NumberStepper
          value={v}
          min={0}
          step={editStep(l)}
          onChange={(next) => actions.setEdit(l.productId, { units: next })}
          suffix="u"
          size="sm"
          aria-label={`Units of ${l.sku}`}
          decrementLabel={`Fewer units of ${l.sku}`}
          incrementLabel={`More units of ${l.sku}`}
        />
      )
    }
    return (
      <span className={s.ours}>
        <span className={s.oursN}>{units(v)}</span>
        {packText(l) && <span className={s.subSm}>{packText(l)}</span>}
        {pill && <Pill tone="warning" title={pill.title}>{pill.label}</Pill>}
      </span>
    )
  }

  const runwayRow = (l: ProposalLine) => {
    const r = runwayProps(l, valueOf(l), p.fromCode)
    if (!r) return <span className={s.muted}>—</span>
    return <RunwayChart size="row" label={`Runway ${l.sku}`} {...r} />
  }

  const coverCell = (l: ProposalLine) => {
    const c = coverText(l.snapshot, valueOf(l))
    return <span className={s.cover}>{c.now}{c.after && <> → <b>{c.after}</b></>}</span>
  }

  const removeMenu = (l: ProposalLine) => (observed ? null : (
    <SkipMenu label={<X size={14} aria-hidden />} items={lineSkipItems(l)} phone={phone} ariaLabel={COPY.skipLine(l.sku)} icon />
  ))

  const why = focus ? <WhyPanel line={focus} edited={edits?.[focus.productId]?.units ?? null} proposal={p} timeZone={timeZone} phone={phone} /> : null

  const reasons = editing && changed.length > 0 && (
    <div className={s.reasons}>
      {changed.map(({ line: l, units: u }) => {
        const e = edits![l.productId]!
        return (
          <div key={l.productId} className={s.reasonRow} role="group" aria-label={`${COPY.whyEdit(u, l.units)} ${l.sku}`}>
            <span className={s.reasonQ}>{COPY.whyEdit(u, l.units)}{changed.length > 1 ? ` ${l.sku}` : ''}</span>
            {COPY.editReasons.map((r) => (
              <Pill key={r} tone="info" onClick={() => actions.setEdit(l.productId, { chip: r })} pressed={e.chip === r}>{r}</Pill>
            ))}
            {e.chip === 'Other' && (
              <span className={s.otherInput}>
                <Input value={e.other} onChange={(ev) => actions.setEdit(l.productId, { other: ev.target.value })} placeholder={COPY.otherAsk} aria-label={`Why ${l.sku}`} />
              </span>
            )}
          </div>
        )
      })}
    </div>
  )

  const otherAsk = other && (
    <div className={s.reasonRow}>
      <span className={s.reasonQ}>{other.productIds ? `Why take ${lines.find((l) => l.productId === other.productIds![0])?.sku ?? 'it'} out?` : 'Why skip?'}</span>
      <span className={s.otherInput}>
        <Input value={other.text} autoFocus onChange={(ev) => setOther({ ...other, text: ev.target.value })} placeholder={COPY.otherAsk} aria-label={COPY.otherAsk}
          onKeyDown={(ev) => { if (ev.key === 'Enter' && other.text.trim()) { actions.skip(other.text.trim(), other.productIds); setOther(null) } if (ev.key === 'Escape') setOther(null) }} />
      </span>
      <Button variant="secondary" size="sm" heldReason={other.text.trim() ? heldReason : 'Say why first'} onClick={() => { actions.skip(other.text.trim(), other.productIds); setOther(null) }}>{COPY.skip}</Button>
      <Button variant="quiet" size="sm" onClick={() => setOther(null)}>Cancel</Button>
    </div>
  )

  const buttons = observed ? (
    <div className={s.actionsRow}>
      <span className={s.muted}>{COPY.observedHeld}</span>
      <Button variant="secondary" heldReason={COPY.observedHeld}>{COPY.approveObserved}</Button>
    </div>
  ) : editing ? (
    <div className={s.actionsRow}>
      <span className={s.grow} />
      <Button variant="quiet" touch={phone} onClick={actions.cancelEdit}>{COPY.cancelEdits}</Button>
      <Button variant="secondary" touch={phone} onClick={actions.resetEdit}><RotateCcw size={14} aria-hidden /> {COPY.resetOurs}</Button>
      <Button variant="primary" touch={phone} onClick={actions.approve} heldReason={approveHeld}><Check size={14} aria-hidden /> {COPY.approve(total)}</Button>
    </div>
  ) : (
    <div className={s.actionsRow}>
      <SkipMenu label={<><ChevronDown size={14} aria-hidden /> {COPY.skip}</>} items={cardSkipItems} open={skipOpen} onOpenChange={actions.skipMenu} phone={phone} />
      <Button variant="secondary" touch={phone} onClick={actions.startEdit} heldReason={heldReason}><Pencil size={14} aria-hidden /> {COPY.edit}</Button>
      <span className={s.grow} />
      <Button variant="primary" touch={phone} onClick={actions.approve} heldReason={approveHeld}><Check size={14} aria-hidden /> {COPY.approve(total)}</Button>
    </div>
  )

  const head = (
    <div className={s.head}>
      <div className={s.titleBlock}>
        <h3 id={headId} className={s.title}>{title}</h3>
        {observed || (phone && editing)
          ? <p className={s.sub}>{observed ? observedSubline(p) : `${n(lines.length)} SKUs · ${n(total)} units after your edit`}</p>
          : <Subline proposal={p} text={cardSubline(p, timeZone, phone)} />}
        {phone && !observed && <p className={s.sub}>{appr.draftName ? <>Adds to your open draft {appr.draftName}.</> : appr.lead}</p>}
      </div>
      <div className={s.headEnd}>
        {phone ? <BandPill band={p.worstBand} /> : pills}
        {!phone && <Button variant="quiet" onClick={actions.close} aria-expanded aria-label={`Fold ${title}`}><ChevronUp size={16} aria-hidden /></Button>}
      </div>
    </div>
  )

  if (phone) {
    const shown = showAll ? shownLines : shownLines.slice(0, 2)
    return (
      <>
        <section className={s.card} aria-labelledby={headId} data-proposal={p.id} data-open>
          {head}
          <WaitNotices proposal={p} phone />
          {shown.map((l) => (
            <div key={l.productId} className={s.phoneLine}>
              <div className={s.phoneLineTop}>
                <SkuCell line={l} />
                {!editing && !isWaiting(l) && <span className={s.phoneOurs}><span className={s.oursBig}>{units(valueOf(l))}</span><span className={s.subSm}>{packText(l)}</span></span>}
              </div>
              {editing || isWaiting(l) ? oursCell(l) : (
                <div className={s.phoneBand}>{l.snapshot?.band && <BandPill band={l.snapshot.band} />}<span className={s.cover}>Cover {coverCell(l)}</span></div>
              )}
              {!editing && (() => { const r = runwayProps(l, valueOf(l), p.fromCode); return r ? <RunwayChart label={`Runway ${l.sku}`} startDate={new Date(p.runDay)} {...r} /> : null })()}
              <AmazonMeter line={l} value={valueOf(l)} />
            </div>
          ))}
          {reasons}
          {otherAsk}
          {!editing && (
            <div className={s.phoneMore}>
              {shownLines.length > 2 && <Button variant="secondary" touch onClick={() => setShowAll((v) => !v)}>{showAll ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />} {showAll ? COPY.fewerSkus : COPY.moreSkus(shownLines.length - 2)}</Button>}
              {focus && <Button variant="link" touch onClick={() => setWhyOpen(true)}>{COPY.whyUnits(focus.units)}</Button>}
            </div>
          )}
          {error && <p className={s.error} role="alert">{error}</p>}
        </section>
        {!observed && (
          <div className={s.stickyBar}>
            {editing ? (
              <Button variant="secondary" touch onClick={actions.cancelEdit}>Cancel</Button>
            ) : (
              <SkipMenu label={<><ChevronDown size={14} aria-hidden /> {COPY.skip}</>} items={cardSkipItems} open={skipOpen} onOpenChange={actions.skipMenu} phone />
            )}
            <Button variant="primary" touch onClick={actions.approve} heldReason={approveHeld}><Check size={14} aria-hidden /> {COPY.approvePhone(total)}</Button>
          </div>
        )}
        {!observed && !editing && (
          <div className={s.phoneEdit}><Button variant="quiet" touch onClick={actions.startEdit} heldReason={heldReason}><Pencil size={14} aria-hidden /> {COPY.edit}</Button></div>
        )}
        <Modal open={whyOpen} onClose={() => setWhyOpen(false)} title={focus ? `Why ${n(focus.units)} units · ${focus.sku}` : ''} sheet>
          {why}
        </Modal>
      </>
    )
  }

  return (
    <section className={s.card} aria-labelledby={headId} data-proposal={p.id} data-open>
      {head}
      {!observed && (
        <p className={s.info}>
          <Info size={14} aria-hidden className={s.infoIcon} />
          <span>
            {appr.lead}{' '}
            {appr.draftName && draft && <Button variant="link" inline onClick={() => actions.openDraft(draft.id)}>{appr.draftName}</Button>}{' '}
            {appr.tail}
          </span>
          <Button variant="link" inline heldReason={COPY.newDraftHeld}>{COPY.newDraftInstead}</Button>
        </p>
      )}
      <WaitNotices proposal={p} phone={false} />
      <SummaryTable
        label={`Lines of ${title}`}
        density="roomy"
        columns={['SKU', 'Band', 'Cover now → after', 'Runway (days from today)', 'Ours', 'Amazon says vs ours', '']}
        widths={['20%', '9%', '11%', '22%', editing ? '14%' : '9%', '20%', '5%']}
        align={[undefined, undefined, 'right', undefined, undefined, undefined, 'right']}
        rows={shownLines.map((l) => ({
          id: l.productId,
          cells: [
            <Button key="sku" variant="quiet" block onClick={() => setFocusSku(l.productId)} aria-pressed={focus?.productId === l.productId} aria-label={`Why ${n(valueOf(l))} units · ${l.sku}`} className={focus?.productId === l.productId ? s.skuBtnOn : s.skuBtn}>
              <SkuCell line={l} />
            </Button>,
            l.snapshot?.band ? <BandPill key="b" band={l.snapshot.band} /> : <span key="b" className={s.muted}>—</span>,
            <span key="c">{coverCell(l)}</span>,
            <span key="r" className={s.runwayCell}>{runwayRow(l)}</span>,
            <span key="o">{oursCell(l)}</span>,
            <AmazonMeter key="a" line={l} value={valueOf(l)} />,
            <span key="x">{removeMenu(l)}</span>,
          ],
        }))}
      />
      {reasons}
      {otherAsk}
      {why}
      {buttons}
      {error && <p className={s.error} role="alert">{error}</p>}
    </section>
  )
}

/** "Why N units" (Waterfall) beside the full Runway, then Show the maths (the run's stored steps). */
function WhyPanel({ line, edited, proposal, timeZone, phone }: { line: ProposalLine; edited: number | null; proposal: Proposal; timeZone: string; phone: boolean }) {
  const steps = waterfallSteps(line, edited, proposal.fromCode)
  const r = runwayProps(line, edited ?? line.units, proposal.fromCode)
  const shownUnits = edited ?? line.units
  return (
    <div className={phone ? s.whyPhone : s.why}>
      <div className={s.whyCol}>
        <p className={s.whyTitle}>Why {n(shownUnits)} units · {line.sku} <Pill tone="neutral">Waterfall</Pill></p>
        {steps ? <Waterfall label={`Why ${n(shownUnits)} units, ${line.sku}`} steps={steps} format={(v) => n(v)} good={NEED_WATERFALL_GOOD} /> : <p className={s.muted}>{COPY.noSnapshot}</p>}
        <Disclosure summary={COPY.showMaths}>
          {line.snapshot && line.snapshot.steps.length > 0 ? (
            <ol className={s.maths}>{line.snapshot.steps.map((st, i) => <li key={i}>{st}</li>)}</ol>
          ) : <p className={s.muted}>{COPY.noSnapshot}</p>}
          <p className={s.subSm}>{COPY.storedNote(whenText(proposal.createdAt, timeZone))}</p>
          {line.editReason && <p className={s.subSm}>Changed by {line.editedBy ?? 'a person'}: {line.editReason} (the run proposed {n(line.proposedUnits)}).</p>}
        </Disclosure>
      </div>
      {!phone && r && (
        <div className={s.whyCol}>
          <p className={s.whyTitle}>Runway · {line.sku} <Pill tone="neutral">Days of stock at Amazon</Pill></p>
          <RunwayChart label={`Runway ${line.sku}`} startDate={new Date(proposal.runDay)} {...r} />
        </div>
      )}
    </div>
  )
}
