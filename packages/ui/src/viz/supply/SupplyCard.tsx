/**
 * SupplyCard — the M size of the supply status (FBA v3 board X01 §5): the card first in every window's Overview
 * (Stock ?product=, Replenishment ?sku=, the Inbound line pop-over, the Outbound FBA SKU window — boards X06, X10, X13).
 *
 *   ┌ Supply status [Out] [Both] own 0 sellable · Amazon cover 4 d ≤ 4.5 d …              ⟲ Supply story ┐
 *   │ OWN · IT-MAIN  [Out] 0 sellable │ ✓ Suggestion ─ ✓ PO-2662 ─ ◉ Inbound ─ ○ Received                 │
 *   │ AMAZON · IT    [Critical] 4 d   │ ⚠ Proposal  ─ ○ Plan    ─ ○ Shipped ─ ⊗ At Amazon               │
 *   │ → Wait · 60 land Fri 18 Dec. Receive and pass QC in Inbound; …                   [Open in Inbound] │
 *   └ 📣 Ads · Amazon IT bids one step down since 12 Dec (stock low). … Read only here.                  ┘
 *
 *   <SupplyCard status={supply} lanes={{ OWN: { name: 'Own · IT-MAIN' }, FBA: { name: 'Amazon · IT + DE' } }}
 *     nextDetail="Receive and pass QC in Inbound; then Outbound proposes 40 to Amazon IT." storyHref="?tab=story" />
 *
 * - Both lanes, ONE next step, ONE button to the page that acts (`status.next.href`). Keyboard: Supply story, the
 *   node links in order, then the one button. Each node says its state in words to a screen reader.
 * - The lanes are worked out from the status (`supplyCardLanes`); a host that knows more (on hand, reserved, dates)
 *   replaces a lane's words or nodes through `lanes`.
 * - Under the Amazon lane, one muted line names the other Amazon pools' units ("+40 at Amazon DE"), from
 *   `status.where.fba.otherPools` (FB-3e): facts only, the lane is judged on its own pool.
 * - The ads line is read only. FBA is read only: no part here changes an Amazon quantity.
 * - Narrow (its own width under 560 px, or `layout="phone"`): lanes stack, nodes two by two, the button full width at
 *   44 px. No hook: a Server Component may use it.
 */
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { AlertTriangle, ArrowRight, Check, Circle, CircleDot, CircleX, ExternalLink, History, Megaphone } from 'lucide-react'
import NextLink from 'next/link'
import { createElement, type ReactNode } from 'react'

import { mergeLabels } from '../../lib/labels'
import { Button } from '../../primitives/Button'
import type { SupplyLinkComponent } from './SupplyCell'
import { SUPPLY_LABELS, type SupplyLabels } from './SupplyLabels'
import { SupplyLevelPill } from './SupplyLevelPill'
import { supplyAdsWords, supplyCardLanes, supplyNextView, type SupplyCardLane, type SupplyNodeState } from './supplyModel'
import './supply.css'

export interface SupplyCardAction {
  /** The button's words. Default "Open in <page>". */
  label?: string
  /** A filled button (the page's one primary step, e.g. "Approve in Outbound"). Default an outlined one. */
  primary?: boolean
  /** Another target than `status.next.href` (e.g. Stock › Insights). */
  href?: string
}

export interface SupplyCardProps {
  status?: SupplyStatus | null
  /** The read is under way. */
  loading?: boolean
  /** The heading. Default "Supply status". */
  title?: ReactNode
  /** The heading level in the window. Default 3. */
  headingLevel?: 2 | 3 | 4
  /** The header's rule words. Default `status.rule`. */
  rule?: ReactNode
  /** Replace a lane's words or nodes (name "Own · IT-MAIN", sub "1 on hand · 1 reserved · 1.2 a day"). */
  lanes?: Partial<Record<'OWN' | 'FBA', Partial<Omit<SupplyCardLane, 'key'>>>>
  /** No FBA lane in the status: not sold through FBA (default) or Amazon's stock not read. */
  fbaMissing?: 'not-sold' | 'not-read'
  /** The next step's bold words. Default `status.next.words` ("Wait · " first when it waits). */
  nextWords?: ReactNode
  /** The sentence after the bold words. */
  nextDetail?: ReactNode
  action?: SupplyCardAction
  /** The ads line's words; `null` hides it. Default from `status.ads`. */
  adsWords?: string | null
  /** The "Supply story" link (the window's L tab). None when not given. */
  storyHref?: string
  /** `phone` forces the narrow look; `auto` (default) follows the card's own width. */
  layout?: 'auto' | 'phone'
  labels?: Partial<SupplyLabels>
  linkAs?: SupplyLinkComponent
  className?: string
}

const NODE_ICON: Record<SupplyNodeState, typeof Check> = { done: Check, now: CircleDot, todo: Circle, late: AlertTriangle, bad: CircleX }

