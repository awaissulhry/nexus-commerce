import { inWords, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import type { CommandTx } from '../../../core/command'
import { styleBrandWhere } from '../../product/styles/store'
import type { ListRow } from './store'

/**
 * What a price of a list may name, asked by EVERY write of one (its prices, its prices with days, its size surcharges): a product of the list's
 * company or of every company that the writer sees, and a colour of it. A product they do not see is refused as one that nobody has: the same
 * words, and none of its sizes, colours or state.
 */

export interface TargetStyle {
  readonly id: string
  readonly code: string
  readonly companyId: string | null
  readonly status: string
  readonly sizes: readonly string[]
}

/** The products these rows name (null: every product), and an issue for each that is not there for this writer. */
export async function stylesFor(tx: CommandTx, actor: Actor, list: Pick<ListRow, 'companyId'>, styleIds: readonly (string | null)[], at: (index: number) => string): Promise<{ issues: Issue[]; styles: Map<string, TargetStyle> }> {
  const wanted = [...new Set(styleIds.flatMap((id) => (id !== null && isUuid(id) ? [id] : [])))]
  const found = wanted.length === 0 ? [] : await tx.style.findMany({ where: { AND: [{ id: { in: wanted } }, styleBrandWhere(actor, PRICE_LISTS_VIEW)] }, select: { id: true, code: true, companyId: true, status: true, sizes: true } })
  const styles = new Map<string, TargetStyle>(found.map((row) => [row.id, row]))
  const issues: Issue[] = []
  for (const [index, styleId] of styleIds.entries()) {
    if (styleId === null) continue
    const style = styles.get(styleId)
    if (!style || (style.companyId !== null && style.companyId !== list.companyId)) issues.push({ path: `${at(index)}/styleId`, ...inWords(list.companyId === null ? 'A list of every company prices styles of every company.' : "Not a style of the list's company.", list.companyId === null ? 'Un listino di tutte le aziende ha i prezzi dei prodotti di tutte.' : 'Non è un prodotto dell’azienda del listino.') })
  }
  return { issues, styles }
}

/** What is wrong with the products and colours these prices name: not there, archived, not a colour of it (a price that is removed may name an archived one). */
export async function targetIssues(tx: CommandTx, actor: Actor, list: Pick<ListRow, 'companyId'>, rows: readonly { readonly styleId: string; readonly colourwayId: string | null; readonly unitPrice: string | null }[], at: (index: number) => string): Promise<Issue[]> {
  const { issues, styles } = await stylesFor(tx, actor, list, rows.map((row) => row.styleId), at)
  const refused = new Set(issues.map((issue) => issue.path))
  const colourwayIds = [...new Set(rows.flatMap((row) => (row.colourwayId ? [row.colourwayId] : [])))].filter(isUuid)
  const colourways = new Map((colourwayIds.length === 0 ? [] : await tx.colourway.findMany({ where: { id: { in: colourwayIds } }, select: { id: true, styleId: true, status: true } })).map((row) => [row.id, row]))
  for (const [index, row] of rows.entries()) {
    const style = styles.get(row.styleId)
    if (!style || refused.has(`${at(index)}/styleId`)) continue
    if (row.unitPrice !== null && style.status === 'ARCHIVED') issues.push({ path: `${at(index)}/styleId`, ...inWords(`${style.code} is archived: it is not priced.`, `${style.code} è archiviato: non prende un prezzo.`) })
    if (row.colourwayId === null) continue
    const colourway = colourways.get(row.colourwayId)
    if (!colourway || colourway.styleId !== style.id) issues.push({ path: `${at(index)}/colourwayId`, ...inWords(`Not a colourway of ${style.code}.`, `Non è un colore di ${style.code}.`) })
    else if (row.unitPrice !== null && colourway.status !== 'ACTIVE') issues.push({ path: `${at(index)}/colourwayId`, ...inWords(`Not an active colourway of ${style.code}.`, `Non è un colore attivo di ${style.code}.`) })
  }
  return issues
}
