'use client'

/**
 * The window of one rule, the same on every page: its name and mode, the tabs, "How it runs" and "Where it may act" with one
 * "Look and save", the archive, the news. What stands in a tab comes from the page (`tabs`, `body`).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, Pencil, ShieldAlert, ShieldCheck, Undo2 } from 'lucide-react'
import { Banner, Card } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Wraps } from '../../_parts/Wraps'
import type { ScopeOptionsAnswer } from '../_shared/scopeFilter/scopeFilterModel'
import { useRead } from '../dayparting/_data/api'
import { makerHref } from '../_maker/kinds'
import type { StoredAnswer } from '../_maker/draft'
import type { SavedKind } from '../_maker/OpenMaker'
import { relWords } from '../bid/_shared/format'
import { whenSaid } from '../bid/_shared/plain'
import { MODE_WORD, reasonSaid, holdsOf, plural, type BidMode, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { nowWords } from './ruleLines'
import { makerOf, type RulePage } from './page'
import type { StoredRule } from './ruleSettings'
import { Refs, RuleModes, RuleWhere } from './RuleParts'
import type { RuleTasks } from './useRuleTasks'
import { coverOf, pickedIn, sameWhere, scopeOf, whereChanges, whereOf, whereOpen, type WhereDraft } from './where'

export interface RuleTabDef { id: string; label: string; count?: number }
export interface RuleFrameProps {
  page: RulePage
  rule: BidRuleRow; tab: string; onTab: (t: string) => void; nav: DetailNav; tasks: RuleTasks
  /** Why the mode, the place and the archive cannot be used, or null. */
  held: string | null
  /** What was just saved here, with the way back. */
  news?: ReactNode
  onClose: () => void; returnFocusTo?: () => HTMLElement | null
  tabs: RuleTabDef[]
  /** A tab that is not "What it does": its body and its foot. */
  body?: ReactNode; foot?: ReactNode
  /** "What it does": in plain words, what is true now, all settings (`stored`: the rule as it is saved). */
  what: (x: { stored: StoredRule | null; /** The whole answer, with what the maker reads in it. */ answer: StoredAnswer | null; storedError: string | null; again: () => void; mode: BidMode }) => { plain: ReactNode; now: ReactNode; settings: ReactNode; /** What it works on, when the page says it in its own way: then nothing is picked here. */ where?: ReactNode }
  /** The page has the whole rule already and says itself what it works on (`what().where`): nothing more is read here. */
  ownWhere?: boolean
  /** A rule that is changed elsewhere (eBay): the button in place of "Change the rule", and in place of "Archive…". */
  elsewhere?: { change: ReactNode; list: ReactNode }
  /** Said once after the maker saved it. */
  saved: SavedKind | null; onSavedSeen: () => void
}

