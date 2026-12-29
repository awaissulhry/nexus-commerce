'use client'

import { Folder, FolderKanban, Info, Lock, LockOpen, MoreVertical, Search } from 'lucide-react'
import Link from 'next/link'
import { useId, useState } from 'react'
import { DetailPopover, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Tooltip } from '@nexus/ui/primitives'
import { formatDate, formatTime } from '../../../i18n/format'
import { useLocale, useT } from '../../../i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { drawnRows, HEAD_KEYS, headLine, inProjectWords, menuRows, panelViews, waitingWords, type DockWidth, type HeadDoor, type HeadModel, type ThreadView } from '../model'
import { HeadTitleProvider } from './HeadPick' // tw- fx2 (G-21): the pick's title is this thread's record label
import { useHeadPick } from './HeadPick'
// B-TH-288: "Search in the thread".
import { ThreadSearch, type ThreadSearchActions } from './ThreadSearch'
// owr-s1-4 (4.2): in the chat panel the head joins the panel's head as ONE row; the pick's rows become a "Chat of" group in the ⋮.
import { usePanelPlace, usePickRows, withPickRows } from '../panel-place'
import { PanelHead, PanelKeyRows } from './PanelHead'
import { KeyText } from '../../../keys/keys'
import '../head.css'

export const HEAD_NS = 'record-thread-head'

export interface HeadActions {
  /** An R-ACT door: the container opens the EXISTING dialog of record-panels (TaskNewDialog, AskDialog, InviteDialog, the Followers popover, RemindMeDialog) or follows / mutes. */
  onDoor?: (door: HeadDoor) => void
  onView?: (view: ThreadView) => void
  /** A width, 'hide' (⌘J) or 'reset' (back to 40 %). */
  onWidth?: (width: DockWidth | 'hide' | 'reset') => void
  /** "Close thread…": the container opens "Close thread?" (popups/Confirms). */
  onCloseThread?: () => void
  onReopen?: () => void
  /** B-TH-229: "Change owner…" — the container opens the picker of the office people who read the thread. */
  onOwner?: () => void
  // ---- B-TH-288: "Mark done" (true) / "Open again" (false); "Search in the thread" opened or closed, and its field's actions.
  onDone?: (done: boolean) => void
  onSearch?: (open: boolean) => void
  search?: ThreadSearchActions
  // ---- end B-TH-288
  /** tw- W2.1: the Files icon — the record's Files window (or, on the order, its Files tab). */
  onFiles?: () => void
}

/**
 * The thread's Head (B-TH-209, T1; tw- W2.1 THE THREAD REBUILD, 10-design §8; P0-B1, P0-B4, P8, P12): ONE row of two lines — the title
 * (the record, or the dock's pick: ONE menu, one label per thread) with ONE line under it (closed · done · the View with Show all ·
 * offline · who answers next, how long, the owner; "In project: …") — and at the right only Files (its count) · Search · ⓘ (the keys,
 * the ONE place for key hints) · ⋮ (every other tool, in one order, the counts said on their rows, held rows with why: R-ACT). Every
 * control stays inside a 433 px dock. Draws one view model, fetches nothing; the container (B-TH-300) loads it and opens the dialogs.
 */
export function RecordThreadHead({ model, actions }: { model: HeadModel; actions?: HeadActions }) {
  return (
    <WithMessages namespaces={[HEAD_NS, 'record-thread-card' /* tw- W2.4: a search hit's writer */]}>
      <Head model={model} actions={actions} />
    </WithMessages>
  )
}

/** tw- W2.1: the Files icon with its count ("Files (4)" for a screen reader); the same part wherever a head shows files. */
export function HeadFiles({ count, onFiles }: { count: number; onFiles?: (() => void) | undefined }) {
  return (
    <WithMessages namespaces={[HEAD_NS]}>
      <FilesButton count={count} onFiles={onFiles} />
    </WithMessages>
  )
}

