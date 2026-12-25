'use client'

/**
 * FBA home — the exception window (`?exception=<proposalId>`, FBA v3 FW-22; board F36 FbaExceptionWindow, phone F43). Opens
 * over any FBA view from a card's name; a DetailModal like the SKU and plan windows: Esc and Close close it, ▲ / ▼ (and
 * K / J) walk the list it came from ("Needs you · 1 of 2"), Enter does the picked fix.
 *
 *   header   the send (IT-MAIN → Amazon DE) · Needs you · stopped by € per send · options end in 21 h · ▲ n of N ▼ · ✕
 *   tabs     Overview · Lines n · Placement and carrier · Boxes n · Limits
 *   Overview left: Why it stopped (the meter, every limit as a chip, the note) and Pick a fix (one radio card per fix:
 *            what it does and costs; an Owner fix is held with why for anyone else; a fix nobody may pick is not offered)
 *            right: Amazon's options (the server's "coming later" words until FB-17 lists them) and the lines
 *   footer   the live note · Skip today · Open the plan · the picked fix (primary)
 *
 * Read: GET /api/fba/inbound/automation/exceptions/:id, again on every fba.automation_changed (the area's live event) and
 * after a decide. Decide: `useExceptionDecide` — the same call as the card (a BOOK fix asks once naming the €; a 409 is
 * the ConflictBanner "Decided by someone else…"). Nothing here changes an Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, CheckCircle2, CircleHelp, X } from 'lucide-react'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Countdown, EmptyState, KeyValue, SummaryTable } from '@/design-system/components'
import { DetailModal, LiveNote, type DetailModalProps } from '@/design-system/patterns'
import { Button, Pill, RadioCard, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { ConflictBanner, RefreshFailedBanner } from '../../../../_ui/AreaStates'
import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import { cardView, type TodayAnswer } from '../today/todayModel'
import { useGet } from '../useGet'
import {
  WINDOW_TAB_IDS, decideContext, defaultFixId, exceptionRoute, readExceptionWindow, skipFixId, windowCard, windowNav, windowView,
  type WindowTab, fixWords,
} from './exceptionsModel'
import { useExceptionDecide } from './useExceptionDecide'
import s from './exceptions.module.css'

export interface ExceptionWindowProps {
  /** The card asked for (the address); null = closed. */
  id: string | null
  /** Today's read: who may decide (the viewer), and the card's carrier and € when Today has it. */
  today: TodayAnswer | null
  /** The ids of the list it was opened from, in the order shown (All exceptions); null = the open cards around it. */
  listIds: readonly string[] | null
  heldReason: string | null
  phone: boolean
  timeZone: string
  /** Goes up on every fba.automation_changed: the window re-reads. */
  automationTick: number
  onGo: (id: string) => void
  onClose: () => void
  /** After a decide: the page re-reads what shows the card (Today, the list). */
  onDecided: () => void
  returnFocusTo?: DetailModalProps['returnFocusTo']
}

const planHref = (planId: string) => `${FBA_HOME}?view=shipments&plan=${encodeURIComponent(planId)}`
const n0 = (n: number) => n.toLocaleString('en-GB')

