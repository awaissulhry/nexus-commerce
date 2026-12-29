'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Banknote, Check, CircleAlert, Lock, MessageSquare, Undo2, type LucideIcon } from 'lucide-react'
import { Button, Spinner } from '@nexus/ui/primitives'

import { formatDateTime } from '../../i18n/format'
import { Modal, Textarea } from '../../i18n/ds-parts'
import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import type { WindowTone } from '../../window-shell/model'
import { WHY_MAX, WHY_MIN, amountText, diffText, linePicture, ownColumn, sameOf, say, takeOf, type AmountStep, type Door, type Same, type SheetCase, type SheetLine } from '../model'
import { aboveValueWords, caseNameOf, lineFullWords, takeWords } from './ReturnsGridCells'

/**
 * s4 (N28) — "The two amounts differ": the Same? pill opens it, the same window as the Prices sheet's (EqualWindow: the emerald banknote
 * head, the row's main photo, three tiles — the brand's · Same? · the factory's, the other side's with its lock — the door's line). The
 * portal takes the factory's amount here at once; the office says why (3 to 500) and accepts the brand's. An amount this side took is taken
 * back here. Under them the row's HISTORY: on the portal "By you" / "By the factory", never a name or an office's words; in the office the
 * person's name on its own side, "By the customer" on the other. Taking only fills the decision's credit (Decide's cap stays).
 */

/** What an act of a window answers: null = done (the window closes), else the refusal in words (the window stays, the typed words too). */
export type Submit = (text: string) => Promise<string | null>

export interface AmountsWindowProps {
  readonly door: Door
  readonly item: SheetCase
  readonly line: SheetLine
  readonly t: Translate
  readonly locale: Locale
  readonly history: () => Promise<readonly AmountStep[] | null>
  readonly onTake: (amount: number, why: string | null) => Promise<string | null>
  readonly onTakeBack: (why: string | null) => Promise<string | null>
  readonly onClose: () => void
}

type Steps = readonly AmountStep[] | 'reading' | 'failed'

/** This side's amount in force that took the other side's (only that one can be taken back). */
export const ownTake = (door: Door, steps: readonly AmountStep[]): AmountStep | null => steps.find((step) => step.inForce && step.takesTheOther && step.side === (door === 'portal' ? 'BRAND' : 'FACTORY')) ?? null

/** The office's reason, as it goes: trimmed, or why it is not enough yet. */
export const whyHeld = (text: string, t: Translate): string | null => (text.trim().length < WHY_MIN || text.trim().length > WHY_MAX ? t('why.short') : null)

export function AmountsWindow({ door, item, line, t, locale, history, onTake, onTakeBack, onClose }: AmountsWindowProps) {
  const [steps, setSteps] = useState<Steps>('reading')
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const money = line.money
  // The row's amounts changed (here, or by the other side): its history is read again.
  const stand = money ? `${money.brand}|${money.factory}|${money.match}` : ''
  useEffect(() => {
    let left = false
    history().then(
      (read) => !left && setSteps(read ?? 'failed'),
      () => !left && setSteps('failed'),
    )
    return () => {
      left = true
    }
    // `history` is the page's act, a new function on every drawing: the row and its amounts say when to read.
  }, [item.id, line.id, stand])

  if (money === null) return null
  const ctx = { door, t, locale }
  const portal = door === 'portal'
  const same = sameOf(money)
  const take = takeOf(door, line)
  const read = typeof steps === 'string' ? [] : steps
  const mine = same.kind === 'agreed' && line.may.amount === null ? ownTake(door, read) : null
  const asksWhy = !portal && (take !== null || mine !== null)
  const held = busy ? t('busy') : asksWhy ? whyHeld(why, t) : null
  const above = aboveValueWords(line, ctx)

  const go = async (run: () => Promise<string | null>) => {
    setBusy(true)
    setRefusal(null)
    const words = await run()
    setBusy(false)
    if (words === null) onClose()
    else setRefusal(words)
  }

  return (
    <Modal
      open
      size="md"
      icon={Banknote}
      tone="emerald"
      onClose={onClose}
      title={t(same.kind === 'differs' ? 'win.title.differs' : same.kind === 'agreed' || same.kind === 'same' ? 'win.title.agreed' : 'win.title.open')}
      footer={
        <>
          <Button asChild>
            <Link href={item.href}>
              <MessageSquare size={14} aria-hidden />
              {t(`win.ask.${door}`)}
            </Link>
          </Button>
          {take !== null ? (
            <Button variant="primary" heldReason={held} onClick={() => void go(() => onTake(take, portal ? null : why.trim()))}>
              <Check size={14} aria-hidden />
              {takeWords(ctx, line, take)}
            </Button>
          ) : mine !== null ? (
            <Button heldReason={held} onClick={() => void go(() => onTakeBack(portal ? null : why.trim()))}>
              <Undo2 size={14} aria-hidden />
              {t('win.takeBack')}
            </Button>
          ) : (
            <Button onClick={onClose}>{t('win.close')}</Button>
          )}
        </>
      }
    >
      <div className="fw-prs-win">
        <WindowHead item={item} line={line} t={t} locale={locale} />
        <div className="fw-prs-cmp">
          <AmountTile side="brand" line={line} {...ctx} />
          <SameTile same={same} {...ctx} />
          <AmountTile side="factory" line={line} {...ctx} />
        </div>
        {above && (
          <p className="fw-rgr-abovenote">
            <CircleAlert size={14} aria-hidden className="fw-rgr-above" />
            {above}
          </p>
        )}
        <p className="fw-prs-muted fw-prs-win-line">{same.kind === 'agreed' && typeof steps !== 'string' && mine === null && line.may.amount === null ? t(`win.theyTook.${door}`) : line.may.amount !== null ? say(line.may.amount, locale) : t(`win.line.${door}`)}</p>
        {asksWhy && <WhyField label={t('why.label')} hint={t(mine !== null ? 'why.takeBack' : 'why.accept')} value={why} onChange={setWhy} />}
        {refusal && (
          <p className="fw-rgr-refusal" role="alert">
            {refusal}
          </p>
        )}
        <section className="fw-rgr-history" aria-label={t('history.title')}>
          <h3 className="fw-rgr-history-title">{t('history.title')}</h3>
          {steps === 'reading' ? (
            <p className="fw-prs-loading" role="status">
              <Spinner size={14} />
              {t('history.reading')}
            </p>
          ) : steps === 'failed' ? (
            <p className="fw-prs-muted">{t('history.failed')}</p>
          ) : (
            <HistoryList door={door} steps={steps} t={t} locale={locale} />
          )}
        </section>
      </div>
    </Modal>
  )
}