function FilesButton({ count, onFiles }: { count: number; onFiles?: (() => void) | undefined }) {
  const t = useT(HEAD_NS)
  return (
    <Button size="sm" variant="quiet" className="fw-rth-files" aria-label={t('files.label', { count })} onClick={() => onFiles?.()}>
      <Folder size={18} aria-hidden />
      {count > 0 && <span className="fw-rth-files-n">{count > 99 ? '99+' : count}</span>}
    </Button>
  )
}

function Head({ model, actions }: { model: HeadModel; actions?: HeadActions | undefined }) {
  const t = useT(HEAD_NS)
  const locale = useLocale()
  const pick = useHeadPick()
  const panelPlace = usePanelPlace() // owr-s1-4: drawn inside the chat panel
  // owr-s1-28: in the panel the ⋮ offers no "Changes" (panelViews; prototype chat.js:123) — with only All left, no Show rows at all.
  const chatDoor = panelPlace !== null && model.chatDoor !== undefined // session 5 N23: the close / open again stands in the head
  const rowsModel = panelPlace ? { ...model, views: panelViews(model.views), ...(chatDoor ? { canManage: false } : {}) } : model
  const place = { locale, ...(model.timeZone ? { timeZone: model.timeZone } : {}) }
  const compact = model.compact ?? false
  const role = model.party?.role ?? 'customer'
  const words = (row: { key: string; params?: Readonly<Record<string, string | number>> }) => t(row.key, dated(row.params, place))
  const viewWord = (view: ThreadView) => (view === 'shared' ? t(`view.shared.${role}`) : t(`view.${view}`))

  // ── the ⋮: ONE order (model.menuRows), the counts on their rows, held rows with why (R-ACT), no other line under a row ──
  const items: MenuItemDef[] = []
  let group: string | null = null
  for (const row of drawnRows(menuRows(rowsModel))) { // tw- fx2 (G-4, G-5): only the rows the reader may use
    const next = row.kind === 'view' ? 'views' : row.kind === 'width' ? 'width' : row.kind === 'close' || row.kind === 'reopen' ? 'end' : 'doors'
    if (group !== null && group !== next) items.push({ id: `sep-${next}`, separator: true })
    if (group !== next && next === 'views') items.push({ id: 'views-heading', heading: true, label: t('view.label') })
    if (group !== next && next === 'width') items.push({ id: 'width-heading', heading: true, label: t('width.title') })
    group = next
    if (row.kind === 'view') items.push({ id: `view-${row.view}`, label: viewWord(row.view), checked: row.checked, onSelect: () => actions?.onView?.(row.view) })
    else if (row.kind === 'done') items.push({ id: 'done', label: t(row.done ? 'act.openAgain' : 'act.done'), disabled: row.held !== null, ...(row.held ? { description: words(row.held) } : {}), onSelect: () => actions?.onDone?.(!row.done) })
    else if (row.kind === 'door') items.push({ id: row.door, label: row.count ? `${words(row.label)} · ${words(row.count)}` : words(row.label), disabled: row.held !== null, ...(row.held ? { description: words(row.held) } : {}), onSelect: () => actions?.onDoor?.(row.door) })
    else if (row.kind === 'owner') items.push({ id: 'owner', label: t('owner.change'), disabled: row.held !== null, ...(row.held ? { description: words(row.held) } : {}), onSelect: () => actions?.onOwner?.() })
    else if (row.kind === 'width') items.push({ id: `width-${row.width}`, label: t(`width.${row.width}`), ...(row.width === 'hide' || row.width === 'reset' ? {} : { checked: row.checked }), onSelect: () => actions?.onWidth?.(row.width) })
    else if (row.kind === 'close') items.push({ id: 'close', label: t('act.close'), tone: 'danger', onSelect: () => actions?.onCloseThread?.() })
    else items.push({ id: 'reopen', label: t('act.reopen'), onSelect: () => actions?.onReopen?.() })
  }

  // ---- owr-s1-4 (4.2): in the chat panel — ONE row with the panel's head; the pick's rows a "Chat of" group at the top of the ⋮; the
  // line replaces the sub only while it says closed, done, offline or a View (who answers next and the owner stay in the ⋮).
  // owr-s1-13 (look r8; prototype chat.js `chatConversation` :121-124): the design's head is back · picture + title + sub · Search · Open
  // the order · close — no Files, no ⓘ. Files and the keys (the head's and the panel's) are rows of the ⋮ at every width, so the title
  // keeps its room. Kept, why: the ⋮ itself carries the dock's doors (the pick, Mark done, the doors, the Views, Close thread).
  const pickRows = usePickRows()
  const [keysOpen, setKeysOpen] = useState(false)
  if (panelPlace && !model.search?.open) {
    const moved: MenuItemDef[] = [
      ...(model.files ? [{ id: 'files', label: t('files.label', { count: model.files.count }), icon: <Folder size={15} aria-hidden />, onSelect: () => actions?.onFiles?.() }] : []),
      { id: 'keys', label: t('keys.title'), icon: <Info size={15} aria-hidden />, onSelect: () => setKeysOpen((open) => !open) },
      ...(items.length > 0 ? [{ id: 'sep-moved', separator: true }] : []),
    ]
    const opens = model.chatDoor === 'open'
    const doorWords = t(opens ? 'chat.open' : 'chat.close')
    const doorAct = () => (opens ? actions?.onReopen?.() : actions?.onCloseThread?.())
    const DoorIcon = opens ? LockOpen : Lock
    const panelItems = withPickRows(pickRows, [...moved, ...items])
    const said = headLine(model)
    const panelLine = said && said.kind !== 'waiting' ? <LineWords line={said} model={model} role={role} viewWord={viewWord} onShowAll={() => actions?.onView?.('all')} /> : null
    const keyList = (
      <dl className="fw-rth-keylist">
        {HEAD_KEYS.map((row) => (
          <div key={row.key} className="fw-rth-keyrow">
            <dt>
              <kbd className="nds-kbd"><KeyText>{typeof row.glyph === 'string' ? row.glyph : t(row.glyph.key)}</KeyText></kbd>
            </dt>
            <dd>{t(row.key)}</dd>
          </div>
        ))}
        <PanelKeyRows door={panelPlace.door} />
      </dl>
    )
    const tools = (
      <>
        {/* owr-s1-14 (look r26): the panel's head draws the chat's Search (the SAME chat search as the portal) where the panel gives one. */}
        {model.search && !panelPlace.onFind && (
          <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={t('search.open')} aria-keyshortcuts="/" onClick={() => actions?.onSearch?.(true)}>
            <Search size={18} aria-hidden />
          </Button>
        )}
        {/* Session 5 N23 (picture office-bridge): the office closes the chat with the floor, and opens it again, in its head (a narrow panel: its icon). */}
        {chatDoor ? (
          <Button size="sm" className="fw-cpb-door" aria-label={doorWords} title={doorWords} onClick={doorAct}>
            <DoorIcon size={14} aria-hidden />
            <span>{doorWords}</span>
          </Button>
        ) : null}
        {panelItems.length > 0 && <Menu align="right" className="fw-rth-menu" label={<MoreVertical size={18} aria-hidden />} items={panelItems} triggerProps={{ className: 'nds-btn sm quiet icon fw-cp-hbtn', 'aria-label': t('more.label') }} />}
      </>
    )
    return (
      <>
        <PanelHead tools={tools} line={panelLine} lock={pickRows?.office ?? false} />
        {pickRows && (pickRows.extra || pickRows.note) ? (
          <div className="fw-cp-pickx">
            {pickRows.extra ? <div className="fw-thread-pick-extra">{pickRows.extra}</div> : null}
            {pickRows.note ? <p className="fw-thread-pick-line is-note">{pickRows.note}</p> : null}
          </div>
        ) : null}
        {keysOpen ? <div className="fw-rt-door fw-cp-keys">{keyList}</div> : null}
      </>
    )
  }
  // ---- end owr-s1-4

  // B-TH-288 (T1-F08): the search field lies over the Head row while it is open.
  if (model.search?.open) {
    return (
      <div className={`fw-rth is-searching${compact ? ' is-compact' : ''}`} role="group" aria-label={t('label', { record: model.record })}>
        <ThreadSearch record={model.record} model={model.search} actions={{ ...actions?.search, onClose: () => actions?.onSearch?.(false) }} />
      </div>
    )
  }

  const line = headLine(model)
  const inProject = compact ? null : inProjectWords(model.projects) // B-TH-251
  return (
    <div className={`fw-rth${compact ? ' is-compact' : ''}`} role="group" aria-label={t('label', { record: model.record })}>
      <div className="fw-rth-titleblock">
        <div className="fw-rth-title">{pick ? <HeadTitleProvider title={model.pickTitle === undefined ? model.record : model.pickTitle}>{pick}</HeadTitleProvider> : <span className="fw-rth-title-words" title={model.record}>{model.record}</span>}</div>
        {(line || inProject) && (
          <p className="fw-rth-line">
            {line && <LineWords line={line} model={model} role={role} viewWord={viewWord} onShowAll={() => actions?.onView?.('all')} />}
            {/* B-TH-251 (PROJ.linked-F05): "In project: FW27 airbag line" (+2: the tooltip names them all); never a project the reader may not open. */}
            {inProject && (
              <Tooltip label={inProject.more > 0 ? t('project.all', { names: inProject.all }) : `${inProject.first.number} ${inProject.first.label}`} portal>
                <Link className="fw-rth-project" href={inProject.first.href} aria-label={inProject.more > 0 ? t('project.labelMore', { name: inProject.first.label, count: inProject.more }) : t('project.in', { name: inProject.first.label })}>
                  <FolderKanban size={12} aria-hidden />
                  <span className="fw-rth-project-name">{t('project.in', { name: inProject.first.label })}</span>
                  {inProject.more > 0 && <span className="fw-rth-project-more">{t('project.more', { count: inProject.more })}</span>}
                </Link>
              </Tooltip>
            )}
          </p>
        )}
      </div>
      <div className="fw-rth-tools">
        {model.files && <FilesButton count={model.files.count} onFiles={actions?.onFiles} />}
        {model.search && (
          <Button size="sm" variant="quiet" className="icon" aria-label={t('search.open')} aria-keyshortcuts="/" onClick={() => actions?.onSearch?.(true)}>
            <Search size={18} aria-hidden />
          </Button>
        )}
        {/* P8: the ONE ⓘ — the only place key hints live (PR-14, S12). */}
        <DetailPopover trigger={<Info size={18} aria-hidden />} triggerLabel={t('keys.title')} triggerClassName="nds-btn sm quiet icon fw-rth-keys" label={t('keys.title')} hoverDelay={0}>
          <dl className="fw-rth-keylist">
            {HEAD_KEYS.map((row) => (
              <div key={row.key} className="fw-rth-keyrow">
                <dt>
                  <kbd className="nds-kbd"><KeyText>{typeof row.glyph === 'string' ? row.glyph : t(row.glyph.key)}</KeyText></kbd>
                </dt>
                <dd>{t(row.key)}</dd>
              </div>
            ))}
          </dl>
        </DetailPopover>
        <Menu align="right" className="fw-rth-menu" label={<MoreVertical size={18} aria-hidden />} items={items} triggerProps={{ className: 'nds-btn sm quiet icon', 'aria-label': t('more.label') }} />
      </div>
    </div>
  )
}