export function ExceptionWindow({ id, today, listIds, heldReason, phone, timeZone, automationTick, onGo, onClose, onDecided, returnFocusTo }: ExceptionWindowProps) {
  const read = useGet(id ? exceptionRoute(id) : null, readExceptionWindow)
  const { reload } = read
  // Live: a run finished or a card changed (fba.automation_changed) → read again; the shown answer stays meanwhile.
  const seenTick = useRef(automationTick)
  useEffect(() => {
    if (automationTick === seenTick.current) return
    seenTick.current = automationTick
    if (id) reload()
  }, [automationTick, id, reload])
  const [readAt, setReadAt] = useState<number | null>(null)
  useEffect(() => { if (read.data) setReadAt(Date.now()) }, [read.data])

  const settled = useCallback(() => { reload(); onDecided() }, [reload, onDecided])
  const decide = useExceptionDecide({ heldReason, timeZone, onSettled: settled })

  const w = read.data
  const card = useMemo(() => (w ? windowCard(w, today) : null), [w, today])
  const view = useMemo(() => (w ? windowView(w) : null), [w])
  const cv = useMemo(() => (card ? cardView(card, decideContext(heldReason, today), today?.needsYou.comingLater ?? {}) : null), [card, heldReason, today])

  // ── the tab and the picked fix: both start over on another card ──
  const [tab, setTab] = useState<WindowTab>('overview')
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => { setTab('overview'); setPicked(null) }, [id])
  const fixes = cv?.fixes ?? []
  const pickedId = picked && fixes.some((f) => f.id === picked) ? picked : defaultFixId(fixes)
  const pickedFix = fixes.find((f) => f.id === pickedId) ?? null
  const skipId = skipFixId(fixes)
  const skipFix = skipId && skipId !== pickedId ? fixes.find((f) => f.id === skipId) ?? null : null
  const done = id ? decide.done[id] ?? null : null
  const heldOf = (f: (typeof fixes)[number]) => (f.action.kind === 'held' ? f.action.reason : decide.busy ? 'Another pick is being saved…' : done ? 'Decided: the card is being read again' : null)

  // ── Enter does the picked fix (not while a button, link, field or another dialog has the focus) ──
  const pressRef = useRef<() => void>(() => undefined)
  pressRef.current = () => {
    if (!card || !pickedFix || heldOf(pickedFix)) return
    if (pickedFix.action.kind === 'link') { window.location.assign(pickedFix.action.href); return }
    decide.press(card, pickedFix)
  }
  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      if (t && (t.isContentEditable || t.closest('button, a, textarea, select, [role="tab"], [role="menuitem"]') || (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'radio'))) return
      const top = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].pop()
      if (!top || !top.contains(t ?? document.activeElement)) return
      if (!top.querySelector('[data-fba-exception-window]')) return
      e.preventDefault()
      pressRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [id])

  const nav = id ? windowNav(id, w && w.card.proposalId === id ? w.position : null, listIds) : null
  const m = cv?.meter ?? null
  const expiry = card?.optionExpiresAt ?? null

  const fixButton = (f: (typeof fixes)[number], primary: boolean, className?: string): ReactNode => {
    if (f.action.kind === 'link') return <Button key={f.id} variant={primary ? 'primary' : 'secondary'} touch={phone} className={className} asChild><Link href={f.action.href} aria-keyshortcuts={primary ? 'Enter' : undefined}>{f.words}</Link></Button>
    return (
      <Button
        key={f.id}
        variant={primary ? 'primary' : 'secondary'}
        touch={phone}
        className={className}
        heldReason={heldOf(f)}
        aria-keyshortcuts={primary ? 'Enter' : undefined}
        aria-busy={decide.busy === `${id}:${f.id}` || undefined}
        onClick={() => { if (card) decide.press(card, f) }}
      >
        {f.words}
      </Button>
    )
  }

  return (
    <>
      <DetailModal
        open={!!id}
        onClose={onClose}
        fixedHeight
        title={cv?.title ?? 'Exception'}
        subtitle={view ? (
          <span className={s.subtitle}>
            {view.subtitle}
            {expiry && <> · options end <Countdown to={expiry} label={(left) => `in ${left}`} doneLabel="ended" /></>}
          </span>
        ) : undefined}
        meta={cv ? <Pill tone={cv.tone} dot size="sm">{cv.pill}</Pill> : undefined}
        nav={nav ? { ids: nav.ids, current: id ?? '', onGo, noun: 'exception', offset: nav.offset, total: nav.total, listLabel: nav.listLabel } : undefined}
        tabs={view ? view.tabs.map((t) => ({ id: t.id, label: t.label, ...(t.count !== undefined ? { count: t.count } : {}) })) : undefined}
        tabsLabel="Exception tabs"
        activeTab={tab}
        onTabChange={(t) => setTab((WINDOW_TAB_IDS as readonly string[]).includes(t) ? (t as WindowTab) : 'overview')}
        loading={!w && !read.error}
        error={!w ? read.error ?? undefined : undefined}
        onRetry={reload}
        returnFocusTo={returnFocusTo}
        footer={card && cv ? (
          <div className={phone ? `${s.foot} ${s.phone}` : s.foot}>
            <span className={s.footGrow}>
              {!phone && <LiveNote updatedAt={readAt} live failed={!!read.error} reading={read.loading} onRefresh={reload} />}
            </span>
            {skipFix && fixButton(skipFix, false)}
            {view?.planId && <Button touch={phone} asChild><Link href={planHref(view.planId)}>Open the plan</Link></Button>}
            {pickedFix && !done && fixButton(pickedFix, true, s.footPrimary)}
            {done && <Button touch={phone} onClick={onClose}>Close</Button>}
          </div>
        ) : undefined}
      >
        {w && card && cv && view && (
          <div className={s.window} data-fba-exception-window={card.proposalId}>
            <ConflictBanner sentence={decide.conflict} onReload={() => { decide.clearConflict(); reload(); onDecided() }} reading={read.loading} />
            <RefreshFailedBanner thing="this exception" error={read.error} at={readAt} onRetry={reload} reading={read.loading} />

            {tab === 'overview' && (
              <div className={s.cols}>
                <div className={s.col}>
                  <section className={s.block} aria-labelledby="fba-xw-why">
                    <h3 id="fba-xw-why" className={s.h3}>{card.verdict === 'STOP' ? 'Why it stopped' : 'Why it waits for you'}</h3>
                    <p className={s.text}><AlertTriangle size={14} aria-hidden /> {cv.flag}</p>
                    {m && (
                      <StageBar
                        variant="meter"
                        size="sm"
                        label={`${cv.pill}: ${m.words}`}
                        max={m.max}
                        markers={[{ at: m.limit, label: m.limitLabel }]}
                        segments={[{ id: 'value', label: cv.pill, value: m.value, tone: 'bad' }]}
                        wordsText={`${m.words} · ${m.over}`}
                        words={<span className={s.meterWords}>{m.words} · <span className={s.over}>{m.over}</span></span>}
                      />
                    )}
                    {view.chips.length > 0 && (
                      <div className={s.chips} role="list" aria-label="Limits checked">
                        {view.chips.map((c) => (
                          <span role="listitem" key={c.code}>
                            <Tag tone={c.state === 'fail' ? 'danger' : c.state === 'open' ? 'warning' : 'success'}>
                              {c.state === 'fail' ? <X size={12} aria-label="Stopped:" /> : c.state === 'open' ? <CircleHelp size={12} aria-label="Not known:" /> : <Check size={12} aria-label="Held:" />} {c.label}
                            </Tag>
                          </span>
                        ))}
                      </div>
                    )}
                    <p className={s.muted}>{view.note}{view.also.length > 0 ? ` Also on this send: ${view.also.join(' · ')}.` : ''}</p>
                  </section>

                  <section className={s.block} aria-labelledby="fba-xw-fix">
                    <h3 id="fba-xw-fix" className={s.h3}>Pick a fix</h3>
                    {done ? (
                      <p className={s.done} role="status"><CheckCircle2 size={14} aria-hidden /> {done}</p>
                    ) : fixes.length === 0 ? (
                      <p className={s.muted}>No fix is offered here: {cv.flag}</p>
                    ) : (
                      <div className={s.fixList} role="radiogroup" aria-label="Fixes">
                        {fixes.map((f) => {
                          const held = f.action.kind === 'held' ? f.action.reason : null
                          return (
                            <RadioCard
                              key={f.id}
                              name={`fba-xw-fix-${card.proposalId}`}
                              value={f.id}
                              checked={f.id === pickedId}
                              selected={f.id === pickedId}
                              onChange={() => setPicked(f.id)}
                              title={f.words}
                              description={fixWords(f.effect, held)}
                              aside={f.primary ? <Tag tone="info">Nexus’s pick</Tag> : undefined}
                            />
                          )
                        })}
                      </div>
                    )}
                    {id && decide.errors[id] && <p className={s.error} role="alert">{decide.errors[id]}</p>}
                    {cv.decided && !done && <p className={s.muted}>{cv.decided}</p>}
                  </section>
                </div>

                <div className={s.col}>
                  <section className={s.block} aria-labelledby="fba-xw-options">
                    <h3 id="fba-xw-options" className={s.h3}>Amazon’s options</h3>
                    <OptionsBody later={view.optionsLater} planId={view.planId} />
                  </section>
                  <section className={s.block} aria-labelledby="fba-xw-lines">
                    <h3 id="fba-xw-lines" className={s.h3}>{view.linesTitle}</h3>
                    <LinesTable rows={view.lines.filter((l) => !l.out)} label={view.linesTitle} />
                  </section>
                </div>
              </div>
            )}

            {tab === 'lines' && (
              <section className={s.block} aria-label={view.linesTitle}>
                <h3 className={s.h3}>{view.linesTitle}</h3>
                <LinesTable rows={view.lines} label={view.linesTitle} withOut />
              </section>
            )}

            {tab === 'carrier' && (
              <section className={s.block} aria-label="Placement and carrier">
                <h3 className={s.h3}>Placement and carrier</h3>
                <OptionsBody later={view.optionsLater} planId={view.planId} />
              </section>
            )}

            {tab === 'boxes' && (
              <section className={s.block} aria-label="Boxes">
                <h3 className={s.h3}>Boxes</h3>
                {view.cartons ? (
                  <>
                    <KeyValue columns={phone ? 1 : 2} items={[
                      { label: 'Boxes', value: n0(view.cartons.boxes) },
                      { label: 'Weight', value: view.cartons.kg === null ? '—' : `${n0(Math.round(view.cartons.kg * 10) / 10)} kg` },
                      { label: 'Volume', value: view.cartons.m3 === null ? '—' : `${(Math.round(view.cartons.m3 * 100) / 100).toLocaleString('en-GB')} m³` },
                      { label: 'Heavy boxes (over 15 kg)', value: view.cartons.heavyBoxes === null ? '—' : n0(view.cartons.heavyBoxes) },
                      { label: 'Pallets', value: view.cartons.pallets === null ? '—' : n0(view.cartons.pallets) },
                    ]} />
                    {view.cartons.problems.length > 0 && <p className={s.muted}>Carton problems: {view.cartons.problems.join(' · ')}</p>}
                    <p className={s.muted}>From the case packs of the lines that go. Shown, never used to send: the plan packs its own boxes.</p>
                  </>
                ) : <p className={s.muted}>The boxes of this send were not counted: a SKU has no case pack.</p>}
              </section>
            )}

            {tab === 'limits' && (
              <section className={s.block} aria-label="Limits">
                <h3 className={s.h3}>Limits · {view.note}</h3>
                {view.limits.length === 0 ? <p className={s.muted}>{view.note}</p> : (
                  <SummaryTable
                    label="Limits"
                    columns={['Limit', 'This send', 'Limit set', 'Result', 'May let it through']}
                    align={['left', 'right', 'right', 'left', 'left']}
                    stackOnPhone
                    rows={view.limits.map((r) => ({
                      id: r.code,
                      cells: [
                        r.label,
                        <span key="v" className={s.num}>{r.value}</span>,
                        <span key="l" className={s.num}>{r.limit}</span>,
                        <Pill key="p" size="sm" dot tone={r.state === 'Held' ? 'success' : r.state === 'Stopped' ? 'danger' : 'warning'}>{r.state}</Pill>,
                        r.who,
                      ],
                    }))}
                  />
                )}
                <p className={s.muted}>A fix that raises a limit is the Owner’s. The Amazon fee, dangerous goods and old numbers nobody lets through.</p>
              </section>
            )}
          </div>
        )}
      </DetailModal>
      {decide.dialog}
    </>
  )
}