/** The row in the window's head: its main photo, "Case #7 · Row 1 of 3", what it is. */
function WindowHead({ item, line, t, locale }: { item: SheetCase; line: SheetLine; t: Translate; locale: Locale }) {
  return (
    <div className="fw-prs-win-head">
      <StoreThumbnail src={linePicture(line)} alt="" size="lg" hoverPreview={false} />
      <div className="fw-prs-win-words">
        <div className="fw-prs-win-title">
          {caseNameOf(item, t)} · {t('id.row', { place: line.place, count: item.lines.length })}
        </div>
        <div className="fw-prs-muted">
          {lineFullWords(line, locale)} · {t('win.pieces', { count: line.pieces })} · {say(line.reason.words, locale)}
        </div>
      </div>
    </div>
  )
}

function AmountTile({ side, line, door, t, locale }: { side: 'brand' | 'factory'; line: SheetLine; door: Door; t: Translate; locale: Locale }) {
  const amount = line.money?.[side] ?? null
  return (
    <div className={`fw-prs-cmp-tile ${side === 'brand' ? 'is-yours' : 'is-ours'}`}>
      <div className="fw-prs-cmp-k">
        {side === ownColumn(door) ? null : <Lock size={12} aria-hidden />}
        {side === 'brand' ? t(`col.brand.${door}`) : t('col.factory')}
      </div>
      {amount === null ? <div className="fw-prs-cmp-s fw-prs-muted">{t('win.none')}</div> : <div className="fw-prs-cmp-v">{amountText(amount, line.money?.currency ?? null, locale)}</div>}
    </div>
  )
}

/** Same? in the middle: the signed difference and which side is lower, or that the two are the same / agreed, or which side has none. */
function SameTile({ same, door, t, locale }: { same: Same; door: Door; t: Translate; locale: Locale }) {
  const differs = same.kind === 'differs'
  const good = same.kind === 'same' || same.kind === 'agreed'
  return (
    <div className={`fw-prs-cmp-tile ${differs ? 'is-neq' : good ? 'fw-rgr-cmp-ok' : 'fw-rgr-cmp-open'}`}>
      <div className="fw-prs-cmp-k">{t('col.same')}</div>
      <div className={differs || good ? 'fw-prs-cmp-v' : 'fw-prs-cmp-s'}>
        {differs ? (
          t('same.differs', { diff: diffText(same.diff, locale) })
        ) : good ? (
          <>
            <Check size={16} aria-hidden /> {t(`same.${same.kind}`)}
          </>
        ) : (
          t(same.kind === 'noBrand' ? 'same.noBrand' : same.kind === 'noFactory' ? 'same.noFactory' : 'win.none')
        )}
      </div>
      {/* factory − brand: above 0 the factory's amount is the higher one, so the brand's is lower */}
      {differs && <div className="fw-prs-cmp-s">{t(same.diff > 0 ? `win.lower.${door}` : `win.higher.${door}`)}</div>}
    </div>
  )
}