export function SupplyCard(props: SupplyCardProps) {
  const { status, loading, headingLevel = 3, layout = 'auto', className } = props
  const words = mergeLabels(SUPPLY_LABELS, props.labels)
  const Link = props.linkAs ?? (NextLink as unknown as SupplyLinkComponent)
  const H = `h${headingLevel}` as 'h3'
  const title = props.title ?? words.title
  const cls = ['nds-supply-m', layout === 'phone' ? 'is-phone' : '', className ?? ''].filter(Boolean).join(' ')
  const label = typeof title === 'string' ? title : words.title

  if (loading || !status) {
    return (
      <section className={cls} aria-label={label} aria-busy="true">
        <div className="nds-supply-m-h"><H className="nds-supply-m-t">{title}</H><span className="nds-skeleton nds-supply-skel-pill" aria-hidden /></div>
        <p className="nds-vh" role="status">{words.loading}</p>
        <span className="nds-skeleton nds-supply-skel-block" aria-hidden />
        <span className="nds-skeleton nds-supply-skel-block" aria-hidden />
      </section>
    )
  }

  const next = supplyNextView(status, words)
  const lanes = supplyCardLanes(status, words, { fbaMissing: props.fbaMissing }).map((lane) => ({ ...lane, ...(props.lanes?.[lane.key] ?? {}) }))
  const ads = props.adsWords !== undefined ? props.adsWords : supplyAdsWords(status, words)
  const actionHref = props.action?.href ?? next.href
  const actionLabel = props.action?.label ?? (next.pageName ? words.openIn(next.pageName) : null)
  const nothing = !next.page
  const bold = props.nextWords ?? (nothing ? words.nothingToDo : `${next.waits ? `${words.wait} · ` : ''}${next.words}.`)
  const detail = props.nextDetail ?? (nothing ? words.watching : null)

  return (
    <section className={cls} aria-label={label} data-level={status.level}>
      <div className="nds-supply-m-h">
        <H className="nds-supply-m-t">{title}</H>
        <SupplyLevelPill level={status.level}>{words.levels[status.level]}</SupplyLevelPill>
        <span className="nds-supply-where" title={words.whereTitle[status.where.which]}>{words.where[status.where.which]}</span>
        <span className="nds-supply-rule">{props.rule ?? status.rule}</span>
        {props.storyHref && (
          <Button asChild variant="link" size="sm" className="nds-supply-story">
            <Link href={props.storyHref}>
              <History size={13} aria-hidden /> {words.story}
            </Link>
          </Button>
        )}
      </div>

      <div className="nds-supply-lanes">
        {lanes.map((lane) => (
          <div key={lane.key} className="nds-supply-lane">
            <div className="nds-supply-lane-h">
              <span className="nds-supply-lane-n">{lane.name}</span>
              <span className="nds-supply-lane-st">
                {lane.level && <SupplyLevelPill level={lane.level}>{words.levels[lane.level]}</SupplyLevelPill>}
                <span className="nds-supply-cov" data-tone={lane.coverTone}>{lane.cover}</span>
              </span>
              {lane.sub && <span className="nds-supply-lane-sub">{lane.sub}</span>}
            </div>
            <ol className="nds-supply-nodes" aria-label={lane.name}>
              {lane.nodes.map((node, at) => (
                <li key={at} className="nds-supply-node" data-state={node.state}>
                  <span className="nds-supply-node-mark" aria-hidden>{createElement(NODE_ICON[node.state], { size: 14 })}</span>
                  <span className="nds-supply-node-t">
                    <span className="nds-supply-node-l">
                      {node.label}
                      <span className="nds-vh">, {words.nodeStates[node.state]}</span>
                    </span>
                    <span className="nds-supply-node-d">
                      {node.detail.split('\n').map((line, i) => (i === 0 ? line : [<br key={i} />, line]))}
                    </span>
                    {node.href && node.linkWords && (
                      <Link href={node.href} className="nds-supply-node-link">{node.linkWords}</Link>
                    )}
                  </span>
                </li>
              ))}
            </ol>
            {lane.others && <p className="nds-supply-lane-others">{lane.others}</p>}
          </div>
        ))}
      </div>

      <div className="nds-supply-m-next">
        <span className="nds-supply-m-next-ic" aria-hidden><ArrowRight size={16} /></span>
        <p className="nds-supply-m-next-t">
          <b>{bold}</b>
          {detail != null && <> {detail}</>}
        </p>
        {actionHref && actionLabel && (
          <div className="nds-supply-m-next-act">
            <Button asChild variant={props.action?.primary ? 'primary' : 'secondary'} size="sm">
              <Link href={actionHref}>
                {props.action?.primary ? <Check size={13} aria-hidden /> : <ExternalLink size={13} aria-hidden />} {actionLabel}
              </Link>
            </Button>
          </div>
        )}
      </div>

      {ads && (
        <p className="nds-supply-m-ads">
          <Megaphone size={13} aria-hidden /> {ads}
        </p>
      )}
    </section>
  )
}
