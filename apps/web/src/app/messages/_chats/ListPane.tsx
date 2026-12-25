'use client'

/**
 * The left column: the views, the search, the channel, the list (most urgent first), the bar for many chats at once, and
 * the numbers of the week. The page owns the address and the presses; this draws them.
 */
import { useMemo, type Ref } from 'react'
import { CheckCheck, Inbox, MoreHorizontal, RotateCw, Search, TriangleAlert, X } from 'lucide-react'
import type { SourceView, ThreadChange, ThreadCounts, ThreadRow, ThreadSort, ThreadView } from '@nexus/shared/messages'
import { EmptyState, Listbox, Menu } from '@/design-system/components'
import { GridKeyHint } from '@/design-system/grid'
import { Button, Checkbox, FilterChip, Input, SegmentedControl, Tag, ToolbarButton } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'
import Link from '@/lib/workspaces/Link'
import { moreWords } from '../_lib/api'
import { KEY_HINTS } from '../_lib/keys'
import { emptyWords, footWords, howMany, mainView, placeOptions, rowClock, rowName, secondLine, VIEW_TITLES, type MainView } from '../_lib/listModel'
import { messagesHref } from '../_lib/messagesRoutes'
import { sortOf, type ChatsAddress } from '../_lib/params'
import { clockAt, snoozeChoices } from '../_lib/timeWords'
import { useRoom } from '../_lib/useRoom'
import type { Threads } from '../_lib/useThreads'
import { ChannelMark } from '../_parts/ChannelMark'
import { ChatList, type ChatListRow } from '../_parts/ChatList'
import s from './listPane.module.css'

const TABS: { id: MainView; label: string }[] = [{ id: 'answer', label: 'To answer' }, { id: 'waiting', label: 'Waiting' }, { id: 'drafts', label: 'Drafts' }, { id: 'done', label: 'Done' }, { id: 'all', label: 'All' }]
const SORTS: { value: ThreadSort; label: string }[] = [{ value: 'urgent', label: 'Most urgent first' }, { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }]

export type BulkAct = ThreadChange | { change: 'delete' } | { change: 'restore' } | { change: 'erase' }

export interface ListPaneProps {
  at: ChatsAddress
  threads: Threads
  sources: readonly SourceView[]
  sourcesKnown: boolean
  now: Date
  redBeforeHours: number | null
  current: string | null
  hrefOf: (id: string) => string
  /** What stands in the search box (the address follows a moment later). */
  search: string
  onSearch: (q: string) => void
  searchRef: Ref<HTMLInputElement>
  onAt: (change: Partial<ChatsAddress>) => void
  onOpen: (id: string) => void
  onNear: (id: string) => void
  ticked: readonly string[]
  onTick: (id: string, shift: boolean) => void
  onTickAll: (ids: string[]) => void
  onBulk: (act: BulkAct) => void
  me: string | null
  canChange: boolean
  canDelete: boolean
}