export function RuleFrame(p: RuleFrameProps) {
  const { rule: r, page, tab, elsewhere } = p, here = !elsewhere, what = tab === 'what'
  const stored = useRead<{ rule: StoredRule }>(here && !p.ownWhere ? `automation-rules/${encodeURIComponent(r.id)}` : null, { keep: false }), options = useRead<ScopeOptionsAnswer>(here && what && !p.ownWhere ? 'scope-options' : null)
  const [mode, setMode] = useState<BidMode | null>(null), [where, setWhere] = useState<WhereDraft | null>(null)
  const was = useMemo(() => (stored.data && options.data ? whereOf(stored.data.rule, options.data) : null), [stored.data, options.data])
  const set = page.shown(r, {}).set, moved = !!(was && where && !sameWhere(was, where)), next = mode && mode !== set ? mode : null, n = (next ? 1 : 0) + (moved ? 1 : 0)
  const look = () => {
    const place = moved && was && where && options.data ? { id: r.id, name: r.name, was: scopeOf(was), next: scopeOf(where), lines: whereChanges(r.id, r.name, was, where, options.data, marketName) } : null
    void p.tasks.askModes(next ? { [r.id]: next } : {}, place)
  }
  const less = r.mode.acts !== r.mode.set, camps = r.scope.counts.campaigns, change = makerHref(makerOf(page, r), { ruleId: r.id })
  const why = p.held ?? (!n ? 'Nothing changed' : where && whereOpen(where) ? 'Pick where it may act first' : null)
  const note = page.note(r), holds = holdsOf(r.mode)
  const x = what ? p.what({ stored: stored.data?.rule ?? null, answer: stored.data as unknown as StoredAnswer | null, storedError: stored.error, again: () => void stored.again(), mode: mode ?? set }) : null
  const covers = where && options.data && stored.data ? coverOf(where, pickedIn(stored.data.rule), options.data).hit : null
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={<Wraps>{r.name}</Wraps>} subtitle={<Wraps>{page.says(r)}</Wraps>} nav={p.nav} activeTab={tab} onTabChange={p.onTab} tabs={p.tabs}
      meta={<>{r.archived ? <Tag>Archived</Tag> : <Tag tone={r.mode.set === 'AUTO' && !less ? 'positive' : 'info'}>{MODE_WORD[r.mode.set]}</Tag>}{less && !r.archived && <Tag tone="warning">{nowWords(r.mode)}</Tag>}<Tag>{r.market ? marketName(r.market) : 'All markets'}</Tag>{here ? <Tag>{r.scope.all ? 'Whole market' : plural(camps, 'campaign')}</Tag> : <Tag>eBay</Tag>}{r.scope.product && <Tag>{r.scope.product.name}</Tag>}</>}
      actions={r.archived ? <Button size="sm" variant="primary" heldReason={p.held} onClick={() => p.tasks.askRestore([r])}><ArchiveRestore size={13} aria-hidden /> Bring back…</Button>
        : elsewhere ? elsewhere.change : p.held ? page.looks ? <Button size="sm" asChild><AdsLink href={change}>Look at the rule</AdsLink></Button> : <Button size="sm" heldReason={p.held}><Pencil size={13} aria-hidden /> Change the rule</Button> : <Button size="sm" asChild><AdsLink href={change}><Pencil size={13} aria-hidden /> Change the rule</AdsLink></Button>}
      footer={!what ? p.foot : r.archived ? undefined : <>{elsewhere ? elsewhere.list : <Button variant="danger-outline" heldReason={p.held} onClick={() => p.tasks.askArchive([r])}><Archive size={13} aria-hidden /> Archive…</Button>}<span className="ads-grow" />{n > 0 && <span className="ads-sub">Not saved</span>}<Button variant="primary" heldReason={why} onClick={look}>Look and save…</Button></>}>
      {p.news && <div className="ads-b-news">{p.news}</div>}
      {!what ? p.body : <div className="ads-col ads-gap">
        {p.saved && <Banner tone="success" title={p.saved === 'created' ? 'The rule is made' : 'Your changes are saved'} onDismiss={p.onSavedSeen} action={p.saved === 'created' ? <Button size="sm" onClick={() => { p.onSavedSeen(); p.tasks.askArchive([r]) }}><Undo2 size={13} aria-hidden /> Take back…</Button> : undefined}>
          {p.saved === 'created' ? `${r.nextRunAt ? `Its first check is ${relWords(r.nextRunAt)}${r.schedule ? `, then: ${r.schedule.toLowerCase()}` : ''}. ` : 'It is off: it checks nothing. '}Take back = it goes to the archive.` : r.nextRunAt ? `It works with them from its next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'It is off: it checks nothing.'}</Banner>}
        {less && !r.archived && <Banner tone="warning" icon={<ShieldAlert size={18} aria-hidden />} title={`Set to ${MODE_WORD[r.mode.set]}. ${nowWords(r.mode)}`} action={again(page, r, mode) && !p.held ? <Button size="sm" onClick={() => void p.tasks.askModes({ [r.id]: 'AUTO' })}>Pick Auto again…</Button> : undefined}>{holds.map((h) => <span key={h.label} className="ads-b-block">{reasonSaid(h)}</span>)}</Banner>}
        {!less && note && holds[0] && <Banner tone="info" icon={<ShieldCheck size={18} aria-hidden />} title={holds[0].kind === 'brain' ? note.text.replace('Brain in', 'The Brain decides in').replace(/ of (\d+)$/, ' of its $1 campaigns') : note.text}>{holds.map((h) => <span key={h.label} className="ads-b-block">{reasonSaid(h)}</span>)}{holds[0].kind === 'brain' && 'There a yes only gives the idea to the Brain, for 7 days.'}</Banner>}
        <div className="ads-b-plain"><h4>In plain words</h4>{x!.plain}</div>
        {x!.now}
        <h4 className="ads-h">How it runs</h4><RuleModes page={page} rule={r} mode={mode ?? set} held={p.held} onMode={setMode} />
        {p.ownWhere ? x!.where : was && options.data && stored.data ? <RuleWhere rule={r} draft={where ?? was} picked={pickedIn(stored.data.rule)} options={options.data} held={p.held ?? (r.archived ? 'Bring the rule back first' : null)} changeHref={change} onDraft={setWhere} />
          : here && <Card header="Where it may act" headingLevel={3}>{options.error ? <NotRead what="The lists of campaigns" onRetry={() => void options.again()}>The rule works as before. <Refs row={r} set="scope" /></NotRead> : <Skeleton height={60} />}</Card>}
        {covers === 0 && <p className="ads-b-bad" role="status">With this choice it can do nothing: no campaign fits.</p>}
        {x!.settings}
      </div>}
    </DetailModal>
  )
}
/** A rule that is set to Auto and waits to be picked on Auto once more. */
const again = (page: RulePage, r: BidRuleRow, mode: BidMode | null) => r.mode.set === 'AUTO' && page.shown(r, {}).set !== 'AUTO' && mode !== 'AUTO' && !page.closed(r, 'AUTO')
