import { can } from '@nexus/factory-domain/core/permissions'
import type { SummaryQuery, SummaryView } from '@nexus/factory-domain/product/release/contracts'
import { GATE_ITEMS, releaseGate, type GateItem } from '@nexus/factory-domain/product/release/gate'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { dayToSay, groupToday } from '../../../core/today'
import { contextOf, REVISION_COLUMNS, STYLE_COLUMNS } from '../bom/store'
import { loadGate, readScopeRow, type Reader } from './facts'
import { styleScope } from '../styles/store' // B-PR-10
import { serverClock } from '../../../core/time'

/**
 * owr-s4-20c (look round 4 SP-3 c; design prod.js:84 one warning row per thing for every reader of Before release): the draft's blockers —
 * the things the ONE count counts — in the gate's item order, at the item level (its finding's code and the size / field it names; whether
 * it names a BOM line, a routing step or a colourway). The words a reader without the BOM may read; never a message, a line or a step.
 */
export function thingsOf(items: readonly GateItem[]): NonNullable<SummaryView['styles'][number]['things']> {
  return [...items]
    .sort((a, b) => GATE_ITEMS.indexOf(a.code) - GATE_ITEMS.indexOf(b.code))
    .flatMap((item) =>
      item.findings
        .filter((finding) => finding.severity === 'BLOCKER')
        .map((finding) => ({ item: item.code, code: finding.code, size: finding.cell.size, field: finding.cell.field, named: finding.cell.lineId !== null || finding.cell.stepId !== null || finding.cell.colourwayId !== null })),
    )
}

/**
 * The styles list's completeness column and the side panel's compact check (B-W2b-231; PRD-232; design products.styles
 * `styles.grid` "Release blockers (count; completeness % W2b)" and the side panel "Release check, compact: '3 things before
 * release' with the first one linked"): for up to 25 styles the reader may see (product.styles.view over each style's
 * company; the others are left out), the newest DRAFT revision checked now, else the RELEASED one with the score stored at its
 * release. Counts and item words only: a finding's detail is the Release modal's (product.bom.view).
 */
export async function releaseSummary(caller: CommandCaller, query: SummaryQuery): Promise<SummaryView> {
  const actor = actorOf(contextOf(caller))
  return caller.withClient(async (client) => {
    const today = await groupToday(client, serverClock.now())
    const styles = (await client.style.findMany({ where: { id: { in: [...query.styleIds] } }, select: STYLE_COLUMNS })).filter((style) => can(actor, PRODUCT_STYLES_VIEW, styleScope(style))) // B-PR-10: its brand too
    const byId = new Map(styles.map((style) => [style.id, style]))
    const rows: SummaryView['styles'] = []
    for (const styleId of query.styleIds) {
      const style = byId.get(styleId)
      if (!style) continue
      const revisions = await client.styleRevision.findMany({ where: { styleId, status: { in: ['DRAFT', 'RELEASED'] } }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } })
      const draft = revisions.find((revision) => revision.status === 'DRAFT')
      const released = revisions.find((revision) => revision.status === 'RELEASED')
      if (draft) {
        const gate = releaseGate((await loadGate(client, style, draft, { today: dayToSay(today, style.companyId), actor: null })).facts)
        const open = gate.items.filter((item) => item.state === 'BLOCKED' || item.state === 'WARNING')
        const first = open.find((item) => item.state === 'BLOCKED') ?? open[0]
        rows.push({
          styleId,
          code: style.code,
          revision: { id: draft.id, revision: draft.revision, status: draft.status },
          checked: true,
          completenessPct: gate.completenessPct,
          blockers: gate.blockers.length,
          warnings: gate.warnings.length,
          first: first ? { code: first.code, state: first.state, message: first.message, fix: first.fix } : null,
          open: open.length,
          things: thingsOf(gate.items), // owr-s4-20c
        })
      } else if (released) {
        rows.push({
          styleId,
          code: style.code,
          revision: { id: released.id, revision: released.revision, status: released.status },
          checked: false,
          completenessPct: (await readScopeRow(client, released.id)).completenessPct,
          blockers: 0,
          warnings: 0,
          first: null,
          open: 0,
        })
      } else {
        rows.push({ styleId, code: style.code, revision: null, checked: false, completenessPct: null, blockers: 0, warnings: 0, first: null, open: 0 })
      }
    }
    return { date: dayToSay(today), styles: rows }
  })
}

/**
 * owr-s4-14b (look SP-2; design prod.js:37 prodState, :48 the list's chips "Drafts" · "Ready for release"): which DRAFT products would
 * release now — the newest DRAFT revision's gate has no blocker (the domain's `releasable`: a warning never holds a release). A
 * product with no draft revision is not ready (it still needs its first draft). The list's Drafts (ready: false) and Ready for
 * release (ready: true) read it, so the two are disjoint and their counts add up to the drafts. The same count of blockers is "n
 * things before release" on the list, the band and the Overview (the summary above).
 */
export async function releasableStyles(client: Reader, styleIds: readonly string[]): Promise<Set<string>> {
  const ready = new Set<string>()
  if (styleIds.length === 0) return ready
  const today = await groupToday(client, serverClock.now())
  const styles = await client.style.findMany({ where: { id: { in: [...styleIds] } }, select: STYLE_COLUMNS })
  for (const style of styles) {
    const draft = await client.styleRevision.findFirst({ where: { styleId: style.id, status: 'DRAFT' }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } })
    if (!draft) continue
    const gate = releaseGate((await loadGate(client, style, draft, { today: dayToSay(today, style.companyId), actor: null })).facts)
    if (gate.blockers.length === 0) ready.add(style.id)
  }
  return ready
}