function OptionsBody({ later, planId }: { later: string | null; planId: string | null }) {
  if (later) {
    return (
      <EmptyState
        title="Amazon’s placement and carrier options"
        description={`${later}. Nothing is booked from here.`}
        action={planId ? <Button size="sm" asChild><Link href={planHref(planId)}>Open the plan</Link></Button> : undefined}
      />
    )
  }
  return planId
    ? <p className={s.muted}>Amazon’s options are on the plan: <Link className={s.link} href={planHref(planId)}>Open the plan</Link>.</p>
    : <p className={s.muted}>Amazon has not quoted this send yet: nothing is booked until a person or Auto asks.</p>
}

function LinesTable({ rows, label, withOut = false }: { rows: ReturnType<typeof windowView>['lines']; label: string; withOut?: boolean }) {
  if (rows.length === 0) return <p className={s.muted}>No line goes on this send.</p>
  return (
    <SummaryTable
      label={label}
      columns={withOut ? ['SKU', 'Supply', 'Cartons', 'Units', 'Note'] : ['SKU', 'Supply', 'Cartons', 'Units']}
      align={withOut ? ['left', 'left', 'right', 'right', 'left'] : ['left', 'left', 'right', 'right']}
      stackOnPhone
      rows={rows.map((l) => ({
        id: l.sku,
        tone: l.out ? 'muted' : undefined,
        cells: [
          <span key="id" className={s.identity}><span>{l.name}</span><span className={s.sku}>{l.sku}</span></span>,
          l.supply ? <Pill key="sp" size="sm" dot tone={l.supplyTone}>{l.supply}</Pill> : '—',
          <span key="c" className={s.num}>{l.pack}</span>,
          <b key="u" className={s.num}>{n0(l.units)}</b>,
          ...(withOut ? [l.out ?? ''] : []),
        ],
      }))}
    />
  )
}