/** The head's ONE line, in words (10-design §8; P9: today's side words; the owner reuses `owner.label`). */
function LineWords({ line, model, role, viewWord, onShowAll }: { line: NonNullable<ReturnType<typeof headLine>>; model: HeadModel; role: string; viewWord: (view: ThreadView) => string; onShowAll: () => void }) {
  const t = useT(HEAD_NS)
  const locale = useLocale()
  const tipId = useId()
  const place = { locale, ...(model.timeZone ? { timeZone: model.timeZone } : {}) }
  if (line.kind === 'closed') {
    return (
      <span className="fw-rth-linepart">
        <Lock size={12} aria-hidden />
        {line.by ? t('closed.by', { name: line.by, date: formatDate(line.at, place) }) : t('closed.noName', { date: formatDate(line.at, place) })}
      </span>
    )
  }
  if (line.kind === 'done') return <span className="fw-rth-linepart">{line.by ? t('done.by', { name: line.by, date: formatDate(line.at, place) }) : t('done.noName', { date: formatDate(line.at, place) })}</span>
  if (line.kind === 'view') {
    return (
      <>
        <span className="fw-rth-linepart">{t('viewShowing', { view: viewWord(line.view) })}</span>
        <span aria-hidden="true">·</span>
        <button type="button" className="fw-rth-linkbtn" onClick={onShowAll}>
          {t('viewShowAll')}
        </button>
      </>
    )
  }
  if (line.kind === 'offline') return <span className="fw-rth-linepart">{t('offline', { time: formatTime(line.asOf, place) })}</span>
  // Waiting: the API's ONE rule (working time on the company calendar, amber only while it waits on us past its threshold); the rule
  // itself in the tooltip; then who owns it.
  const answers = line.answers
  const wait = answers ? waitingWords(answers, model.now) : null
  const waiting = answers && wait ? (answers.on === 'us' ? t('answers.us', { wait: t(wait.key, { n: wait.n }) }) : t(`answers.${role}`, { wait: t(wait.key, { n: wait.n }) })) : null
  const when = answers ? `${formatDate(answers.since, place)} ${formatTime(answers.since, place)}` : ''
  const tip = answers
    ? answers.workingMinutes === undefined
      ? t(answers.on === 'us' ? 'answers.tipUs' : 'answers.tipParty', { party: model.party?.name ?? '', when })
      : [t(answers.on === 'us' ? 'rule.sinceUs' : `rule.since.${role}`, { when }), t(answers.calendar ? 'rule.working' : 'rule.clock'), answers.on === 'us' ? t('rule.amber', { count: answers.thresholdDays ?? 1 }) : t('rule.notAmber')].join(' ')
    : null
  const owner = line.owner
  const ownerWords = owner === undefined ? null : owner ? t('owner.label', { name: owner.active ? owner.name : t('owner.inactive', { name: owner.name }) }) : t('owner.nobody')
  return (
    <>
      {waiting && tip && (
        <Tooltip label={tip} portal>
          <span className={`fw-rth-linepart is-wait${answers?.amber ? ' is-amber' : ''}`} tabIndex={0} aria-describedby={tipId}>
            {waiting}
            <span id={tipId} className="nds-vh">
              {tip}
            </span>
          </span>
        </Tooltip>
      )}
      {waiting && ownerWords && <span className="fw-rth-linesep is-owner" aria-hidden="true">·</span>}
      {ownerWords && <span className="fw-rth-linepart is-owner">{ownerWords}</span>}
    </>
  )
}

/** A `{at}` value (an instant) said as a day in the page's language; other values as they are. */
function dated(params: Readonly<Record<string, string | number>> | undefined, place: { locale: 'it' | 'en'; timeZone?: string }): Record<string, string | number> | undefined {
  if (!params) return undefined
  const out: Record<string, string | number> = { ...params }
  if (typeof out.at === 'string') out.at = formatDate(out.at, place)
  return out
}
