'use client'

/**
 * Bulk operations › Edit in bulk — the "Editing" bar (plan §3.2, board "Amazon IT"): the DS `ScopeBar` menu (Shared product ·
 * each channel; a disconnected channel held with its reason) and, on its right, the studio's own controls: Account (only
 * when the channel has 2 or more accounts on the market), Market (a one-language market names its language: "IT · Italy ·
 * Italian"), and one Language list when the scope has 2 or more languages. The rules are `bulkOpsScope.ts`.
 */
import { useMemo } from 'react'
import { Listbox } from '@/design-system/components'
import { ScopeBar } from '@/design-system/patterns'
import { accountChoices, accountInUse, activeScopeId, bulkScopeItems, languageChoices, marketChoices, scopeLocale, withAccount, withLanguage, withMarket, withScope, type ScopeWorld } from './bulkOpsScope'
import type { BulkOpsQuery } from './bulkOpsQuery'

export interface BulkOpsScopeBarProps {
  world: ScopeWorld
  query: BulkOpsQuery
  onQuery: (next: BulkOpsQuery) => void
}

export function BulkOpsScopeBar({ world, query, onQuery }: BulkOpsScopeBarProps) {
  const items = useMemo(() => bulkScopeItems(world), [world])
  const scope = query.scope
  const languages = languageChoices(world, query)
  const locale = scopeLocale(world, query)
  const right = (
    <>
      {scope.kind === 'channel' && <>
        {accountChoices(world, scope.channel, scope.market).length > 1 && (
          <Listbox size="sm" width="auto" ariaLabel="Account" placeholder="Choose account"
            options={accountChoices(world, scope.channel, scope.market)}
            value={accountInUse(world, scope.channel, scope.market, scope.accountId) ?? undefined}
            onChange={(accountId) => onQuery(withAccount(query, accountId))} />
        )}
        <Listbox size="sm" width="auto" ariaLabel="Market" placeholder="Market"
          options={marketChoices(world, scope.channel)} value={scope.market}
          onChange={(market) => onQuery(withMarket(query, market))} />
      </>}
      {languages.length > 1 && (
        <Listbox size="sm" width="auto" ariaLabel="Language" placeholder="Language"
          options={languages} value={locale ?? undefined}
          onChange={(next) => onQuery(withLanguage(query, next))} />
      )}
    </>
  )
  // The studio's workspace scope bar (`nds-workspace-scope`): its controls wrap to a line of their own on a narrow screen.
  return <ScopeBar variant="menu" className="nds-workspace-scope" label="Editing" items={items} active={activeScopeId(query)} onChange={(id) => onQuery(withScope(query, id, world))} right={right} />
}
