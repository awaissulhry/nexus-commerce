/**
 * Which law papers a product needs, and how they stand. Clothes and protectors for motorcycles are personal protective equipment
 * in the EU and in the UK: they need a CE test paper. This is a table a person checks, no legal advice. Pure.
 */
export interface PaperCell { t: string; tone: 'ok' | 'warn' | 'bad' | 'off'; sub?: string }
export interface Certificate { id: string; certType: string; standard: string | null; expiresAt: Date | null }
interface Need { product: { ppeCategory: string | null; garmentClass: string | null; impactProtectors: unknown }; type: string | null; certificates: readonly Certificate[]; now: Date }

/** Nexus tells a person this many days before a paper ends. */
export const WARN_DAYS = 60
export const daysTo = (at: Date, now: Date) => Math.ceil((at.getTime() - now.getTime()) / 86_400_000)
export const isTestPaper = (c: Pick<Certificate, 'certType'>) => /^(CE|CE_TEST|EN_|EN\b|PPE|TYPE_EXAM)/i.test(c.certType)
/** Protective by what the product says about itself, never by its name. */
export const isProtective = (n: Pick<Need, 'product' | 'type'>) => !!n.product.ppeCategory || !!n.product.garmentClass || (Array.isArray(n.product.impactProtectors) && n.product.impactProtectors.length > 0) || /PROTECTIVE/i.test(n.type ?? '')
const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' })
const longDay = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/Rome' })

export function papersFor(n: Need): { cell: PaperCell; lead: { words: string; more: string; tone: 'warning' | 'danger' } | null; open: number } {
  const tests = n.certificates.filter(isTestPaper)
  // The newest paper of a kind counts: an old one that a new one replaced is history.
  const best = [...tests].sort((a, b) => (b.expiresAt?.getTime() ?? Infinity) - (a.expiresAt?.getTime() ?? Infinity))[0] ?? null
  if (!best) return isProtective(n) ? { cell: { t: 'CE missing', tone: 'bad', sub: 'it is protective' }, lead: { words: 'The CE test paper is missing', more: 'This is protective clothing: Amazon can ask for the paper in every country of the EU and in the UK. Put it in before that.', tone: 'danger' }, open: 1 } : { cell: { t: 'none asked', tone: 'off' }, lead: null, open: 0 }
  if (!best.expiresAt) return { cell: { t: 'CE', tone: 'ok', sub: 'no end' }, lead: null, open: 0 }
  const left = daysTo(best.expiresAt, n.now)
  if (left <= 0) return { cell: { t: 'CE ended', tone: 'bad', sub: `on ${day(best.expiresAt)}` }, lead: { words: `The CE test paper ended on ${longDay(best.expiresAt)}`, more: 'New pieces need the new paper, and Amazon can ask for it in every country of the EU and in the UK.', tone: 'danger' }, open: 1 }
  if (left <= WARN_DAYS) return { cell: { t: `CE, ${left} ${left === 1 ? 'day' : 'days'}`, tone: 'warn', sub: `ends ${day(best.expiresAt)}` }, lead: { words: `The CE test paper ends in ${left} ${left === 1 ? 'day' : 'days'}`, more: `After ${longDay(best.expiresAt)}, new pieces need the new paper, and Amazon can ask for it. Put it in before that.`, tone: 'warning' }, open: 1 }
  return { cell: { t: 'CE', tone: 'ok', sub: `until ${best.expiresAt.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Europe/Rome' })}` }, lead: null, open: 0 }
}
