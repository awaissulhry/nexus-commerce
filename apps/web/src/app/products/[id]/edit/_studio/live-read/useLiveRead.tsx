'use client'

/**
 * Read live — the channel sheet's hook-up: ONE ⋯ menu item and the drawer. Everything else lives in this folder, so the channel
 * adapter needs a hook call, a menu entry and one element.
 */
import { useMemo, useState, type ReactNode } from 'react'
import type { ChannelSheetRow } from '../sheet/channel/types'
import { LiveReadDrawer, type LiveReadTarget } from './LiveReadDrawer'
import type { AxisLink, NexusVariant, TakeCell } from './liveReadModel'

export function useLiveRead(input: Omit<LiveReadTarget, 'accountId' | 'aliasKey'> & { accountId: string | null | undefined; aliasKey: string | null; rows: readonly ChannelSheetRow[]; /** The language of the sheet's plain columns; a column in another one is named `name@fr`. */ language?: string | null; columns?: ReadonlyArray<{ key: string; label: string }>
  /** Writes cells of one row as one save and one step of Undo, through the sheet's own cell edit. Answers the columns it could not write. */
  takeOver?: (rowId: string, cells: readonly TakeCell[]) => string[]
  /** Why this person cannot change the sheet; null = they can. */
  held?: string | null; onUndo?: () => void }): {
  menuItem: { id: string; label: string; disabled: boolean; description: string; onSelect: () => void }
  element: ReactNode
} {
  const [open, setOpen] = useState(false)
  const alias = input.aliasKey ?? ''
  const mine = useMemo(() => input.rows.filter(row => (row.aliasId ?? '') === alias), [input.rows, alias])
  const parent = mine.find(row => row.parentId === null)
  const links = useMemo<AxisLink[]>(() => {
    const cell = parent?.values?.variationTheme?.value as { axes?: Array<{ axisKey: string; familyKey: string; channelName: string; included: boolean }> } | null | undefined
    return (cell?.axes ?? []).filter(a => a.included).map(a => ({ channelName: a.channelName, familyKey: a.familyKey, axisKey: a.axisKey }))
  }, [parent])
  const nexusVariants = useMemo<NexusVariant[]>(() => mine.filter(row => row.parentId !== null).map(row => ({ sku: row.sku, values: row.axisValues ?? {} })), [mine])
  const nexusContent = useMemo<Record<string, unknown>>(() => Object.fromEntries(Object.entries(parent?.values ?? {}).map(([key, cell]) => [key, cell?.value])), [parent])
  const labels = useMemo(() => Object.fromEntries((input.columns ?? []).map(column => [column.key, column.label])), [input.columns])
  const target = useMemo<LiveReadTarget | null>(() => input.accountId ? { productId: input.productId, channel: input.channel, channelLabel: input.channelLabel,
    marketplace: input.marketplace, accountId: input.accountId, aliasKey: alias } : null, [input.productId, input.channel, input.channelLabel, input.marketplace, input.accountId, alias])
  return {
    menuItem: { id: 'read-live', label: 'Read live…', disabled: !target,
      description: target ? 'See what this listing shows on the channel now, and take over what is right. Nothing is sent.' : 'Choose an account to read the live listing.',
      onSelect: () => setOpen(true) },
    element: target && open ? <LiveReadDrawer open={open} onClose={() => setOpen(false)} target={target} links={links} nexusVariants={nexusVariants} nexusContent={nexusContent} language={input.language} labels={labels}
      takeOver={parent && input.takeOver ? cells => input.takeOver!(parent.rowId, cells) : undefined} held={input.held ?? null} onUndo={input.onUndo} /> : null,
  }
}
