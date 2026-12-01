import type { MenuItemDef } from '@nexus/ui/components'
import { said, type Say } from '../../terms/model'
import type { TermsTabActions, TermsTabModel } from '../../terms/tab'
import { commercialMoreItems } from './CommercialSection'
import { holdMoreItems } from './HoldSection'

/**
 * owr-s2-39b step 5 (look round 7 C-O10d; prototype rec.js:238-243 Terms: Hold and Commercial terms draw no ⋯ and Commercial terms no
 * act; the Owner's D12 rule: an act the design has no place for lives in ONE More actions menu, never dropped) — the Terms tab's lines of
 * the record's ONE More actions menu (the band's ⋯), on the Terms tab only: a heading per section (Hold · Commercial terms) over the SAME
 * items its head held (holdMoreItems, commercialMoreItems), a rule between the two; a section with nothing says nothing. Pure.
 */
export function termsMoreLines(model: TermsTabModel, actions: TermsTabActions | undefined, say: Say): MenuItemDef[] {
  const groups = [
    { id: 'hold', title: say(said('sales-customers-depth:hold.title')), items: holdMoreItems(model, actions, say) },
    { id: 'commercial', title: say(said('terms.title')), items: commercialMoreItems(model, actions, say) },
  ]
  const out: MenuItemDef[] = []
  for (const group of groups) {
    if (group.items.length === 0) continue
    if (out.length > 0) out.push({ id: `terms-sep-${group.id}`, separator: true })
    out.push({ id: `terms-head-${group.id}`, heading: true, label: group.title }, ...group.items.map((item) => ({ ...item, id: `terms-${group.id}-${item.id}` })))
  }
  return out
}
