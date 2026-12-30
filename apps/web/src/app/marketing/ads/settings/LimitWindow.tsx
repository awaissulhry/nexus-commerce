'use client'

/**
 * Ads settings › Limits, one line: the market, a category or a product, with its own numbers. What is left empty comes from the line over
 * it. The server says before the save what goes up and what goes down, and what each change does; a save can be taken back at once.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdsLimitRow, AdsOlderAnswer } from '@nexus/shared/ads-settings'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink } from '../_frame'
import { SetRow } from '../_insight/parts'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { currencySymbol } from '../_shell/adsMarkets'
import { plainWords } from '../_shared/serverWords'
import { count, money, whenCap } from '../campaigns/_manager/format'
import { strategyApi, StrategyError, type Effective, type HistoryVersion, type SavedStrategy, type StrategyChangeBody, type StrategyPreview, type StrategyRowOut } from '../rules-automation/control-room/strategy/strategyApi'
import { changeRows, claudeRow, CLAUDE_ACTION_LABEL, diffDraft, draftOf, effectLines, fieldAllowed, GOALS, MONEY_FIELDS, historyLine, inForceLine, raiseList, serverError, type ClaudeActionKey, type Draft, type FieldKey, type Scope } from '../rules-automation/control-room/strategy/strategyWords'
import { backWithOld, dropOldLimit, lookOlder, type OldLimitGone } from './settingsApi'
import { lifts, lineName, tabOf, whereWrong, moveLine, olderOf, plainLines, shownOf, stillHolds, takenOver, takeOverSays, type BidLimits } from './limitWords'
import { useNews } from '../_shared/useNews'
import { CHANGE_NEEDS_MONEY, NEEDS_MONEY } from '../_shared/whole'

const TABS = [{ id: 'money', label: 'Money and bids' }, { id: 'words', label: 'Harvest and block' }, { id: 'stop', label: 'Stops' }, { id: 'claude', label: 'Claude' }, { id: 'log', label: 'Who changed it' }]
const CLAUDE = [{ value: '', label: 'Same as Control room' }, { value: 'off', label: 'Off' }, { value: 'ask', label: 'Ask me' }, { value: 'confirm', label: 'Ask me, with code' }, { value: 'watch', label: 'Ask me, and watch' }, { value: 'auto', label: 'Auto' }], WINDOWS = ['', '30', '60', '90'].map((v) => ({ value: v, label: v ? `${v} days` : 'Not set' }))
const EDIT: readonly FieldKey[] = ['goal', 'goalNote', 'target', 'monthlySpendCapCents', 'minBidCents', 'maxBidCents', 'maxChangePct', 'maxActionsPerRun', 'protect', 'harvest', 'negate', 'stop', 'claudeAutonomy', 'reviewEveryDays']
const message = (e: unknown) => plainWords(e instanceof Error ? e.message : String(e))
const scopeOf = (l: Pick<AdsLimitRow, 'level' | 'scopeId' | 'name'>): Scope => (l.level === 'MARKET' ? { level: 'MARKET' } : { level: l.level, id: l.scopeId, label: l.name })
const args = (l: Pick<AdsLimitRow, 'level' | 'scopeId'>) => (l.level === 'CATEGORY' ? { categoryId: l.scopeId } : l.level === 'PRODUCT' ? { productId: l.scopeId } : {})
export const bodyOf = (l: Pick<AdsLimitRow, 'market' | 'level' | 'scopeId'>, more: Partial<StrategyChangeBody>): StrategyChangeBody => ({ channel: 'AMAZON', market: l.market, level: l.level.toLowerCase() as StrategyChangeBody['level'], ...args(l), ...more })

/** `body` null: nothing is saved in the strategy, only the older limit goes. `older`: it goes with this save. `stays`: it goes on holding. */
type Look = { body: StrategyChangeBody; preview: StrategyPreview; older?: AdsOlderAnswer; stays?: string | null } | { body: null; preview: null; older: AdsOlderAnswer; stays?: null } | null
export function LimitWindow({ line, ids, tab: start = 'money', onGo, onClose, onSaved }: { line: AdsLimitRow; ids: readonly string[]; tab?: string; onGo: (id: string) => void; onClose: () => void; onSaved: () => void }) {
  const cur = line.currency, sign = currencySymbol(cur), scope = scopeOf(line), name = lineName(line), market = line.level === 'MARKET', may = usePermission(FEATURES.adsAutomationManage), sees = usePermission(FIELDS.financialsAdspendView), held = !may ? 'Needs the permission to change the automation' : !sees ? CHANGE_NEEDS_MONEY : line.gone ? 'Its category or product is gone' : null
  const [tab, setTab] = useState(start), [row, setRow] = useState<StrategyRowOut | null | undefined>(undefined), [all, setAll] = useState<Effective | null>(null), [log, setLog] = useState<HistoryVersion[] | null>(null), [error, setError] = useState<string | null>(null), [d, setD] = useState<Draft>(() => draftOf(null)), [takeTargets, setTake] = useState(false), [takeOld, setTakeOld] = useState(false), [first, setFirst] = useState<AdsOlderAnswer | 'unread' | null>(null), [look, setLook] = useState<Look>(null), [asking, setAsking] = useState(false), [bad, setBad] = useState<{ field: FieldKey | null; text: string } | null>(null)
  const read = useCallback(async () => {
    setError(null)
    try {
      const [rows, eff, versions] = await Promise.all([strategyApi.rows(line.market), strategyApi.effective(line.market, args(line)), strategyApi.history(line.market, args(line)).catch(() => [])]), own = rows?.rows.find((r) => (market ? r.level === 'MARKET' : r.level === line.level && r.scopeId === line.scopeId)) ?? null
      setRow(own); setD(draftOf(own)); setAll(eff); setLog(versions.filter((v) => !market || v.level === 'MARKET')); setTake(false); setTakeOld(false); setBad(null)
    } catch (e) { setError(message(e)) }
  }, [line.market, line.level, line.scopeId, market]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRow(undefined); void read() }, [read])
  const base = useMemo(() => draftOf(row ?? null), [row]), diff = useMemo(() => diffDraft(d, base, line.level, cur), [d, base, line.level, cur]), changed = diff.changed.filter((f) => EDIT.includes(f)), entry = all?.markets[0], wrong = (Object.keys(diff.errors) as FieldKey[])[0] ?? bad?.field ?? null, dirty = changed.length > 0 || takeTargets || takeOld, older = market ? olderOf(line) : null
  /** The two bids of this market after the save. */
  const after = (): BidLimits => { const v = diff.values; return { min: 'minBidCents' in v ? v.minBidCents ?? null : row?.minBidCents ?? null, max: 'maxBidCents' in v ? v.maxBidCents ?? null : row?.maxBidCents ?? null } }
  // What "Take it over" would really do, before anybody presses it.
  const taken = older && row !== undefined ? takenOver({ min: row?.minBidCents ?? null, max: row?.maxBidCents ?? null }, older) : null, [again, setAgain] = useState(0)
  useEffect(() => { if (!taken || !sees) return; let on = true; setFirst(null); void lookOlder(line.market, taken).then((a) => on && setFirst(a), () => on && setFirst('unread')); return () => { on = false } }, [line.market, taken?.min, taken?.max, sees, again]) // eslint-disable-line react-hooks/exhaustive-deps
  /** The body of the window: what is said there comes into view, and the field that is not right gets the hands. */
  const body = useRef<HTMLDivElement>(null), news = useNews([bad && !bad.field ? bad.text : null])
  const goTo = (f: FieldKey) => { setTab(tabOf(f)); setTimeout(() => { const at = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]'); at?.scrollIntoView({ block: 'center' }); at?.focus({ preventScroll: true }) }, 60) }
  const set = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setBad(null) }, err = (f: FieldKey) => diff.errors[f] ?? (bad?.field === f ? bad.text : undefined)
  const hidden = (f: FieldKey) => !sees && MONEY_FIELDS.includes(f)
  const hint = (f: FieldKey, else_?: string): string | undefined => { if (hidden(f)) return `${NEEDS_MONEY}.`; const w = inForceLine(f, entry?.fields.find((x) => x.field === f), scope, cur); return w ? plainWords(w.replace(/^From the market:/, `From ${market ? 'the market' : 'its market'}:`)) : else_ }
  const ask = async (more: Partial<StrategyChangeBody>) => { setAsking(true); setBad(null); try { const own = more.op !== 'remove', body = bodyOf(line, { ...more, expectVersion: row?.version ?? 0 }), bare = own && takeOld && !changed.length && !takeTargets, [preview, gone] = await Promise.all([bare ? null : strategyApi.preview(body), own && takeOld ? lookOlder(line.market, after()) : undefined]); setLook(preview ? { body, preview, older: gone, stays: own && !takeOld && changed.some((f) => f === 'minBidCents' || f === 'maxBidCents') ? stillHolds(older, after(), cur) : null } : { body: null, preview: null, older: gone! }) } catch (e) { setBad(e instanceof StrategyError && e.code === 'version_moved' ? { field: null, text: 'Somebody saved other numbers a moment ago. Nothing was saved. Read them again.' } : serverError(message(e))); const at = e instanceof StrategyError && e.code === 'version_moved' ? null : serverError(message(e)).field; if (at) goTo(at) } finally { setAsking(false) } }
  const num = (f: FieldKey, k: keyof Draft, label: string, o: { pre?: string; suf?: string; hint?: string; ph?: string; off?: boolean } = {}) => <Field label={label} hint={hidden(f) ? hint(f) : o.hint ?? hint(f)} error={err(f)}><Input prefix={o.pre} suffix={o.suf} inputMode="decimal" value={d[k] as string} placeholder={hidden(f) ? '–' : o.ph} disabled={!!held || o.off} onChange={(e) => set({ [k]: e.target.value } as Partial<Draft>)} /></Field>
  const at = (k: 'target' | 'lo' | 'hi' | 'step') => { const s = shownOf(line, k); return s.own || s.words === 'Not set' || s.words === 'Hidden' ? undefined : s.words.replace(/[^\d.,]/g, '') }
  const own = entry?.shadowedBy ?? []
  return (
    <>
      <DetailModal open onClose={onClose} title={`Limits: ${name}`} subtitle={market ? 'The numbers of the whole market. A category or a product can have its own.' : 'What you leave empty comes from the line above it.'} nav={{ ids: [...ids], current: line.id, onGo, noun: 'limit' }} tabs={TABS} activeTab={tab} onTabChange={setTab}
        footer={tab !== 'log' ? <>{!market && !!row && <Button variant="danger-outline" heldReason={held ?? (asking ? 'One moment…' : null)} onClick={() => void ask({ op: 'remove' })}>Remove own limits…</Button>}{wrong ? <span className="ads-sub"><Button variant="link" inline wrap onClick={() => goTo(wrong)}>{whereWrong(wrong)}</Button></span> : <span className="ads-sub">A new limit holds from the next change on. Nothing goes to Amazon by this.</span>}<span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held ?? (asking ? 'Nexus looks at it…' : wrong && diff.errors[wrong] ? whereWrong(wrong) : !dirty ? 'Nothing is changed' : null)} onClick={() => void ask({ op: 'set', values: diff.values, ...(takeTargets ? { clearCampaignTargets: true } : {}) })}>Look and save…</Button></> : <><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
        {error ? <NotRead what="The limits" onRetry={() => void read()}>What is saved holds as before. {error}</NotRead> : row === undefined || !all ? <Skeleton height={320} /> : <div ref={body} className="ads-col ads-gap">
          {line.gone && <Banner tone="warning" title="This category or product is gone">These numbers hold nothing. You can remove them.</Banner>}
          {bad && !bad.field && <div ref={news} tabIndex={-1} className="ads-news"><Banner tone="danger" title="Not saved" action={<Button size="sm" onClick={() => void read()}>Read again</Button>}>{bad.text}</Banner></div>}
          {tab === 'money' && <>
            <div className="ads-two"><Field label="Stage" hint={hint('goal', market ? 'For each product without one of its own' : 'Not set: it takes the one from above')}><Listbox width="100%" ariaLabel="Stage" value={d.goal} disabled={!!held} onChange={(v) => set({ goal: String(v) })} options={[{ value: '', label: market ? 'Not set' : 'Not set here' }, ...GOALS.map((g) => ({ value: g.value, label: g.label, note: g.hint }))]} /></Field>
              <p className="ads-sub">This changes only the word: the targets and the plans do not follow. {line.level === 'PRODUCT' ? <>The whole change, with every number that moves, stands on <AdsLink className="ads-link" href={`/marketing/ads/products/${encodeURIComponent(line.scopeId)}`}>the page of the product</AdsLink>.</> : <>The whole change, with every number that moves, stands on the page of each product, under <AdsLink className="ads-link" href="/marketing/ads/products">Products</AdsLink>.</>}</p></div>
            <div className="ads-three"><Field label="Count the target on" hint={d.targetKind === 'ACOS' ? 'Sales from ads. All helpers read it.' : 'All shop sales. Only Claude and the Brain read it.'}><SegmentedControl ariaLabel="Count the target on" value={d.targetKind} onChange={(v) => { if (!held) set({ targetKind: v as Draft['targetKind'] }) }} options={[{ value: 'ACOS', label: 'Ad sales (ACoS)' }, { value: 'TACOS', label: 'All sales' }]} /></Field>{num('target', 'targetPct', d.targetKind === 'ACOS' ? 'Target ACoS' : 'Ads cost of all sales', { suf: '%', ph: at('target') })}{num('maxChangePct', 'maxChangePct', 'Biggest step of a bid', { suf: '%', ph: at('step') })}</div>
            <div className="ads-three">{num('minBidCents', 'minBid', 'Lowest bid', { pre: sign, ph: at('lo') })}{num('maxBidCents', 'maxBid', 'Highest bid', { pre: sign, ph: at('hi') })}{num('monthlySpendCapCents', 'monthlySpendCap', 'Money a month', { pre: sign, ph: 'No own limit', hint: line.month && line.month.capCents !== undefined ? `${money(line.month.spentCents, cur, true)} spent this month. At the limit all bids go very low until the 1st.` : 'Not set. 0 is no limit: leave it empty.' })}</div>
            {older && <Banner tone={first && first !== 'unread' && first.look && first.look.total > 0 ? 'warning' : 'info'} title="An older limit also holds here" action={takeOld ? <Button size="sm" onClick={() => { setTakeOld(false); set({ minBid: base.minBid, maxBid: base.maxBid }) }}>Leave the old one</Button> : first === 'unread' ? <Button size="sm" onClick={() => setAgain((n) => n + 1)}>Try again</Button> : <Button size="sm" heldReason={held ?? (first ? null : 'Nexus looks at what it would change…')} onClick={() => { setTakeOld(true); set({ ...(taken!.max !== null ? { maxBid: (taken!.max / 100).toFixed(2) } : {}), ...(taken!.min !== null ? { minBid: (taken!.min / 100).toFixed(2) } : {}) }) }}>Take it over</Button>}>
              {[older.min !== null && `lowest bid ${money(older.min, cur)}`, older.max !== null && `highest bid ${money(older.max, cur)}`].filter(Boolean).join(', ')}. The stricter of the two holds. {takeOld ? 'It is in the numbers above, and goes away with this save.' : first === 'unread' ? 'What would change with “Take it over” could not be read, so it is closed. The limit holds as before.' : first?.look ? takeOverSays(first.look) : ''}</Banner>}
            <div className="ads-two">{fieldAllowed('maxActionsPerRun', line.level) && num('maxActionsPerRun', 'maxActionsPerRun', 'Most changes in one check', { hint: 'The rest waits for the next check. Empty = no limit of your own.' })}<Field label="Why" hint="Only a note, for you and for Claude" error={err('goalNote')}><Input value={d.goalNote} maxLength={2000} disabled={!!held} placeholder="For example: careful until March" onChange={(e) => set({ goalNote: e.target.value })} /></Field></div>
            {own.length > 0 && <div className="ads-row"><span className="ads-sub ads-grow" style={{ flexBasis: 260 }}><b>{own.length === 1 ? '1 campaign has an own target' : `${count(entry!.shadowedCount)} campaigns have an own target`}</b>: {own.slice(0, 3).map((c) => `${c.name}${c.targetAcosPct !== undefined ? ` ${c.targetAcosPct}%` : ''}`).join(', ')}{entry!.shadowedCount > 3 ? ' and more' : ''}. Their own target wins.</span>{market && <Checkbox label="Take their own targets away" checked={takeTargets} disabled={!!held} onChange={(e) => setTake(e.target.checked)} />}</div>}
          </>}
          {tab === 'words' && <><div className="ads-i-split"><div className="ads-col ads-gap"><h4 className="ads-h">Make a search a keyword when it has</h4><div className="ads-two">{num('harvest', 'harvestMinOrders', 'Orders, at least', { hint: '' })}{num('harvest', 'harvestMinClicks', 'Clicks, at least', { hint: '' })}{num('harvest', 'harvestMaxAcosPct', 'ACoS, at most', { suf: '%', hint: 'Empty = any' })}<Field label="In the last"><Listbox width="100%" ariaLabel="Days for a new keyword" value={d.harvestWindowDays} onChange={(v) => { if (!held) set({ harvestWindowDays: v as Draft['harvestWindowDays'] }) }} options={WINDOWS} /></Field></div><p className="ads-small ads-sub">{hint('harvest')}</p></div>
            <div className="ads-col ads-gap"><h4 className="ads-h">Block a search when it has</h4><div className="ads-two">{num('negate', 'negateMinClicks', 'Clicks, at least', { hint: '' })}{num('negate', 'negateMinSpend', 'Spent, at least', { pre: sign, hint: '' })}{num('negate', 'negateMaxOrders', 'Orders, at most', { hint: '' })}<Field label="In the last"><Listbox width="100%" ariaLabel="Days for a block" value={d.negateWindowDays} onChange={(v) => { if (!held) set({ negateWindowDays: v as Draft['negateWindowDays'] }) }} options={WINDOWS} /></Field></div><p className="ads-small ads-sub">{hint('negate')}</p></div></div>
            <p className="ads-sub">Rules with own numbers use their own. These are for all others, for the Brain and for Claude.</p></>}
          {tab === 'stop' && <div>
            <SetRow title="Stop for a short time" sub="Month limit reached, or nothing in stock. Ads are not paused: after a pause Amazon needs about an hour to start them again. Only Sponsored Brands, and Display that pays for views, are paused at the month limit: very low bids do not stop them."><span>Bid goes to</span><span className="ads-i-price"><Input size="sm" prefix={sign} inputMode="decimal" value={d.stopBid} placeholder={hidden('stop') ? '–' : '0.02'} disabled={!!held} aria-label="Bid while stopped" aria-invalid={!!err('stop')} onChange={(e) => set({ stopBid: e.target.value })} /></span></SetRow>{err('stop') && <p className="ads-small ads-i-bad">{err('stop')}</p>}
            {fieldAllowed('protect', line.level) && <SetRow title="Protected" sub="Nexus never stops or blocks this by itself"><Toggle checked={d.protect === 'yes'} disabled={!!held} onChange={(v) => set({ protect: v ? 'yes' : base.protect === '' ? '' : 'no' })} aria-label="Protected" /></SetRow>}
            <SetRow title="Look at these numbers again" sub={hint('reviewEveryDays', 'Claude reminds you')}><span>every</span><span className="ads-i-price"><Input size="sm" suffix="days" inputMode="numeric" value={d.reviewEveryDays} disabled={!!held} aria-label="Days until the next look" aria-invalid={!!err('reviewEveryDays')} onChange={(e) => set({ reviewEveryDays: e.target.value })} /></span></SetRow>{err('reviewEveryDays') && <p className="ads-small ads-i-bad">{err('reviewEveryDays')}</p>}</div>}
          {tab === 'claude' && <><p className="ads-sub">Here you can only give Claude less than in the Control room, never more. The last column is what holds.</p><Table narrow label="What Claude may do" columns={['Kind of change', 'Control room', market ? 'In this market' : 'Here', 'What holds']} widths={['34%', '20%', '28%', '18%']} rows={(entry?.claude ?? []).map((c) => { const r = claudeRow(c, d.claude[c.action], scope); return { id: c.action, cells: [CLAUDE_ACTION_LABEL[c.action as ClaudeActionKey] ?? c.action, <span key="s" className="ads-sub">{r.rule}</span>, <Listbox key="l" size="sm" width="100%" ariaLabel={`Claude: ${CLAUDE_ACTION_LABEL[c.action as ClaudeActionKey] ?? c.action}`} value={d.claude[c.action] ?? ''} onChange={(v) => { if (!held) set({ claude: { ...d.claude, [c.action]: v || undefined } as Draft['claude'] }) }} options={CLAUDE.map((o) => (o.value === '' && r.inherited ? { ...o, label: 'As the line above it' } : o))} />, <span key="r">{r.result}</span>] } })} /></>}
          {tab === 'log' && (!log?.length ? <p className="ads-sub">Nobody changed these numbers yet.</p> : <Table narrow label="Who changed it" columns={['When', 'Who', 'What']} widths={['20%', '24%', '56%']} rows={log.map((v) => ({ id: `${v.strategyId}:${v.version}`, cells: [whenCap(v.at), v.actor, <span key="w" className="ads-two-line ads-i-long"><b>{historyLine(v, cur).changes.join('. ') || historyLine(v, cur).head}</b>{v.reason && <em>{v.reason}</em>}</span>] }))} />)}
        </div>}
      </DetailModal>
      {look && <LookAndSave look={look} name={name} currency={cur} after={look.older ? (understood) => dropOldLimit(line.market, understood) : undefined} onClose={(done) => { setLook(null); if (done) { onSaved(); void read() } }} />}
    </>
  )
}