/** Whose step it is. BRAND WALL: the portal reads sides only, whatever the read holds. */
const byWords = (door: Door, step: AmountStep, t: Translate): string => {
  if (door === 'portal') return t(step.side === 'BRAND' ? 'history.you' : 'history.factory')
  return step.side === 'BRAND' ? t('history.customer') : (step.person ?? t('history.factory'))
}

/** The row's amounts, newest first: whose, the amount, whether it took the other side's, when, and until when it stood. */
export function HistoryList({ door, steps, t, locale }: { door: Door; steps: readonly AmountStep[]; t: Translate; locale: Locale }) {
  if (steps.length === 0) return <p className="fw-prs-muted">{t('history.none')}</p>
  const newest = [...steps].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return (
    <ol className="fw-rgr-steps">
      {newest.map((step) => {
        // A side's own words only where that side reads them: the factory's reason never reaches the portal.
        const ours = door === 'portal' ? step.side === 'BRAND' : true
        const words = ours ? [step.note, step.withdrawnWords ? say(step.withdrawnWords, locale) : null].filter(Boolean).join(' · ') : ''
        return (
          <li key={step.id} className={step.inForce ? 'is-now' : undefined}>
            <span className="fw-rgr-step-head">
              <b>{byWords(door, step, t)}</b>
              <span className="fw-prs-num">{amountText(step.amount, step.currency, locale)}</span>
              {step.takesTheOther ? <span className="fw-prs-muted">{t(`history.took.${door}.${step.side}`)}</span> : null}
            </span>
            <span className="fw-prs-muted">
              {formatDateTime(step.at, { locale })}
              {' · '}
              {step.inForce ? t('history.inForce') : step.withdrawnAt ? t('history.until', { time: formatDateTime(step.withdrawnAt, { locale }) }) : null}
            </span>
            {words ? <span className="fw-prs-muted">{words}</span> : null}
          </li>
        )
      })}
    </ol>
  )
}

function WhyField({ label, hint, value, onChange, limit = WHY_MAX }: { label: string; hint?: string; value: string; onChange: (value: string) => void; limit?: number }) {
  return (
    <label className="fw-rgr-why">
      <span className="fw-rgr-field-k">{label}</span>
      <Textarea rows={3} honourRows limit={limit} value={value} onChange={(event) => onChange(event.target.value)} />
      {hint ? <span className="fw-prs-muted fw-rgr-why-hint">{hint}</span> : null}
    </label>
  )
}

/**
 * The small window that asks for words: the office's reason for accepting the brand's amount from the grid's ✓, "Take this row out?" (a reason
 * or none), a reason's note. The words stay typed when the server refuses, with its words under them.
 */
export interface WordsWindowProps {
  readonly icon: LucideIcon
  readonly tone: WindowTone
  readonly title: string
  readonly item: SheetCase
  readonly line: SheetLine
  /** One sentence before the field. */
  readonly body?: ReactNode
  readonly label: string
  readonly hint?: string
  readonly go: string
  readonly start?: string
  /** What the row says now of what is written here, and the same in words: somebody else may write it while the window is open. */
  readonly says?: string
  readonly theirs?: string
  /** Why the words are not enough yet; null: they are. */
  readonly heldOf: (text: string) => string | null
  readonly t: Translate
  readonly locale: Locale
  readonly onGo: Submit
  readonly onClose: () => void
}

export function WordsWindow({ icon, tone, title, item, line, body, label, hint, go, start = '', says, theirs = '', heldOf, t, locale, onGo, onClose }: WordsWindowProps) {
  const [text, setText] = useState(start)
  const [known, setKnown] = useState(says)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const submit = async () => {
    // Theirs is never written over unseen: said once, then the same press writes what stands here.
    if (says !== known) {
      setKnown(says)
      return setRefusal(t('refused.changedHere', { now: theirs, go }))
    }
    setBusy(true)
    setRefusal(null)
    const words = await onGo(text.trim())
    setBusy(false)
    if (words === null) onClose()
    else setRefusal(words)
  }
  return (
    <Modal
      open
      size="md"
      icon={icon}
      tone={tone}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t('edit.cancel')}</Button>
          <Button variant="primary" heldReason={busy ? t('busy') : heldOf(text)} onClick={() => void submit()}>
            <Check size={14} aria-hidden />
            {go}
          </Button>
        </>
      }
    >
      <div className="fw-prs-win">
        <WindowHead item={item} line={line} t={t} locale={locale} />
        {body ? <p className="fw-prs-win-line">{body}</p> : null}
        <WhyField label={label} hint={hint} value={text} onChange={setText} />
        {refusal && (
          <p className="fw-rgr-refusal" role="alert">
            {refusal}
          </p>
        )}
      </div>
    </Modal>
  )
}
