'use client'

/**
 * Control room: one look at everything that may change the ads by itself, on Amazon and eBay. Is it on, what does it do, does it need
 * me? One Stop. Nothing here is saved before a look; each switch is saved where its own page saves it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { countRoom, type AdsRoom, type AdsRoomHelper, type AdsRoomStep } from '@nexus/shared/ads-room'
import type { AdsManagerAnswer } from '@nexus/shared/ads-manager'
import { claudeApi } from '@/app/settings/ai/claude/claudeApi'
import { Banner, Modal, Tabs } from '@/design-system/components'
import { Tiles } from '../../../_parts/money/Tiles'
import type { ReviewConflict } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, useWhere } from '../../../_frame'
import { useFrameFacts } from '../../../_frame/FrameFacts'
import { StopWindow } from '../../../_frame/StopWindow'
import { asked } from '../../../_overview/parts'
import { whenWords } from '../../../campaigns/_manager/format'
import { useLeave } from '../../../_parts/money/parts'
import { HeldByLimit } from '../../../_parts/HeldByLimit'
import { SaveBar } from '../../../_parts/SaveBar'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { whereAsked } from '../../../_parts/whereAsked'
import { useAddress } from '../../../_today/useAddress'
import { useLastPart } from '../../../_today/useLastPart'
import { listOf, plural } from '../../../_today/values'
import { money, rowAmounts } from '../todayAmounts'
import { Campaigns } from '../_camps/Campaigns'
import { GAPS } from '../_camps/camps'
import { AdsMap } from '../_camps/Map'
import { useAdsSync } from '../../_shared/adsBus'
import type { Board } from '../todayBoard'
import { call, useRead } from '../../dayparting/_data/api'
import { ALONE_ASK, ALONE_LIST, goesTo, readRoom, ROOM_TABS, showOf, showWord, tabOf, type RoomTab } from './address'
import { ClaudeWindow, CLAUDE_TABS, type ClaudeTab } from './ClaudeWindow'
import { ClaudeSwitch, Dials, DialWindow } from './Dials'
import { Helpers } from './Helpers'
import { HELPER_TABS, HelperWindow, type HelperTab } from './HelperWindow'
import { LookAndSave, type LookLine } from './LookAndSave'
import { looksOf, troubleOf, type Clashes } from './looks'
import { ADS, AI_HIDDEN, changeOf, claudeLines, claudeNow, headOf, inPlaces, LIMITS, nameOf, NONE, pick, pickMany, tidy, WORD, type Chosen, type Draft, type Shop, type Show } from './model'
import { archiveHeld, shelfWays, stepWays } from './saves'
import { useRoom } from './useRoom'
import { Next } from './Next'
import { NewWindow, TroubleWindow } from './Windows'
import './room.css'

const WORDS_PAGE = `${ADS}/rules-automation/negative-targeting?protected=1`

export function ControlRoom() {
  const [q, put] = useAddress(readRoom), router = useRouter(), where = useWhere(), facts = useFrameFacts(), amazonAsk = whereAsked('amazon', where), ebayAsk = whereAsked('ebay', where), tab = tabOf(q), away = goesTo(q)
  const { room: read, claude, again } = useRoom(), room = read.data, win = q.get('win'), openId = q.get('open'), show = showOf(q.get('show'))
  const mayRules = usePermission('ads.automation.manage'), mayCampaigns = usePermission('ads.campaigns.manage'), mayRun = usePermission('sync.manage'), mayAi = usePermission('ai.run'), seesAi = usePermission('ai.view'), maySafe = usePermission('settings.security.manage'), held = mayRules ? null : 'Needs the permission to change ads automation'
  const [draft, setDraft] = useState<Draft>({}), [chosen, setChosen] = useState<Chosen>(NONE), [dial, setDial] = useState<{ shop: Shop; to: AdsRoomStep } | null>(null), [claudeAsk, setClaudeAsk] = useState<boolean | null>(null), [review, setReview] = useState(false), [shelf, setShelf] = useState<readonly AdsRoomHelper[] | null>(null), [said, setSaid] = useState<{ tone: 'success' | 'danger'; title: string; more?: string } | null>(null), [campsSeen, setCampsSeen] = useState(tab === 'campaigns'), [campsDirty, setCampsDirty] = useState(0), leave = useLeave(Object.keys(draft).length + campsDirty)
  useEffect(() => { if (tab === 'campaigns') setCampsSeen(true) }, [tab])
  useEffect(() => { if (away) router.replace(away) }, [away, router])
  useEffect(() => { if (room) setDraft((d) => tidy(d, room.helpers)) }, [room])

  // ── what is shown: the helpers of the chosen shops and markets ──
  const ready = where.ready && where.list.state !== 'reading', askKey = JSON.stringify([amazonAsk, ebayAsk]), amazonOn = amazonAsk.on || !ebayAsk.on
  const list = useMemo(() => (room && ready ? room.helpers.filter((h) => inPlaces(h, { amazon: amazonAsk, ebay: ebayAsk })) : null), [room, ready, askKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (amazonOn ? claudeLines(claude.rules) : []), [claude.rules, amazonOn])
  const claudeHeld = !!claude.rules?.autonomy.paused || !!room?.amazon?.stopped, kinds = lines.flatMap((l) => l.tools.map((t) => claudeNow(t, claudeHeld)))
  const n = useMemo(() => { if (!room || !list) return null; const c = countRoom(list, room), k = (s: AdsRoomStep) => kinds.filter((x) => x === s).length; return { alone: c.alone + k('AUTO'), ask: c.ask + k('ASK'), watch: c.watch + k('WATCH'), off: c.off + k('OFF') } }, [room, list, kinds.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const waits = list?.reduce((s, h) => s + h.waits, 0) ?? 0, today = room && room.jobs.every((j) => j.days || j.job === 'claude') ? room.jobs.reduce((s, j) => s + (j.days?.at(-1) ?? 0), 0) : null
  const since = room?.amazon?.stopped ? room.amazon.since : room?.ebay?.since ?? null, head = headOf(room, n && { alone: n.alone, ask: n.ask, today }, since ? whenWords(since) : null), blind = room !== null && (!room.amazon || !room.ebay)

  // ── what is wrong ──
  const board = useRead<Board>('control-room/today', { every: 300_000 }), clash = useRead<Clashes>(tab === 'helpers' ? 'autonomy/conflicts' : null), alone = useRead<AdsManagerAnswer>(ready ? `manager/lines?${asked(where, null, ALONE_ASK)}` : null), nobody = alone.data?.page.lines ?? null, readAlone = alone.again
  useAdsSync(['ads.rule.changed', 'ads.schedule.changed', 'ads.guardrail.changed'], readAlone)
  const found = amazonOn ? board.data?.exceptions ?? null : null, trouble = useMemo(() => (list ? troubleOf(list, found, null, (e) => rowAmounts(e).map(money).join(' · ') || null) : []), [list, found]), looks = useMemo(() => (list ? looksOf(list, clash.data) : []), [list, clash.data])
  const unread = [...(room?.unread.length ? [`A part of the helpers (${listOf(room.unread)})`] : []), ...(amazonOn && board.error && !board.data ? ['What goes wrong at Amazon'] : [])]

  // ── one helper, and what is picked ──
  const one = tab === 'helpers' && openId && openId !== 'claude' ? room?.helpers.find((h) => h.id === openId) ?? null : null, windowed = (list ?? []).filter((h) => /^(rule|ebay|engine):/.test(h.id)).map((h) => h.id), byId = useMemo(() => new Map((room?.helpers ?? []).map((h) => [h.id, h])), [room])
  const inTab = q.get('in'), helperTab: HelperTab = (HELPER_TABS as readonly string[]).includes(inTab ?? '') ? (inTab as HelperTab) : 'what', claudeTab: ClaudeTab = (CLAUDE_TABS as readonly string[]).includes(inTab ?? '') ? (inTab as ClaudeTab) : 'kinds'
  const keepPart = useLastPart('control-room', 'tab', ROOM_TABS.slice(1), put)
  const open = useCallback((id: string) => put({ tab: null, open: id, in: null, win: null }, true), [put]), shut = () => put({ open: null, in: null, kind: null }), setShow = (s: Show) => put({ show: showWord(s), tab: null }), flip = (s: Exclude<Show, null>) => setShow(tab === 'helpers' && show === s ? null : s)
  const ids = Object.keys(draft), changed = ids.flatMap((id) => { const h = byId.get(id); return h ? [h] : [] })
  const reviewLines = (): LookLine[] => changed.map((h) => { const to = draft[h.id]!; return { change: changeOf(h, to, room![h.channel]), ...stepWays(h, h.step, to) } })
  /** What stands now, read again: a step that somebody else moved is named. */
  const check = async (rows: readonly AdsRoomHelper[]): Promise<ReviewConflict[] | string> => { const a = await call<AdsRoom>('GET', 'room/helpers'); if (!a.ok || !a.body) return a.error; const now = new Map(a.body.helpers.map((h) => [h.id, h])); return rows.flatMap((h) => { const x = now.get(h.id); return !x ? [{ label: nameOf(h), was: WORD[h.step], now: 'Not there any more' }] : x.step !== h.step ? [{ label: nameOf(h), was: WORD[h.step], now: WORD[x.step] }] : [] }) }
  const done = (words: string) => { setSaid({ tone: 'success', title: words }); again(); void facts.readState() }
  const pauseClaude = async (pause: boolean): Promise<string | null> => { try { if (pause) { const r = await claudeApi.pause('Paused in the Control room'); done(r.handedBack ? `Claude asks you each time. ${plural(r.handedBack, 'change')} went back to you.` : 'Claude asks you each time.') } else { await claudeApi.resume(); done('Claude goes on.') } setClaudeAsk(null); return null } catch (e) { return e instanceof Error ? e.message : 'Nexus did not answer' } }

  const num = (v: number | null | undefined, error: boolean) => (v == null ? (error ? '–' : '…') : v.toLocaleString('en-GB')), failed = !!read.error && !room, tabs: ReadonlyArray<{ id: RoomTab; label: string; count?: number }> = [{ id: 'helpers', label: 'Helpers', ...(list ? { count: list.length + lines.length } : {}) }, { id: 'campaigns', label: 'Campaigns' }, { id: 'next', label: 'Next 24 hours' }, { id: 'map', label: 'Map' }]
  if (away) return <AdsPage title="Control room" subtitle="This part has a page of its own now."><ReadingLines rows={4} label="that page" /></AdsPage>
  return (
    <AdsPage where title="Control room" subtitle="Who may change your ads by itself, how far, and what comes next." actions={<Button size="sm" asChild><AdsLink href={LIMITS}><SlidersHorizontal size={13} aria-hidden /> Limits</AdsLink></Button>}>
      {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)}>{said.more}</Banner>}
      {amazonOn && room?.amazon?.test && <Banner tone="info" title="Changes go to the test account of Amazon">Your real ads do not change, whatever the switches say. Only a new version of Nexus changes this.</Banner>}
      {blind && <Banner tone="danger" title={`The switch of ${listOf([!room!.amazon && 'Amazon', !room!.ebay && 'eBay'].filter((x): x is string => !!x))} could not be read`} action={<Button size="sm" onClick={again}>Try again</Button>}>Until it can, Nexus acts as if it is on Ask me. Nexus tries again every minute.</Banner>}
      <HeldByLimit markets={room?.ebay?.markets} allStopped={room?.ebay?.stopped} />
      {room?.noWords && <Banner tone="warning" title="No protected words yet" action={<Button size="sm" asChild><AdsLink href={WORDS_PAGE}>Protect my words</AdsLink></Button>}>Rules that block, or make searches keywords, stay on Ask me until your brand words are safe.</Banner>}
      <Dials head={failed ? { tone: 'unread', title: 'Not sure if Nexus is on', says: 'The state could not be read. Your helpers go on as before.' } : head} room={room} claude={claude.rules?.autonomy ?? null} claudeUnread={!!claude.error && !claude.rules} claudeHidden={!seesAi} held={held} heldClaude={claude.rules?.autonomy.paused ? (maySafe ? null : 'Needs the security permission') : mayAi ? null : 'Needs the permission to use the AI'}
        onDial={(shop, to) => { if (room?.[shop] && to !== room[shop]!.step) setDial({ shop, to }) }} onClaude={(pause) => setClaudeAsk(pause)} onStop={() => put({ win: 'stop' })} onStart={() => put({ win: 'start' })} />
      <Tiles minTileWidth={180} metrics={[
        { label: 'Work alone', value: num(n?.alone, failed), accent: 'var(--nds-success)', hint: room?.amazon?.stopped && room.ebay?.stopped ? 'Only the guards' : 'Inside your limits', active: tab === 'helpers' && show === 'AUTO', onClick: () => flip('AUTO') },
        { label: 'Ask you first', value: num(n?.ask, failed), accent: 'var(--nds-primary)', hint: !list ? (failed ? 'Could not be read' : 'Reading…') : waits ? `${plural(waits, 'question')} ${waits === 1 ? 'waits' : 'wait'} for you` : 'No question waits', active: tab === 'helpers' && show === 'ASK', onClick: () => flip('ASK') },
        { label: 'Only watch, or off', value: num(n && n.watch + n.off, failed), accent: 'var(--nds-text-3)', hint: n ? `${n.watch} watch, ${n.off} are off` : failed ? 'Could not be read' : 'Reading…', active: tab === 'helpers' && show === 'quiet', onClick: () => flip('quiet') },
        { label: 'Trouble', value: num(list && (board.data || board.error) ? trouble.length : null, failed), accent: 'var(--nds-danger)', hint: failed ? 'Could not be read' : !list || (!board.data && !board.error) ? 'Reading…' : unread.length ? 'Not all of it was read' : trouble[0]?.title ?? 'Nothing is wrong', onClick: () => put({ win: 'trouble' }, true) },
        { label: GAPS.none, value: num(nobody, !!alone.error), accent: 'var(--nds-warning)', hint: nobody == null ? (alone.error ? 'Could not be read' : 'Reading…') : nobody ? alone.data!.lines[0]?.name ?? 'No rule, plan or goal' : 'Each campaign has somebody', active: tab === 'campaigns' && q.get('gap') === 'none', onClick: () => put(ALONE_LIST, true) },
      ]} />
      <Tabs size="lg" overflow="scroll" ariaLabel="Control room" tabs={[...tabs]} active={tab} onChange={(t) => { const part = t === 'helpers' ? null : t; keepPart(part); put({ tab: part, show: null, view: null, open: null, in: null, box: null }, true) }} />
      {tab === 'helpers' && (failed ? <NotRead what="The helpers" onRetry={again}>This does not mean that nobody works. Your helpers go on as before. Nexus tries again every minute.</NotRead> : !room || !list ? <ReadingLines rows={9} label="the helpers" /> : <>
        {unread.length > 0 && <NotRead what={listOf(unread)} onRetry={again}>What was not read is missing in the list. This does not mean that it does nothing.</NotRead>}
        {looks.length > 0 && <Banner tone="warning" title={`${plural(looks.length, 'thing')} to look at`}><ul className="ads-cr-looks">{looks.map((l) => <li key={l.id}><span><b>{l.title}.</b> {l.says}</span><Button size="sm" onClick={() => open(l.helper)}>{l.button}</Button></li>)}</ul></Banner>}
        <Helpers room={room} list={list} claude={lines} claudeHeld={claudeHeld} claudeUnread={seesAi ? claude.error : AI_HIDDEN} show={show} onShow={setShow} chosen={chosen} onChosen={setChosen} draft={draft} onStep={(h, s) => setDraft((d) => pick(d, h, s))} onMany={(rows, s) => setDraft((d) => pickMany(d, rows, s))} onArchive={setShelf} held={held} onOpen={open} onClaude={(l) => put({ open: 'claude', kind: l.tools[0]!.name, in: null }, true)} onNew={() => put({ win: 'new' }, true)} />
        {ids.length > 0 && <SaveBar column="step" rows={ids} count={ids.length} message={<><b>{plural(ids.length, 'helper')}</b> with a new step, not saved</>} applyLabel="Look and save…" onApply={() => setReview(true)} onDiscard={() => setDraft({})} />}
      </>)}
      {/* What is picked there and not saved stays when a person looks at another tab. */}
      {(tab === 'campaigns' || campsSeen) && <div className="ads-col ads-gap" hidden={tab !== 'campaigns'}><Campaigns q={q} put={put} held={mayCampaigns ? null : 'Needs the permission to change campaigns'} onDirty={setCampsDirty} /></div>}
      {tab === 'next' && <Next room={room} list={list} amazon={amazonOn} ebay={ebayAsk.on} onOpen={open} />}
      {tab === 'map' && <AdsMap q={q} put={put} held={mayCampaigns ? null : 'Needs the permission to change campaigns'} room={room} />}

      {(win === 'stop' || win === 'start') && <StopWindow mode={win} onClose={() => put({ win: null })} onDone={async () => { await facts.readState(); again() }} />}
      {win === 'trouble' && <TroubleWindow lines={nobody ? [...trouble, ...troubleOf([], [], nobody)] : trouble} unread={unread} reading={!list || (!board.data && !board.error)} again={() => { again(); void board.again() }} onHelper={open} onNobody={() => put(ALONE_LIST)} onClose={() => put({ win: null })} />}
      {win === 'new' && <NewWindow onlyEbay={!amazonOn} onClose={() => put({ win: null })} />}
      {dial && room?.[dial.shop] && <DialWindow shop={dial.shop} dial={room[dial.shop]!} to={dial.to} held={held} onClose={() => setDial(null)} onDone={(words) => { setDial(null); done(words) }} />}
      {claudeAsk !== null && <ClaudeSwitch pause={claudeAsk} held={claudeAsk ? (mayAi ? null : 'Needs the permission to use the AI') : maySafe ? null : 'Needs the security permission'} onClose={() => setClaudeAsk(null)} onYes={() => pauseClaude(claudeAsk)} />}
      {tab === 'helpers' && openId === 'claude' && claude.rules && lines.length > 0 && <ClaudeWindow rules={claude.rules} watch={claude.watch} lines={lines} kind={q.get('kind')} onKind={(kind) => put({ kind })} tab={claudeTab} onTab={(t) => put({ in: t === 'kinds' ? null : t })} mayChange={mayAi} mayRaise={maySafe} onPause={setClaudeAsk} onClose={shut} onSaved={() => void claude.again()} />}
      {one && room && <HelperWindow key={one.id} h={one} room={room} step={draft[one.id] ?? one.step} nav={{ ids: windowed, current: one.id, onGo: (id) => put({ open: id }), noun: 'helper' }} tab={helperTab} onTab={(t) => put({ in: t === 'what' ? null : t })} held={held} heldRun={one.channel === 'ebay' ? held : mayRun ? null : 'Needs the permission to run jobs by hand'} onClose={shut} onArchive={() => setShelf([one])} onSaved={(saved) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !saved.includes(id)))); again() }} />}
      {tab === 'helpers' && openId && openId !== 'claude' && room && !one && <Banner tone="info" title="This helper is not there any more" onDismiss={shut}>Somebody deleted it, or it went to the archive.</Banner>}
      {leave.window}
      {review && changed.length > 0 && <LookAndSave lines={reviewLines()} title={`Look and save ${plural(ids.length, 'change')}`} saveLabel={`Save ${ids.length}`} summary="A new step starts at the next look of the helper. You can put it back at any time." ack="I understand: they change my ads by themselves from their next look." check={() => check(changed)} onClose={() => setReview(false)} onChanged={(saved) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !saved.includes(id)))); again() }} />}
      {shelf && <Shelf rows={shelf} check={() => check(shelf)} onClose={() => setShelf(null)} onChanged={() => { shut(); setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !shelf.some((h) => h.id === id)))); again() }} />}
    </AdsPage>
  )
}
/** Rules into the archive: they stop, their questions are closed, what they changed stays. The way back brings them as they were. */
function Shelf({ rows, check, onClose, onChanged }: { rows: readonly AdsRoomHelper[]; check: () => Promise<ReviewConflict[] | string>; onClose: () => void; onChanged: () => void }) {
  const can = rows.filter((h) => !archiveHeld(h)), waits = can.reduce((s, h) => s + h.waits, 0)
  if (!can.length) return <Modal open size="sm" onClose={onClose} title="Not here" footer={<><span className="grow" /><Button onClick={onClose}>Close</Button></>}>{archiveHeld(rows[0]!)}</Modal>
  return <LookAndSave title={can.length === 1 ? `Archive “${can[0]!.name}”?` : `Archive ${can.length} rules?`} saveLabel={`Archive ${can.length}`} doneVerb="archived" summary={`They stop now. What they changed before stays.${waits ? ` ${plural(waits, 'question')} that ${waits === 1 ? 'waits is' : 'wait are'} closed.` : ''}`} check={check} onClose={onClose} onChanged={onChanged}
    lines={can.map((h) => ({ change: { id: h.id, where: h.name, what: 'Rule', now: WORD[h.step], next: 'Archived', ...(h.week ? { note: `${plural(h.week, 'change')} in 7 days` } : {}) }, ...shelfWays(h) }))} />
}
