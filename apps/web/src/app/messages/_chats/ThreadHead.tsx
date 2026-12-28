'use client'

/** The head of the open chat: who, where, which language, what time it is there, the clock; who answers, snooze, the channel's own page, and "Copy chat for AI". */
import type { ReactNode } from 'react'
import { AlarmClock, ChevronLeft, ExternalLink, PanelRightOpen, ShoppingBag } from 'lucide-react'
import type { ComposerState, PersonView, ThreadHead as Thread } from '@nexus/shared/messages'
import { Listbox, Menu, type MenuItemDef } from '@/design-system/components'
import { Button, Skeleton, ToolbarButton } from '@/design-system/primitives'
import { languageLine } from '../_lib/chatModel'
import { headClock } from '../_lib/listModel'
import { clockAt, momentWords, snoozeChoices } from '../_lib/timeWords'
import { ChannelMark } from '../_parts/ChannelMark'
import s from './chats.module.css'

type Known = Pick<Thread, 'buyer' | 'channel' | 'market'>

export interface ThreadHeadProps {
  /** What the list knows already, until the chat itself is read. */
  known: Known | null
  thread: Thread | null
  open: ComposerState['open']
  now: Date
  redBeforeHours: number | null
  me: { id: string; name: string } | null
  /** The people of the business who may answer. */
  team: readonly PersonView[]
  /** Why nothing can be changed here; null = it can. */
  held: string | null
  narrow: boolean
  onBack: () => void
  onShowOrder: (() => void) | null
  onAssign: (userId: string | null) => void
  onSnooze: (until: string | null) => void
  snoozeOpen: boolean
  onSnoozeOpen: (open: boolean) => void
  copyButton: ReactNode
  children?: ReactNode
}

/** The snooze menu's items, also for the phone's tools. */
export function snoozeItems(now: Date, snoozedUntil: string | null, held: string | null, onSnooze: (until: string | null) => void): MenuItemDef[] {
  const asleep = !!snoozedUntil && new Date(snoozedUntil) > now
  return [
    ...(asleep ? [{ id: 'wake', label: 'Bring it back now', description: `Snoozed until ${momentWords(snoozedUntil!, now)}`, disabled: !!held, onSelect: () => onSnooze(null) }] : []),
    { id: 'head', heading: true, label: 'Come back later' },
    ...snoozeChoices(now).map((choice) => ({ id: choice.id, label: choice.label, disabled: !!held, description: held ?? undefined, onSelect: () => onSnooze(choice.until.toISOString()) })),
  ]
}

export function ThreadHead({ known, thread, open, now, redBeforeHours, me, team, held, narrow, onBack, onShowOrder, onAssign, onSnooze, snoozeOpen, onSnoozeOpen, copyButton, children }: ThreadHeadProps) {
  const who = thread ?? known
  const clock = thread ? headClock(thread, now, redBeforeHours) : null
  const there = thread?.place ? `${clockAt(now, thread.place.timeZone)} in ${thread.place.words}` : null
  const assigned = thread?.assignedTo ?? null
  const people = [
    ...(me ? [{ value: me.id, label: 'For: you' }] : []),
    ...team.filter((person) => person.id !== me?.id).map((person) => ({ value: person.id, label: `For: ${person.name}` })),
    // Somebody who left the team still stands on their old chats.
    ...(assigned && assigned.id !== me?.id && !team.some((person) => person.id === assigned.id) ? [{ value: assigned.id, label: `For: ${assigned.name}` }] : []),
    { value: '', label: 'For: nobody' },
  ]
  return (
    <header className={narrow ? s.chatHead : `${s.chatHead} ${s.wide}`}>
      {narrow && <span className={s.hit}><ToolbarButton icon={<ChevronLeft size={20} />} label="Back to the chats" onClick={onBack} /></span>}
      <div className={s.who}>
        <div className={s.whoTop}>{who ? <><h2 className={s.buyer} title={who.buyer}>{who.buyer}</h2><ChannelMark channel={who.channel} market={who.market} /></> : <Skeleton width={140} height={16} />}</div>
        <div className={s.whoSub}>
          {thread ? (
            <>
              <span className={s.language} title={[languageLine(thread), there].filter(Boolean).join(' · ')}>{languageLine(thread)}</span>
              {!narrow && there && <span className={s.place}>{there}</span>}
              {clock && <span className={s.answerBy} data-tone={clock.tone}>{clock.words}</span>}
            </>
          ) : <Skeleton width={180} height={11} />}
        </div>
      </div>
      <span className={s.grow} />
      {!narrow && thread && (
        <>
          <Listbox size="sm" ariaLabel="Who answers" value={assigned?.id ?? ''} onChange={(id) => onAssign(id || null)} disabled={!!held} width={118} options={people} />
          <Menu
            label={<AlarmClock size={15} aria-hidden />} align="right" open={snoozeOpen} onOpenChange={onSnoozeOpen}
            triggerProps={{ className: 'nds-btn sm icon', 'aria-label': 'Snooze: come back later', title: 'Snooze: come back later (S)' }} items={snoozeItems(now, thread.snoozedUntil, held, onSnooze)}
          />
          {open && <Button size="sm" className="icon" asChild><a href={open.url} target="_blank" rel="noopener noreferrer" aria-label={`${open.words}, in a new tab`} title={open.words}><ExternalLink size={15} aria-hidden /></a></Button>}
        </>
      )}
      {!narrow && copyButton}
      {onShowOrder && (narrow ? <span className={s.hit}><ToolbarButton variant="boxed" icon={<ShoppingBag size={18} />} label="Show the order" tooltipAlign="end" onClick={onShowOrder} /></span> : <ToolbarButton variant="boxed" icon={<PanelRightOpen size={15} />} label="Show the order" tooltipAlign="end" onClick={onShowOrder} />)}
      {children}
    </header>
  )
}
