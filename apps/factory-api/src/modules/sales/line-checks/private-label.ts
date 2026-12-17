import { privateColourFinding, privateLabelFinding } from '@nexus/factory-domain/sales/quote-warnings/rules'
import type { LineCheck, LineFinding } from './index'
import { findingOf, labelsOf } from './warning-facts'

/**
 * Another customer's private-label style (B-W2b-294; follow-up QT1:02 "Quotes refuse another customer's private-label style";
 * PRD-010; Style.brandPartyId, B-W2b-206/227): BLOCKS. Only the brand buys its own style, or a rider of the brand's team
 * (B-W2b-290: a person whose team is the brand). The brand is not named (a reader limited to some customers may not know
 * it). It stops the quote's send and refuses an office order (its plan); a quote started from a template leaves such a
 * line out (./refuse.ts).
 * s2-lines-tabs (the brand wall, D7): and a colour made for another customer on a product of our range (Colourway.brandPartyId), the same
 * rule at the same places; a line whose style is another customer's says that alone.
 */
export const privateLabelCheck: LineCheck = {
  key: 'private-label',
  async run(db, document) {
    if (!document.partyId) return []
    const styles = await db.style.findMany({ where: { id: { in: [...new Set(document.lines.map((line) => line.styleId))] }, brandPartyId: { not: null } }, select: { id: true, code: true, brandPartyId: true } })
    const colourways = await db.colourway.findMany({ where: { id: { in: [...new Set(document.lines.map((line) => line.colourwayId))] }, brandPartyId: { not: null } }, select: { id: true, brandPartyId: true, style: { select: { id: true, code: true } } } })
    if (styles.length === 0 && colourways.length === 0) return []
    const party = await db.party.findUnique({ where: { id: document.partyId }, select: { id: true, teamPartyId: true } })
    if (!party) return []
    const labels = await labelsOf(db, document)
    const findings: LineFinding[] = []
    for (const line of document.lines) {
      const style = styles.find((row) => row.id === line.styleId)
      const colourway = colourways.find((row) => row.id === line.colourwayId)
      const finding = (style ? privateLabelFinding({ seq: line.seq, label: labels.label(line) }, style, party, null) : null) ?? (colourway ? privateColourFinding(line, colourway.style, colourway, party) : null)
      if (finding) findings.push(findingOf('private-label', finding, [line], { styleId: line.styleId }))
    }
    return findings
  },
}
