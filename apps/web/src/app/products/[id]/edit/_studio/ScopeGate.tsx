'use client'

import type { ReactNode } from 'react'

import { Banner, ProgressBar } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

import { useStudioScope } from './contracts'
import { studioAccountAccess } from './accountScope'
import { MASTER_SCOPE } from './types'

/**
 * What stands in the way of the chosen place (it is still being found, it failed, no account, no market), or null. The tab
 * host shows it instead of a tab; the Images page stays open and shows it in its board (2026-12-24).
 */
export function useScopeGate(): ReactNode {
  const { scope, destination, accountId, accounts, setAccount } = useStudioScope()
  if (scope === MASTER_SCOPE) return null
  const { primary, selected } = studioAccountAccess(accounts, accountId)
  if (destination.status === 'loading') return <ProgressBar indeterminate ariaLabel="Checking the selected destination" />
  if (destination.status === 'error') return <Banner tone="danger" title="This destination is unavailable"
    action={destination.retry ? <Button size="sm" variant="secondary" onClick={destination.retry}>Try again</Button> : undefined}>{destination.message}</Banner>
  if (!selected) return <Banner tone="neutral" title={accountId ? 'This account is unavailable' : 'Choose an account'}
    action={primary ? <Button onClick={() => setAccount(primary.id)}>Use {primary.label}</Button> : undefined}>
    Select a connected account in the scope controls to continue. Product values will load for that account.
  </Banner>
  if (destination.status !== 'ready') return <Banner tone="neutral">Choose an available market to load this destination.</Banner>
  return null
}