export function ListPane(props: ListPaneProps) {
  const { at, threads, sources, sourcesKnown, now, redBeforeHours, current, hrefOf, search, onSearch, searchRef, onAt, onOpen, onNear, ticked, onTick, onTickAll, onBulk, me, canChange, canDelete } = props
  const { rows, counts, loading, error } = threads
  const view = mainView(at.view)
  usePageKeys(KEY_HINTS)
  // The bar of the ticked chats stays one line: in a narrow list "Nothing to do" stands in its … menu.
  const { ref: room, roomy } = useRoom(390)
  const filtered = !!at.q.trim() || !!at.place
  const places = useMemo(() => placeOptions(sources, rows), [sources, rows])
  const drawn = useMemo<ChatListRow[]>(() => rows.map((row: ThreadRow) => {
    const clock = rowClock(row, at.view, now, redBeforeHours)
    return {
      id: row.id, href: hrefOf(row.id), title: row.buyer, words: row.words, second: secondLine(row), secondIsEnglish: !!row.wordsEn, image: row.image, unread: row.unread > 0, clock, name: rowName(row, clock),
      marks: <><ChannelMark channel={row.channel} market={row.market} />{row.tag && <Tag tone={row.tag.tone} truncate title={row.tag.words}>{row.tag.words}</Tag>}{row.hasDraft && at.view !== 'drafts' && <Tag tone="neutral">Draft</Tag>}</>,
    }
  }), [rows, at.view, now, redBeforeHours, hrefOf])
  const empty = emptyWords(at.view, filtered, counts, sourcesKnown && !sources.some((source) => source.lastReadAt || source.lastInAt))
  const all = rows.length > 0 && rows.every((row) => ticked.includes(row.id))
  const held = canChange ? null : 'You can read. Ask an owner for the right to change chats.'
  const total = counts?.[at.view] ?? rows.length

  return (
    <div ref={room} className={s.col}>
      <div className={s.top}>
        <SegmentedControl
          size="sm" ariaLabel="Which chats" value={view} onChange={(v) => onAt({ view: v as ThreadView, sort: null })} className={s.views}
          options={TABS.map((tab) => ({ value: tab.id, title: VIEW_TITLES[tab.id], label: <Label tab={tab} counts={counts} /> }))}
        />
        <div className={s.find}>
          <Input
            ref={searchRef} size="sm" leadingIcon={<Search size={14} />} placeholder="Name, order, word" aria-label="Search chats" value={search} fieldClassName={s.search}
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') { if (search) onSearch(''); else event.currentTarget.blur() } if (event.key === 'Enter' && rows[0]) onOpen(rows[0].id) }}
            trailing={search ? <ToolbarButton icon={<X size={13} />} label="Clear the search" size="sm" onClick={() => onSearch('')} /> : undefined}
          />
          <Listbox size="sm" ariaLabel="Channel" value={at.place ?? ''} onChange={(place) => onAt({ place: place || null })} width={130} options={[{ value: '', label: 'All channels' }, ...places]} />
        </div>
      </div>

      {ticked.length > 0 ? (
        <div className={s.bar} data-bulk="" role="region" aria-label="Do it for the ticked chats">
          <Checkbox checked={all} onChange={() => onTickAll(all ? [] : rows.map((row) => row.id))} aria-label={all ? 'Untick all' : 'Tick all'} />
          <b aria-live="polite" aria-label={`${ticked.length} ticked`}>{ticked.length}</b>
          <span className={s.grow} />
          {at.view === 'deleted' ? (
            <>
              <Button size="xs" heldReason={canDelete ? null : 'Only an owner or a manager may do this.'} onClick={() => onBulk({ change: 'restore' })}>Bring back</Button>
              <Button size="xs" variant="danger-outline" heldReason={canDelete ? null : 'Only an owner or a manager may do this.'} onClick={() => onBulk({ change: 'erase' })}>Delete for good…</Button>
            </>
          ) : (
            <>
              {roomy && <Button size="xs" heldReason={held} onClick={() => onBulk({ change: 'nothing' })}>Nothing to do</Button>}
              <Button size="xs" heldReason={held} onClick={() => onBulk({ change: 'done' })}>Done</Button>
              <Menu
                label="Snooze" align="right" triggerProps={{ className: 'nds-btn xs' }}
                items={snoozeChoices(now).map((choice) => ({ id: choice.id, label: choice.label, disabled: !!held, description: held ?? undefined, onSelect: () => onBulk({ change: 'snooze' as const, until: choice.until.toISOString() }) }))}
              />
              <Menu
                label={<MoreHorizontal size={14} aria-hidden />} align="right" triggerProps={{ className: 'nds-btn xs icon', 'aria-label': 'More for the ticked chats' }}
                items={[
                  ...(roomy ? [] : [{ id: 'nothing', label: 'Nothing to do', disabled: !!held, onSelect: () => onBulk({ change: 'nothing' as const }) }]),
                  { id: 'h2', heading: true, label: 'Who answers' },
                  { id: 'me', label: 'For me', disabled: !!held || !me, onSelect: () => onBulk({ change: 'assign', userId: me }) },
                  { id: 'nobody', label: 'For nobody', disabled: !!held, onSelect: () => onBulk({ change: 'assign', userId: null }) },
                  { id: 'h3', heading: true, label: 'More' },
                  { id: 'open', label: 'Open again', disabled: !!held, onSelect: () => onBulk({ change: 'open' }) },
                  { id: 'read', label: 'Mark as read', disabled: !!held, onSelect: () => onBulk({ change: 'read' }) },
                  { id: 'unread', label: 'Mark as new', disabled: !!held, onSelect: () => onBulk({ change: 'unread' }) },
                  { id: 'delete', label: 'Delete', tone: 'danger', disabled: !canDelete, description: canDelete ? undefined : 'Only an owner or a manager may do this.', onSelect: () => onBulk({ change: 'delete' }) },
                ]}
              />
            </>
          )}
          <ToolbarButton icon={<X size={14} />} label="Untick all" size="sm" tooltipAlign="end" onClick={() => onTickAll([])} />
        </div>
      ) : (
        <div className={s.bar}>
          <Checkbox checked={false} disabled={rows.length === 0} onChange={() => onTickAll(rows.map((row) => row.id))} aria-label="Tick all" />
          <span>{loading ? 'Reading…' : howMany(filtered ? rows.length : total)}{filtered && threads.hasMore ? '+' : ''}</span>
          <span className={s.grow} />
          <Listbox size="xs" ariaLabel="Order of the list" value={sortOf(at)} onChange={(sort) => onAt({ sort: sort as ThreadSort })} width={142} options={SORTS} />
        </div>
      )}
      {view === 'all' && (
        <div className={s.inside} role="group" aria-label="Which of all chats">
          <FilterChip pressed={at.view === 'all'} onClick={() => onAt({ view: 'all' })}>From buyers</FilterChip>
          <FilterChip pressed={at.view === 'notices'} count={counts?.notices} onClick={() => onAt({ view: 'notices' })}>Not from buyers</FilterChip>
          <FilterChip pressed={at.view === 'deleted'} count={counts?.deleted} onClick={() => onAt({ view: 'deleted' })}>Deleted</FilterChip>
        </div>
      )}
      {error && (
        <div className={s.error} role="alert">
          <TriangleAlert size={14} aria-hidden />
          <span>Messages could not be read.{moreWords(error)}{threads.readAt ? ` Last read ${clockAt(threads.readAt)}.` : ''}</span>
          <Button size="xs" onClick={() => void threads.refresh()}><RotateCw size={12} aria-hidden />Try again</Button>
        </div>
      )}
      <ChatList
        label={`${TABS.find((tab) => tab.id === view)?.label ?? 'Chats'}: chats`} rows={drawn} current={current} onOpen={onOpen} onNear={onNear} ticked={ticked} onTick={onTick} loading={loading}
        onEnd={threads.hasMore ? () => void threads.more() : undefined}
        empty={error ? null : (
          <EmptyState
            icon={!filtered && at.view === 'answer' && !empty.connect ? <CheckCheck size={22} /> : <Inbox size={22} />} title={empty.title} description={empty.words}
            action={empty.clear ? <Button size="sm" onClick={() => { onSearch(''); onAt({ q: '', place: null }) }}>Clear the search</Button> : empty.connect ? <Button size="sm" asChild><Link href={messagesHref('settings')}>Open Settings</Link></Button> : undefined}
          />
        )}
      />
      <div className={s.foot}>
        <span>{loading ? '' : footWords(at.view, threads.week, rows.length, filtered ? rows.length : total)}</span>
        <GridKeyHint placement="sheet" hints={KEY_HINTS} />
      </div>
    </div>
  )
}

function Label({ tab, counts }: { tab: { id: MainView; label: string }; counts: ThreadCounts | null }) {
  const count = tab.id === 'done' || tab.id === 'all' ? null : counts?.[tab.id]
  return <span className={s.viewLabel}>{tab.label}{count != null && count > 0 && <b data-hot={tab.id === 'answer' ? '' : undefined}>{count > 99 ? '99+' : count}</b>}</span>
}
