'use client'

/** Searches that more than one campaign of a portfolio wants: who is best, and one press that blocks the word in the others. */
import { useEffect, useState } from 'react'
import { CheckCircle2, Crown, Info } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { EmptyState, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import type { AddResult } from '../../_shared/adsWrite'
import { sendAdd } from '../_manager/adds'
import { count, money } from '../_manager/format'
import { MATCH_WORDS } from '../_manager/levels'
import { Card, Go, GoesTo, NotRead, Reading, Table, KeepFocus } from '../_manager/parts'
import { getJson, noteChange } from '../_manager/read'
import { LeftOut } from '../_manager/windows/flow'
import { bestWords, blocksOf, shortName, type Block, type Cockpit, type Contest } from './pageone'
import { addedWords } from '../../_shared/serverWords'
import { whole } from '../../_shared/whole'

const match = (c: Contest) => MATCH_WORDS[c.matchType.toLowerCase()] ?? c.matchType
export function SharedWords({ cockpit, error, again, currency, held, test, onChanged }: { cockpit: Cockpit | null; error: string | null; again: () => void; currency: string | null; held: string | null; test: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<Contest[] | null>(null), [done, setDone] = useState<ReadonlySet<string>>(new Set()), [most, setMost] = useState(30), key = (c: Contest) => `${c.term}|${c.matchType}`
  if (error && !cockpit) return <NotRead what="The shared words" why={error} again={again} />
  if (!cockpit) return <Reading rows={5} label="the shared words" />
  const list = cockpit.contests, left = list.filter((c) => !done.has(key(c)))
  return <>
    <Card title="Your own campaigns want the same search" sub="Then you pay more than needed. The best place keeps the word, the others block it. Other products may use the same word: that is fine." right={list.length > 0 && <Button size="sm" variant="primary" heldReason={held ?? (left.length ? undefined : 'All are solved')} onClick={() => setOpen(left)}>Solve all {left.length}…</Button>}>
      {!list.length ? <EmptyState title="No word is shared" description="Every search has one campaign of this portfolio." /> : <Table min={880} label="Shared words" density="roomy" stackOnPhone columns={['Search', 'Best place', 'Also in', 'Clicks, 30 days', 'Spend, 30 days', '']} widths={[undefined, undefined, undefined, '100px', '124px', '172px']} align={[undefined, 'left', 'left', 'right', 'right', 'right']} rows={list.slice(0, most).map((c) => {
        const best = c.contenders.find((x) => x.campaignId === c.championCampaignId), rest = c.contenders.filter((x) => x !== best), sum = (f: (x: Contest['contenders'][number]) => number | undefined) => whole(c.contenders, f)
        return { id: key(c), cells: [<Button key="b" variant="link" inline className="am-wrap" onClick={() => setOpen([c])}><span><b>{c.term}</b> · {match(c)}</span></Button>, best ? <span key="t" title={best.campaignName}><Tag tone="positive" className="am-tag1"><span className="am-dots">{shortName(best.campaignName)}</span></Tag></span> : '–', <span key="r" title={rest.map((x) => x.campaignName).join(', ')}>{rest.length > 2 ? `${shortName(rest[0]!.campaignName)} and ${rest.length - 1} more` : rest.map((x) => shortName(x.campaignName)).join(', ')}</span>, count(sum((x) => x.clicks30d)), money(sum((x) => x.spend30dCents), currency), done.has(key(c)) ? <Tag key="x" tone="positive">{test ? 'Blocked, saved' : 'Blocked, on its way'}</Tag> : <Button key="x" size="sm" heldReason={held ?? undefined} onClick={() => setOpen([c])}>Block it in {rest.length === 1 ? 'the other' : `${rest.length} others`}…</Button>] }
      })} />}
      {list.length > most && <div className="am-row"><Button size="sm" onClick={() => setMost(list.length)}>See all {count(list.length)}</Button></div>}
      <p className="am-help"><Info size={14} aria-hidden /><span>Until you solve it, Nexus helps by itself: every quarter of an hour it lowers the bids of the places that are not the best.</span></p>
    </Card>
    {open && <SolveWindow contests={open} currency={currency} held={held} test={test} onClose={() => setOpen(null)} onDone={(cs) => { setDone((d) => new Set([...d, ...cs.map(key)])); onChanged() }} />}
  </>
}

function SolveWindow({ contests, currency, held, test, onClose, onDone }: { contests: Contest[]; currency: string | null; held: string | null; test: boolean; onClose: () => void; onDone: (c: Contest[]) => void }) {
  const [camps, setCamps] = useState<Map<string, AdsManagerCampaignLine> | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState<Array<{ b: Block; r: AddResult }> | null>(null), one = contests.length === 1
  useEffect(() => { const ids = [...new Set(contests.flatMap((c) => c.contenders.map((x) => x.campaignId)))]; getJson<{ lines: AdsManagerCampaignLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', campaign: ids.join(), size: '200', status: 'on,sleeping,paused' })}`).then((a) => setCamps(new Map(a.lines.map((l) => [l.id, l])))).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }, [contests])
  const { blocks, out } = camps ? blocksOf(contests, camps) : { blocks: [], out: [] }
  const send = async () => {
    setBusy(true)
    const left = [...blocks], got: Array<{ b: Block; r: AddResult }> = []
    await Promise.all(Array.from({ length: 3 }, async () => { for (let b = left.shift(); b; b = left.shift()) got.push({ b, r: await sendAdd(b) }) }))
    noteChange(); setBusy(false); setSaid(got.sort((a, b) => Number(a.r.added || a.r.savedOnly) - Number(b.r.added || b.r.savedOnly)))
    const bad = new Set(got.filter((x) => !x.r.added && !x.r.savedOnly).map((x) => x.b.contest)), good = contests.filter((c) => !bad.has(c) && got.some((x) => x.b.contest === c))
    if (good.length) onDone(good)
  }
  const bad = said?.filter((x) => !x.r.added && !x.r.savedOnly).length ?? 0
  return (
    <Modal className="am-win" open onClose={onClose} size="xl" title={said ? [said.length - bad && `${said.length - bad} blocked`, bad && `${bad} refused`].filter(Boolean).join(', ') : one ? `“${contests[0]!.term}”` : `Solve ${contests.length} shared words`} subtitle={said ? undefined : 'The best place keeps the word. In the other places it is blocked, exact.'}
      footer={said ? <><KeepFocus /><span className={`am-check ${bad ? 'warn' : 'ok'}`}>{bad ? <Info size={15} aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}<span>{test ? 'Test mode: nothing went to Amazon.' : 'You let a word show again in “Blocked words” of the campaign.'}</span></span><span className="am-grow" /><Button variant="primary" onClick={onClose}>Done</Button></> : <><GoesTo to={test ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={held ?? (error ? 'The campaigns could not be read' : !camps ? 'Reading the campaigns' : blocks.length ? null : 'There is nothing that can be blocked')} onClick={() => void send()}>Block in {blocks.length} {blocks.length === 1 ? 'place' : 'places'}</Go></>}>
      {said ? <SummaryTable label="What happened" density="roomy" stackOnPhone columns={['Search', 'Blocked in', 'What happened', 'Why']} align={[undefined, 'left', undefined, 'left']} rows={said.map((x, i) => ({ id: String(i), cells: [<b key="b">{x.b.contest.term}</b>, x.b.campaign.campaignName, <Tag key="t" tone={x.r.added ? 'positive' : x.r.savedOnly ? 'warning' : 'danger'}>{x.r.added ? 'Blocked' : x.r.savedOnly ? 'Only in Nexus' : 'Refused'}</Tag>, <span key="y" className="am-sub">{addedWords(x.r)}</span>] }))} /> : (
        <div className="am-col am-gap">
          {error && <NotRead what="The campaigns" why={error} />}{out.length > 0 && <LeftOut out={out} />}
          {contests.slice(0, 12).map((c) => <div key={`${c.term}${c.matchType}`}>{!one && <h4 className="am-h">“{c.term}”, {match(c).toLowerCase()}</h4>}<SummaryTable label={c.term} density="roomy" stackOnPhone columns={['Campaign', 'Views', 'Clicks', 'Spend', 'Sales', 'Why']} widths={[undefined, '84px', '72px', '118px', '118px', '25%']} align={[undefined, 'right', 'right', 'right', 'right', 'left']} rows={[...c.contenders].sort((a, b) => Number(b.campaignId === c.championCampaignId) - Number(a.campaignId === c.championCampaignId)).map((x) => { const best = x.campaignId === c.championCampaignId, why = bestWords(c.championReason).split(','); return { id: x.campaignId, cells: [<span key="n" className="am-lv">{best && <Crown size={14} aria-label="Best place" />}<b title={x.campaignName}>{shortName(x.campaignName)}</b></span>, count(x.impressions30d), count(x.clicks30d), money(x.spend30dCents, currency), money(x.sales30dCents, currency), best ? <span key="t" className="am-two"><span><Tag tone="positive">Best: {why[0]!.replace(/^./, (x) => x.toLowerCase())}</Tag></span>{why.length > 1 && <em>{why.slice(1).join(',').trim()}</em>}</span> : <span key="t" className="am-sub">Is blocked here then</span>] } })} /></div>)}
          {contests.length > 12 && <span className="am-small am-sub">and {count(contests.length - 12)} more words, in the same way</span>}
        </div>
      )}
    </Modal>
  )
}
