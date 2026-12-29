'use client'

/** Short questions of one campaign: a new name, the low bids back, a blocked word, what a listing's rate is. */
import { useEffect, useState } from 'react'
import type { AdsManagerCampaignLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import type { AdsOneBlocked } from '@nexus/shared/ads-one'
import { Banner, Field, SummaryTable } from '@/design-system/components'
import { Input } from '@/design-system/primitives'
import { isEbay, isTest, planOf, type Plan } from '../../_manager/changes'
import { money, whenWords } from '../../_manager/format'
import { SETTER_WORDS, keywordWords } from '../../_manager/levels'
import { NotRead, Reading } from '../../_manager/parts'
import { getJson } from '../../_manager/read'
import type { Outcome } from '../../_manager/send'
import { Ask, useFlow } from '../../_manager/windows/flow'
import { blockPlan, campaignNamePlan, type BlockDo } from '../plans'

interface Own { onClose: () => void; onChanged: (o: readonly Outcome[]) => void }
const parts = (plans: readonly Plan[], name: (i: number) => string) => ({ steps: plans.flatMap((p) => (p.state === 'change' ? [p.step] : [])), out: plans.flatMap((p, i) => (p.state === 'out' ? [{ name: name(i), why: p.why }] : [])) })

export function CampaignNameWindow({ line, onClose, onChanged }: Own & { line: AdsManagerCampaignLine }) {
  const flow = useFlow(onChanged), [name, setName] = useState(line.name), plan = campaignNamePlan(line, name), shop = isEbay(line) ? 'eBay' : 'Amazon'
  return (
    <Ask title="A new name for the campaign" sub={`${shop} gets the new name. All numbers stay.`} yes="Save the name" flow={flow} {...parts([plan], () => line.name)} noun="Campaign" to={shop} onClose={onClose} test={isTest(line)} held={!name.trim() ? 'Type a name first' : plan.state === 'same' ? 'The name is the same as now' : null}>
      <Field label="Name" hint="No two campaigns in a market may have the same name"><Input data-autofocus value={name} maxLength={128} onChange={(e) => setName(e.target.value)} /></Field>
    </Ask>
  )
}

/** The bids that are held very low come back to what they were. */
export function GiveBackWindow({ line, onClose, onChanged }: Own & { line: AdsManagerCampaignLine }) {
  const flow = useFlow(onChanged), low = line.low, [got, setGot] = useState<{ lines: AdsManagerKeywordLine[]; all: number } | null>(null), [error, setError] = useState<string | null>(null)
  useEffect(() => { getJson<{ lines: AdsManagerKeywordLine[]; page: { lines: number } }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'keywords', campaign: line.id, low: 'yes', size: '25', sort: 'spend' })}`).then((a) => setGot({ lines: a.lines, all: a.page.lines })).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }, [line.id])
  const plan = planOf(line, 'onoff', { onoff: 'on' }), who = low ? low.by.name ?? SETTER_WORDS[low.by.kind] : 'Nexus', planned = low?.by.kind === 'plan' || low?.by.kind === 'brain'
  return (
    <Ask title="Give the bids back?" sub={!low ? 'Nexus kept your bids.' : low.by.kind === 'nobody' ? `They are low since ${whenWords(low.since)}. Nexus kept your bids.` : `${who} lowered them, ${whenWords(low.since)}. Nexus kept your bids.`} yes="Give them back" flow={flow} {...parts([plan], () => line.name)} noun="Campaign" to="Amazon" onClose={onClose} test={isTest(line)}>
      {planned && <Banner tone="warning" title={`${who} can lower them again in the next hour`}>It holds them low by its own hours. For a longer time, change its hours or take the campaign out of it.</Banner>}
      {error ? <NotRead what="The low bids" why={error} /> : !got ? <Reading rows={4} label="the low bids" /> : got.lines.length > 0 && <SummaryTable label="Bids" density="roomy" stackOnPhone columns={['Keyword', 'Now', 'Comes back']} align={[undefined, 'right', 'right']} rows={got.lines.slice(0, 8).map((k) => ({ id: k.id, cells: [<b key="k">{keywordWords(k.name)}</b>, money(k.bid?.lowNowCents, k.currency), <b key="n" className="am-new">{money(k.bid?.bidCents, k.currency)}</b>] }))} />}
      {got && got.all > 8 && <span className="am-small am-sub">and {got.all - 8} more</span>}
    </Ask>
  )
}

export function BlockDoWindow({ to, words, line, onClose, onChanged }: Own & { to: BlockDo; words: AdsOneBlocked[]; line: AdsManagerCampaignLine }) {
  const flow = useFlow(onChanged), one = words.length === 1, it = one ? `“${words[0]!.word}”` : `${words.length} words`, shop = isEbay(line) ? 'eBay' : 'Amazon'
  const W = {
    let: { title: `Let ${it} show again?`, sub: `Your ads may show for ${one ? 'it' : 'them'} again. The block goes for ever: to stop ${one ? 'it' : 'them'} later, block ${one ? 'it' : 'them'} anew.`, yes: 'Let it show again', danger: true },
    pause: { title: `Pause the block of ${it}?`, sub: `Your ads may show for ${one ? 'it' : 'them'} until you block again.`, yes: 'Pause the block' }, again: { title: `Block ${it} again?`, sub: `Your ads stop showing for ${one ? 'it' : 'them'}.`, yes: 'Block again' },
  }[to]
  return <Ask {...W} flow={flow} {...parts(words.map((w) => blockPlan(w, line, to)), (i) => words[i]!.word)} noun="Word" to={shop} onClose={onClose} test={isTest(line)}><p className="am-sub">{shop} gets it at once.</p></Ask>
}
