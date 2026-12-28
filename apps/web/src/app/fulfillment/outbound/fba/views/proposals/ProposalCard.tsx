'use client'

/**
 * The parts of one proposal in the Proposals table (look/TABLE-RULES.md F7, F8; boards F01FbaAutoHome, F05FbaDraftReview
 * and their phone boards; spec P2 §B2): a line's numbers (cover now → after, the runway, Ours, Amazon says vs ours), the
 * skip menus, the band under an open card (what Approve does, who waits, Edit quantities) and a line's own band (why a
 * number was changed, "Why N units"). `ProposalTable.tsx` puts them in rows; the view owns the reads, writes and edits.
 */
import { useState, type ReactNode } from 'react'
import { Clock, FilePlus, History, Info, Pencil, RotateCcw } from 'lucide-react'

import { RunwayChart } from '@/design-system/charts/runway'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, Disclosure, Menu, type MenuItemDef } from '@/design-system/components'
import { Button, Input, NumberStepper, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { NEED_WATERFALL_GOOD } from '../fbaWaterfall'
import { supplyStoryHref } from '../skus/skusModel'

import {
  COPY, amazonWords, approveLine, bandPill, capPill, coverText, editStep, isWaiting, packText, runwayProps, waitNotice, waitOursWords,
  waitingLines, waitsWords, waterfallSteps, whenText,
  type LineEdit, type OpenDraft, type Proposal, type ProposalLine,
} from './proposalsModel'
import s from './proposals.module.css'

const n = (v: number) => Math.round(v).toLocaleString('en-GB')

export function BandPill({ band }: { band: Proposal['worstBand'] }) {
  if (!band) return null
  const pill = bandPill(band)
  return <Pill tone={pill.tone} dot>{pill.words}</Pill>
}

/** The card's sub line and, when a SKU waits, "1 SKU waits for own stock" (amber). */
export function Subline({ text, proposal }: { text: string; proposal: Proposal }) {
  const waits = waitsWords(proposal)
  return <span>{text}{waits && <> · <span className={s.waits}>{waits}</span></>}</span>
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

/** `inRow`: a table row has no room for the mark's own words; the words under the bar name it. */
export function AmazonMeter({ line, value, inRow }: { line: ProposalLine; value: number; inRow?: boolean }) {
  const w = amazonWords(line, value, new Date())
  const max = Math.max(value, w.says ?? 0, 1) * 1.25
  return (
    <StageBar
      variant="meter"
      size="sm"
      label={`Amazon says vs ours, ${line.sku}`}
      max={max}
      segments={[{ id: 'ours', label: value !== line.proposedUnits ? 'You' : 'Ours', value, tone: 'cat-1' }]}
      markers={w.says != null ? [{ at: w.says, label: inRow ? '' : 'Amazon says' }] : []}
      words={<span className={w.stale ? s.muted : undefined} title={w.text}>{w.short}</span>}
      wordsText={w.text}
    />
  )
}

export function SkipMenu({ label, items, open, onOpenChange, phone, ariaLabel, icon }: {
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

/** The reason items of a skip menu (the card's, one line's, or of the ticks). "Other…" asks for words in the card; the snooze
 *  asks in a window of its own (`skus` = how many SKUs it takes). */
export function skipItems(onReason: (reason: string) => void, onOther: () => void, snooze: { skus: number; ask: () => void }): MenuItemDef[] {
  return [
    ...COPY.skipReasons.map((r) => ({ id: r, label: r, onSelect: () => onReason(r) })),
    { id: 'other', label: COPY.other, onSelect: onOther },
    ...(snooze.skus > 0 ? [{ id: 'sep', separator: true }, { id: 'snooze', label: COPY.snooze(snooze.skus), description: snooze.skus === 1 ? COPY.snoozeWhyOne : COPY.snoozeWhy, onSelect: snooze.ask }] : []),
  ]
}

export function CoverCell({ line, value }: { line: ProposalLine; value: number }) {
  const c = coverText(line.snapshot, value)
  return <span className={s.cover}>{c.now}{c.after && <> → <b>{c.after}</b></>}</span>
}

export function RunwayCell({ line, value, proposal, phone }: { line: ProposalLine; value: number; proposal: Proposal; phone: boolean }) {
  const r = runwayProps(line, value, proposal.fromCode)
  if (!r) return phone ? null : <span className={s.muted}>—</span>
  return phone
    ? <RunwayChart label={`Runway ${line.sku}`} startDate={new Date(proposal.runDay)} {...r} />
    : <span className={s.runwayCell}><RunwayChart size="row" label={`Runway ${line.sku}`} {...r} /></span>
}

/** Ours: the units and their pack; while editing a number field; a waiting line says what it waits for. */
export function OursCell({ line, value, onUnits }: { line: ProposalLine; value: number; onUnits: ((units: number) => void) | null }) {
  const pill = capPill(line)
  if (onUnits && !isWaiting(line)) {
    return (
      <NumberStepper
        value={value}
        min={0}
        step={editStep(line)}
        onChange={onUnits}
        suffix="u"
        size="sm"
        aria-label={`Units of ${line.sku}`}
        decrementLabel={`Fewer units of ${line.sku}`}
        incrementLabel={`More units of ${line.sku}`}
      />
    )
  }
  const pack = isWaiting(line) ? null : packText(line)
  return (
    <span className={s.ours}>
      <span className={s.oursN}>{isWaiting(line) ? waitOursWords(line) : n(value)}{pack && <span className={s.subSm}> {pack}</span>}</span>
      {pill && <Pill tone="warning" title={pill.title}>{pill.label}</Pill>}
    </span>
  )
}

/** "Other…": a few words, then Skip. Enter skips, Esc goes back. */
export function OtherReason({ question, heldReason, onSkip, onCancel }: {
  question: string; heldReason: string | null; onSkip: (reason: string) => void; onCancel: () => void
}) {
  const [text, setText] = useState('')
  const words = text.trim()
  return (
    <div className={s.reasonRow}>
      <span className={s.reasonQ}>{question}</span>
      <span className={s.otherInput}>
        <Input
          value={text}
          autoFocus
          onChange={(ev) => setText(ev.target.value)}
          placeholder={COPY.otherAsk}
          aria-label={COPY.otherAsk}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' && words && !heldReason) onSkip(words)
            if (ev.key === 'Escape') { ev.stopPropagation(); onCancel() }
          }}
        />
      </span>
      <Button variant="secondary" size="sm" heldReason={words ? heldReason : 'Say why first'} onClick={() => onSkip(words)}>{COPY.skip}</Button>
      <Button variant="quiet" size="sm" onClick={onCancel}>Cancel</Button>
    </div>
  )
}

export interface CardBandProps {
  proposal: Proposal
  draft: OpenDraft | null
  phone: boolean
  heldReason: string | null
  editing: boolean
  onEdit: () => void
  onCancelEdit: () => void
  onOpenDraft: (planId: string) => void
  /** Approve, but into a new draft beside the open one; `newDraftHeld` = why Approve is held now. */
  onNewDraft: () => void
  newDraftHeld: string | null
  /** "Other…" of the card's own Skip. */
  other: ReactNode
}

/** Under an open card, over its lines: what Approve does, Edit quantities, whose send waits. */
export function CardBand({ proposal: p, draft, phone, heldReason, editing, onEdit, onCancelEdit, onOpenDraft, onNewDraft, newDraftHeld, other }: CardBandProps) {
  if (p.status === 'OBSERVED') return <div className={s.band}><p className={s.info}>{COPY.observedHeld}</p></div>
  const appr = approveLine(p, draft)
  return (
    <div className={s.band}>
      <div className={s.bandRow}>
        <p className={s.info}>
          <Info size={14} aria-hidden className={s.infoIcon} />
          <span>
            {appr.lead}{' '}
            {appr.draftName && draft && <Button variant="link" inline onClick={() => onOpenDraft(draft.id)}>{appr.draftName}</Button>}{' '}
            {appr.tail}
          </span>
        </p>
        <span className={s.actions}>
          {editing ? (
            <>
              <Button variant="quiet" size="sm" touch={phone} onClick={onCancelEdit}>{COPY.cancelEdits}</Button>
              <Button variant="secondary" size="sm" touch={phone} onClick={onEdit}><RotateCcw size={14} aria-hidden /> {COPY.resetOurs}</Button>
            </>
          ) : <Button variant="secondary" size="sm" touch={phone} onClick={onEdit} heldReason={heldReason}><Pencil size={14} aria-hidden /> {COPY.edit}</Button>}
          {/* Only beside an open draft: with none, Approve makes a new one by itself, and the line says so. */}
          {draft && <Button variant="secondary" size="sm" touch={phone} heldReason={newDraftHeld} title={COPY.newDraftTitle(draft.name)} onClick={onNewDraft}><FilePlus size={14} aria-hidden /> {COPY.newDraftInstead}</Button>}
        </span>
      </div>
      <WaitNotices proposal={p} phone={phone} />
      {other}
    </div>
  )
}

export interface LineBandProps {
  proposal: Proposal
  line: ProposalLine
  /** A person's number for this line, when it differs from the card's: ask why. */
  changed: { units: number; edit: LineEdit } | null
  onEdit: (change: Partial<LineEdit>) => void
  why: boolean
  edited: number | null
  timeZone: string
  phone: boolean
  other: ReactNode
}

/** Under one line: why its number was changed, "say why" of its skip, and its Why. */
export function LineBand({ proposal, line, changed, onEdit, why, edited, timeZone, phone, other }: LineBandProps) {
  return (
    <div className={s.band}>
      {changed && (
        <div className={s.reasonRow} role="group" aria-label={`${COPY.whyEdit(changed.units, line.units)} ${line.sku}`}>
          <span className={s.reasonQ}>{COPY.whyEdit(changed.units, line.units)}</span>
          {COPY.editReasons.map((r) => (
            <Pill key={r} tone="info" onClick={() => onEdit({ chip: r })} pressed={changed.edit.chip === r}>{r}</Pill>
          ))}
          {changed.edit.chip === 'Other' && (
            <span className={s.otherInput}>
              <Input value={changed.edit.other} onChange={(ev) => onEdit({ other: ev.target.value })} placeholder={COPY.otherAsk} aria-label={`Why ${line.sku}`} />
            </span>
          )}
        </div>
      )}
      {other}
      {why && <WhyPanel line={line} edited={edited} proposal={proposal} timeZone={timeZone} phone={phone} />}
    </div>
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
        <p className={s.whyTitle}>Why {n(shownUnits)} {shownUnits === 1 ? 'unit' : 'units'} · {line.sku} <Pill tone="neutral">Waterfall</Pill></p>
        {steps ? <Waterfall label={`Why ${n(shownUnits)} ${shownUnits === 1 ? 'unit' : 'units'}, ${line.sku}`} steps={steps} format={(v) => n(v)} good={NEED_WATERFALL_GOOD} /> : <p className={s.muted}>{COPY.noSnapshot}</p>}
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
