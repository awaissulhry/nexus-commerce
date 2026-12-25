'use client'

/**
 * The page behind the seven addresses of the maker (kinds.ts `MAKER_PATH`):
 *
 *   …/bid/new-bid              a new rule; `?market=IT` starts it in that market
 *   …/bid/new-bid?ruleId=<id>  the same page with a stored rule
 *   …/bid/new-bid?copy=<id>    a new rule that starts as a copy of a stored one
 *   …/budget/new-budget?campaigns=<id>,<id>   a new rule with these campaigns
 *
 * A stored rule that cannot be read is never shown as an empty page: a save would then write over it.
 */
import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { RotateCw } from 'lucide-react'
import { RULE_KINDS } from '@nexus/shared/ads-rule-maker'
import { EmptyState } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, useWhere } from '../../_frame'
import { ReadingLines } from '../../_parts/states'
import { useRead } from './api'
import type { StoredAnswer } from './draft'
import { KINDS, listHref, makerHref, type RuleKind } from './kinds'
import { RuleMaker } from './RuleMaker'

/** The kind a stored rule really is: the address may be of another one (an old link, a list that shows two kinds). */
export function kindOfRule(a: StoredAnswer): RuleKind | null {
  const type = a.builderView?.slug ?? (Array.isArray(a.rule.actions) ? (a.rule.actions[0] as { type?: unknown } | undefined)?.type : null)
  return RULE_KINDS.find((k) => k === type) ?? null
}
const MARKET = /^[A-Z]{2}$/

export function RuleMakerPage({ kind }: { kind: RuleKind }) {
  const q = useSearchParams(), router = useRouter(), where = useWhere()
  const ruleId = q.get('ruleId'), copy = q.get('copy'), id = ruleId ?? copy
  const stored = useRead<StoredAnswer>(id ? `automation-rules/${encodeURIComponent(id)}` : null)
  const asked = q.get('market') ?? '', one = where.choice.markets?.length === 1 ? where.choice.markets[0].toUpperCase() : ''
  const market = MARKET.test(asked) ? asked : MARKET.test(one) && where.has('AMAZON', one) ? one : ''

  const is = stored.data?.rule ? kindOfRule(stored.data) : null, elsewhere = is != null && is !== kind
  useEffect(() => { if (elsewhere) router.replace(ruleId ? makerHref(is, { ruleId }) : `${makerHref(is)}?copy=${encodeURIComponent(copy ?? '')}`) }, [elsewhere, is, ruleId, copy, router])

  const k = KINDS[kind], back = listHref(kind)
  if (id && (stored.state === 'notRead' || (stored.data && !stored.data.rule))) return (
    <AdsPage crumb="Change rule" title="Change rule">
      <div className="ads-card">
        <EmptyState icon={<RotateCw size={22} />} title="This rule could not be read" description="It is not lost and it runs as before. Nexus shows no empty page here, so you cannot overwrite it by mistake."
          action={<span className="ads-row"><Button asChild><AdsLink href={back}>Back to my rules</AdsLink></Button><Button variant="primary" onClick={stored.again}>Read again</Button></span>} />
      </div>
    </AdsPage>
  )
  if ((id && (!stored.data || elsewhere)) || (!id && !where.ready)) return <AdsPage crumb={ruleId ? 'Change rule' : 'New rule'} title={ruleId ? 'Change rule' : k.title} subtitle={k.sub}><ReadingLines rows={7} label="the rule" /></AdsPage>
  // Its own key for each: "Copy this rule" keeps the address of the page, and must not keep the rule that was open.
  return ruleId ? <RuleMaker key={`rule ${ruleId}`} kind={kind} stored={stored.data!} /> : <RuleMaker key={`new ${copy ?? ''}`} kind={kind} copy={copy ? stored.data! : undefined} market={market} pick={(q.get('campaigns') ?? '').split(',').filter(Boolean)} />
}
