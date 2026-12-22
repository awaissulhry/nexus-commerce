import { createContext, useContext } from 'react'
import type { Permission } from '@nexus/factory-domain/core/permissions'

/**
 * N33 — what the filter bar needs from outside the list frame: the person's rights, the choices of a field (read through the rows
 * the person may see: factory-api platform/list-filters) and whether this person left the bar of this list open. The Office mounts
 * the real one once (areas/_shared/list-filters, in the Office shell). Without one (a test, a design case, a floor page) no bar is
 * drawn and every list is as before.
 */

export interface FilterChoice {
  readonly value: string
  readonly label: string
  /** Its name per language, when the factory keeps them (a department). */
  readonly names?: Readonly<Record<string, string>> | undefined
}

export interface FilterChoices {
  readonly choices: readonly FilterChoice[]
  /** More match than were read: typing searches on the server. */
  readonly more: boolean
}

export interface ListFilterHost {
  can(permission: Permission): boolean
  choices(list: string, field: string, ask: { readonly q: string; readonly picked: readonly string[]; readonly party?: string | undefined }): Promise<FilterChoices>
  /** Closed until the person opens it; then as they left it, per list, in this browser. */
  readOpen(list: string): boolean
  writeOpen(list: string, open: boolean): void
}

export const ListFilterContext = createContext<ListFilterHost | null>(null)

export const useListFilterHost = (): ListFilterHost | null => useContext(ListFilterContext)
