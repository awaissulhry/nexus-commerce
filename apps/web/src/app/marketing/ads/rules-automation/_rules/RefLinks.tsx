'use client'

/**
 * One kind of what a rule works on (`scope`) or changed in 7 days (`changed`): none → a dash, one → its link, several → a
 * count that opens the list, with the TRUE total (the API lists up to 100 and counts them all). A rule bound to no ad group
 * works on every one of its campaigns: "All". The Bids page and the rules of Keyword Harvest draw it.
 */
import { Tag, Tooltip } from '@/design-system/primitives'
import { EntityLinks, type EntityLinkComponent } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import { REF_NOUN, allAdGroups, isBrain, worksOn, type BidRuleRow, type RefKind } from '../bid/rules/bidRulesModel'

const WorkspaceLink = Link as unknown as EntityLinkComponent

export function RefLinks({ row, kind, set, listLabel, returnFocus }: {
  row: BidRuleRow
  kind: RefKind
  set: 'scope' | 'changed'
  listLabel: string
  returnFocus?: () => void
}) {
  if (set === 'scope' && kind === 'adGroups' && allAdGroups(row)) {
    return <Tooltip label="Every ad group of its campaigns" portal><span tabIndex={-1}><Tag>All</Tag></span></Tooltip>
  }
  const { items, total } = worksOn(row, kind, set)
  const label = set === 'scope' && kind === 'campaigns' && row.scope.all && !isBrain(row) ? `Whole market: ${listLabel}` : listLabel
  return <EntityLinks items={items} total={total} noun={REF_NOUN[kind]} linkAs={WorkspaceLink} listLabel={label} returnFocus={returnFocus} />
}