const BIDS: readonly string[] = ['minBidCents', 'maxBidCents'], FEW = 8
/** What changes, before it is saved; then what was saved, with one button that puts it back. */
export function LookAndSave({ look, name, currency, after, onClose }: { look: NonNullable<Look>; name: string; currency: string; /** Belongs to the same save: the older limit goes away. It answers with its own way back. */ after?: (understood: boolean) => Promise<OldLimitGone>; onClose: (done: boolean) => void }) {
  const [state, setState] = useState<'look' | 'busy' | 'saved' | 'back'>('look'), [saved, setSaved] = useState<SavedStrategy | null>(null), [error, setError] = useState<string | null>(null), [sure, setSure] = useState(false), [every, setEvery] = useState(false), done = useRef(false), old = useRef<(() => Promise<void>) | null>(null)
  const news = useNews([error, state === 'saved' || state === 'back' ? state : null])
  const { preview, body } = look, gone = look.older?.look ?? null, changes = preview?.changes ?? [], shown = state === 'saved' && saved ? saved.changes : changes, stage = changes.some((c) => c.field === 'goal'), removes = preview?.op === 'remove'
  // With the older limit the two bids are read against the one that HOLDS now, wherever it stands.
  const rest = (list: typeof changes) => (gone ? list.filter((c) => !BIDS.includes(c.field)) : list), up = raiseList(rest(changes)), higher = !!gone && lifts(gone), more = up.length > 0 || higher, may = (!raiseList(changes).length || !!preview?.mayRaise) && (!higher || !!look.older?.mayRaise)
  const rows = [...changeRows(rest(shown), currency).map((r) => ({ id: r.id, what: r.setting, now: r.now, next: r.next, more: r.tone === 'neutral' ? null : r.tone === 'warning' })), ...(gone ? plainLines(gone, currency) : [])], moves = gone?.moves ?? []
  const tag = (m: boolean | null) => (m === null ? <Tag>The same</Tag> : m ? <Tag tone="warning">More</Tag> : <Tag tone="positive">Less</Tag>)
  const save = async () => {
    setState('busy'); setError(null)
    try {
      const out = body ? await strategyApi.save(body) : null; if (out) { done.current = true; setSaved(out) }
      if (after) {
        const g = await after(sure).catch((e: unknown): OldLimitGone => ({ failed: message(e), back: async () => {} })); old.current = g.back
        if (g.failed && !out) { setError(plainWords(g.failed)); setState('look'); return }
        if (g.failed) setError(`The new number is saved. The older limit could not be taken away, so it goes on holding: ${plainWords(g.failed)}`)
      }
      done.current = true; setState('saved')
    } catch (e) { setError(e instanceof StrategyError && e.code === 'version_moved' ? 'Somebody saved other numbers a moment ago, so nothing was saved. Close this and look again.' : message(e)); setState('look') }
  }
  const putBack = async () => { setState('busy'); setError(null); try { await backWithOld(old.current, async () => { if (saved) await strategyApi.save(saved.undo) }); done.current = true; setState('back') } catch (e) { setError(e instanceof StrategyError && e.code === 'version_moved' ? 'Somebody saved other numbers a moment ago, so nothing was taken back. Close this and look again.' : message(e)); setState('saved') } }
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={() => { if (state !== 'busy') onClose(done.current) }} title={state === 'saved' ? 'Saved' : state === 'back' ? 'Taken back' : removes ? `Remove the own limits of ${name}?` : `Save the limits of ${name}?`} subtitle={removes ? 'Then the numbers from above hold here.' : 'Nothing goes to Amazon by this step. No bid that runs now moves.'}
      footer={state === 'saved' || state === 'back' ? <>{state === 'saved' && (saved || old.current) && <Button onClick={() => void putBack()}>Take back</Button>}<span className="ads-grow" /><Button variant="primary" onClick={() => onClose(true)}>Done</Button></> : <><Button heldReason={state === 'busy' ? 'One moment…' : null} onClick={() => onClose(done.current)}>Go back</Button><span className="ads-grow" /><Button variant={removes ? 'danger' : 'primary'} heldReason={state === 'busy' ? 'Saving…' : !may ? (more ? 'To allow more you need the permission for security settings' : 'To write a lowest bid here you need the permission for security settings') : more && !sure ? 'Tick the box first' : null} onClick={() => void save()}>{removes ? 'Remove them' : 'Save'}</Button></>}>
      <div className="ads-col ads-gap">
        <div ref={news} tabIndex={-1} className="ads-news">
          {error && <Banner tone="danger" title={state === 'saved' ? 'One part did not work' : 'Not saved'}>{error}</Banner>}
          {state === 'back' ? <Banner tone="success" title="It is as it was before" /> : state === 'saved' && !error && <Banner tone="success" title="Saved. It holds from the next change on" />}
        </div>
        {state !== 'back' && <>
          {more && state !== 'saved' && <Banner tone="warning" title="Nexus may do more after this">{[...up, ...(higher ? ['how high a bid may go'] : [])].map((x) => x.replace(/^./, (c) => c.toUpperCase())).join(', ')}.</Banner>}
          {look.stays && <Banner tone="info" title="An older limit also holds here">{look.stays}</Banner>}
          {stage && state !== 'saved' && <Banner tone="info" title="Of the stage only the word changes">The harvest, the check of the stage, Claude and the Brain read it. Where the Brain sets the bids alone, they follow at its next look. All other bids, the targets and the plans stay as they are.</Banner>}
          <Table narrow label="Changes" columns={['What', 'Now', state === 'saved' ? 'Saved' : 'New', '']} widths={['34%', '25%', '25%', '16%']} align={[undefined, undefined, undefined, 'right']} rows={rows.map((r) => ({ id: r.id, cells: [<b key="b">{r.what}</b>, r.now, <b key="n">{r.next}</b>, <span key="t">{tag(r.more)}</span>] }))} />
          {gone && moves.length > 0 && <>
            <h4 className="ads-h">{gone.total === 1 ? '1 campaign has a limit of its own, and it changes there' : `${count(gone.total)} campaigns have a limit of their own, and it changes there`}</h4>
            <Table narrow label="Where a limit of its own stands" columns={['Campaign', 'Limit', 'Holds now', 'After this', '']} widths={['36%', '17%', '16%', '17%', '14%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={(every ? moves : moves.slice(0, FEW)).map((m) => moveLine(m, currency)).map((m) => ({ id: m.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{m.campaign}</b><em>{m.own}</em></span>, m.what, m.now, <b key="a">{m.next}</b>, <span key="t">{tag(m.more)}</span>] }))} />
            {!every && gone.total > FEW && <div className="ads-row"><Button size="sm" onClick={() => setEvery(true)}>{moves.length === gone.total ? `Show all ${count(gone.total)}` : `Show the first ${count(moves.length)} of ${count(gone.total)}`}</Button></div>}</>}
          <ul className="ads-small ads-sub">{(preview ? effectLines(rest(changes), preview.readBy, preview.scope.market, preview.affects) : ['Nothing is sent to Amazon by this change.']).map((l) => <li key={l}>{plainWords(l)}</li>)}</ul>
          {more && state !== 'saved' && <Checkbox checked={sure} disabled={state === 'busy'} onChange={(e) => setSure(e.target.checked)} label={higher ? 'I understand: bids can go higher after this.' : 'I understand: Nexus may do more after this.'} />}</>}
      </div>
    </Modal>
  )
}
