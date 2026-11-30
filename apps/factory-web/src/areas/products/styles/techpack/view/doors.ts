'use client'

import { useT } from '../../../../../lib/i18n/provider'
import type { StyleTab } from '../../model'
import type { Go } from '../facts'
import { NS, type TechPackCan } from '../model'

/**
 * owr-s4-7 (round 38 techMayPdf / techMayEdit / canGo) — who may use the tab's doors, and where a door goes. Shared by the tab's top and its
 * 11 parts (one rule, one place).
 */
type Who = { can: Pick<TechPackCan, 'make' | 'edit'>; archived: boolean }

/** Who may make a PDF here: the make right, a product that is not archived. */
export const mayMake = (model: Who): boolean => model.can.make && !model.archived
/** Who may place pins and logo rows here: the designer and the owner, never on an archived product. */
export const mayEdit = (model: Who): boolean => model.can.edit && !model.archived
/** Can this person follow a door: a tab they may open, or a window they may use (a tab they cannot open stays plain words). */
export const mayGo = (go: Go, model: Who & { tabs: readonly StyleTab[] }): boolean => ('tab' in go ? model.tabs.includes(go.tab) : mayEdit(model))
/** A tab door's address (the revision in view kept); null for a window. */
export const goHref = (go: Go, model: { prefix: string; styleId: string; revision: { id: string } | null }): string | null =>
  'tab' in go ? `${model.prefix}/products/styles/${encodeURIComponent(model.styleId)}?tab=${go.tab}${model.revision ? `&rev=${encodeURIComponent(model.revision.id)}` : ''}` : null

/** Where a door goes, in words: the tab's name, or "Pins…" / "Logos…". */
export function useWhereWords(): (go: Go) => string {
  const t = useT(NS)
  const tp = useT('products')
  return (go) => ('tab' in go ? tp(`tab.${go.tab}`) : t(go.window === 'pins' ? 'techpack.face.pinsButton' : 'techpack.face.logosButton'))
}
