/**
 * Which law papers a product needs, and how they stand. Clothes and protectors for motorcycles are personal protective equipment
 * in the EU and in the UK: they need a CE test paper. This is a table a person checks, no legal advice. Pure.
 */
export interface PaperCell { t: string; tone: 'ok' | 'warn' | 'bad' | 'off'; sub?: string }
export interface Certificate { id: string; certType: string; standard: string | null; expiresAt: Date | null; level?: string | null; issuedAt?: Date | null; colours?: string[]; replacedAt?: Date | null; deletedAt?: Date | null }
interface Gear { ppeCategory: string | null; garmentClass: string | null; impactProtectors: unknown }
interface Need { product: Gear; type: string | null; certificates: readonly Certificate[]; /** The colours of the product: a paper can be for some of them only. */ colours?: readonly string[]; warnDays?: number; now: Date }

/** Nexus tells a person this many days before a paper ends, when the business chose nothing else. */
export const WARN_DAYS = 60
const dayIn = (d: Date) => Date.parse(`${d.toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' })}T00:00:00Z`)
/** Days from today to the last day of a paper, on the calendar in Italy. 0 = today is the last day, and the paper is still good; under 0 it ended. */
export const daysTo = (at: Date, now: Date) => Math.round((dayIn(at) - dayIn(now)) / 86_400_000)
/** Protectors have a paper of their own (EN 1621): it is not the paper of the garment. */
export const isTestPaper = (c: Pick<Certificate, 'certType'>) => c.certType !== 'EN_1621' && /^(CE$|CE_|EN_|PPE|TYPE_EXAM)/i.test(c.certType)
export const counts = (c: Pick<Certificate, 'replacedAt' | 'deletedAt'>) => !c.replacedAt && !c.deletedAt
/** Protective by what the product says about itself, never by its name. */
export const isProtective = (n: Pick<Need, 'product' | 'type'>) => !!n.product.ppeCategory || !!n.product.garmentClass || protectorsOf(n.product).length > 0 || /PROTECTIVE/i.test(n.type ?? '')
export const protectorsOf = (p: Gear): Array<{ zone?: string; standard?: string; level?: string }> => (Array.isArray(p.impactProtectors) ? p.impactProtectors.filter((x) => x && typeof x === 'object') : []) as Array<{ zone?: string; standard?: string; level?: string }>
const at = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-GB', { ...options, timeZone: 'Europe/Rome' })
const day = (d: Date) => at(d, { day: 'numeric', month: 'short' }), longDay = (d: Date) => at(d, { day: 'numeric', month: 'long' })
export const fullDay = (d: Date) => at(d, { day: 'numeric', month: 'short', year: 'numeric' })
const daysWords = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

/** The paper that counts for one colour: the one that ends last. An older one beside it is history. */
export const newest = <T extends Certificate>(papers: readonly T[], colour?: string): T | null => papers.filter((c) => counts(c) && (!colour || !c.colours?.length || c.colours.includes(colour))).sort((a, b) => (b.expiresAt?.getTime() ?? Infinity) - (a.expiresAt?.getTime() ?? Infinity))[0] ?? null
/** The weakest colour speaks for the product. */
function weakest(papers: readonly Certificate[], colours: readonly string[] | undefined): { paper: Certificate | null; without: string | null } {
  let worst: Certificate | null | undefined, without: string | null = null
  for (const colour of colours?.length ? colours : [undefined]) {
    const best = newest(papers, colour)
    if (!best) { without = colour ?? null; worst = null; break }
    if (worst === undefined || (best.expiresAt?.getTime() ?? Infinity) < (worst?.expiresAt?.getTime() ?? Infinity)) worst = best
  }
  return { paper: worst ?? null, without }
}

export function papersFor(n: Need): { cell: PaperCell; lead: { words: string; more: string; tone: 'warning' | 'danger' } | null; open: number; paper: Certificate | null } {
  const tests = n.certificates.filter((c) => counts(c) && isTestPaper(c)), { paper: best, without } = weakest(tests, n.colours), warn = n.warnDays ?? WARN_DAYS
  if (!best) return isProtective(n) || tests.length
    ? { cell: { t: 'CE missing', tone: 'bad', sub: tests.length && without ? `for ${without}` : 'it is protective' }, lead: { words: tests.length && without ? `${without} has no CE test paper` : 'The CE test paper is missing', more: 'This is protective clothing: Amazon can ask for the paper in every country of the EU and in the UK. Put it in before that.', tone: 'danger' }, open: 1, paper: null }
    : { cell: { t: 'none asked', tone: 'off' }, lead: null, open: 0, paper: null }
  if (!best.expiresAt) return { cell: { t: 'CE', tone: 'ok', sub: 'no end' }, lead: null, open: 0, paper: best }
  const left = daysTo(best.expiresAt, n.now)
  if (left < 0) return { cell: { t: 'CE ended', tone: 'bad', sub: `on ${day(best.expiresAt)}` }, lead: { words: `The CE test paper ended on ${longDay(best.expiresAt)}`, more: 'New pieces need the new paper, and Amazon can ask for it in every country of the EU and in the UK.', tone: 'danger' }, open: 1, paper: best }
  if (left <= warn) return { cell: { t: left ? `CE, ${daysWords(left)}` : 'CE, last day', tone: 'warn', sub: `ends ${day(best.expiresAt)}` }, lead: { words: left ? `The CE test paper ends in ${daysWords(left)}` : 'The CE test paper ends today', more: `After ${longDay(best.expiresAt)}, new pieces need the new paper, and Amazon can ask for it. Put it in before that.`, tone: 'warning' }, open: 1, paper: best }
  return { cell: { t: 'CE', tone: 'ok', sub: `until ${at(best.expiresAt, { month: 'short', year: 'numeric' })}` }, lead: null, open: 0, paper: best }
}

export type RowTone = 'success' | 'warning' | 'danger' | 'neutral'
export type PaperRowId = 'CE' | 'EU_DECLARATION' | 'EN_1621' | 'MANUAL' | 'PERSON' | 'HS' | 'REACH' | (string & {})
export interface PaperRow { id: PaperRowId; kind: string; what: string; word: string; tone: RowTone; until: string | null; places: string; /** The paper this row shows; null = none is there. */ certId: string | null }
export const KIND_NAME: Record<string, string> = { CE: 'CE test paper', EN_13595: 'CE test paper', EN_17092: 'CE test paper', EN_13594: 'CE test paper', EN_13634: 'CE test paper', EU_DECLARATION: 'EU declaration', EN_1621: 'Protectors', REACH: 'Leather test (REACH)', EN_22_05: 'Helmet test (ECE 22)', ROHS: 'RoHS paper', WEEE: 'WEEE number', ATEX: 'ATEX paper', OTHER: 'Other paper' }
export interface RowsInput extends Need {
  product: Gear & { hsCode: string | null; declarationOfConformityUrl: string | null }
  /** Real leather: yes, no, or nobody wrote the material down. */
  leather: boolean | null
  /** Languages of the buyers where it is on sale, and the ones that have a paper for the buyer. */
  buyerLanguages: ReadonlyArray<{ code: string; name: string; market: string }>; manuals: readonly string[]
  /** Who stands for the products in the EU: the business itself, from Settings › Company. */
  person: { name: string | null; town: string | null }
  /** It is, or can be, sent into the United Kingdom. */
  toUk: boolean
}
const state = (c: Certificate, now: Date, warn: number): Pick<PaperRow, 'word' | 'tone' | 'until'> => {
  if (!c.expiresAt) return { word: 'Good', tone: 'success', until: null }
  const left = daysTo(c.expiresAt, now)
  return left < 0 ? { word: 'Ended', tone: 'danger', until: fullDay(c.expiresAt) } : left <= warn ? { word: left ? `Ends in ${daysWords(left)}` : 'Ends today', tone: 'warning', until: fullDay(c.expiresAt) } : { word: 'Good', tone: 'success', until: fullDay(c.expiresAt) }
}
const words = (c: Certificate) => [c.standard, c.level ? (/^level/i.test(c.level) ? c.level : `class ${c.level}`) : null].filter(Boolean).join(', ')

/** "Only what a country really asks": the rows of the tab Papers. */
export function paperRows(n: RowsInput): PaperRow[] {
  const warn = n.warnDays ?? WARN_DAYS, live = n.certificates.filter(counts), protective = isProtective(n), rows: PaperRow[] = [], of = (type: string) => newest(live.filter((c) => c.certType === type))
  const ce = papersFor(n), tests = live.filter(isTestPaper)
  if (ce.paper) rows.push({ id: 'CE', kind: KIND_NAME.CE, what: words(ce.paper) || 'no rule written down', ...state(ce.paper, n.now, warn), places: 'EU, UK', certId: ce.paper.id })
  else if (protective || tests.length) rows.push({ id: 'CE', kind: KIND_NAME.CE, what: ce.cell.sub === 'it is protective' ? 'needed for protective clothing' : `missing ${ce.cell.sub}`, word: 'Missing', tone: 'danger', until: null, places: 'EU, UK', certId: tests[0]?.id ?? null })
  const declared = of('EU_DECLARATION')
  if (declared) rows.push({ id: 'EU_DECLARATION', kind: KIND_NAME.EU_DECLARATION, what: declared.issuedAt ? `signed by us, ${fullDay(declared.issuedAt)}` : words(declared) || 'signed by us', ...state(declared, n.now, warn), places: 'EU', certId: declared.id })
  else if (n.product.declarationOfConformityUrl) rows.push({ id: 'EU_DECLARATION', kind: KIND_NAME.EU_DECLARATION, what: 'a link stands in the product', word: 'Good', tone: 'success', until: null, places: 'EU', certId: null })
  else if (protective) rows.push({ id: 'EU_DECLARATION', kind: KIND_NAME.EU_DECLARATION, what: 'we sign it ourselves', word: 'Missing', tone: 'danger', until: null, places: 'EU', certId: null })
  const pads = of('EN_1621'), inside = protectorsOf(n.product)
  if (pads) rows.push({ id: 'EN_1621', kind: KIND_NAME.EN_1621, what: words(pads) || 'EN 1621', ...state(pads, n.now, warn), places: 'EU, UK', certId: pads.id })
  else if (inside.length) rows.push({ id: 'EN_1621', kind: KIND_NAME.EN_1621, what: [inside[0].standard ?? 'EN 1621', inside[0].level ? `level ${String(inside[0].level).replace(/^level\s*/i, '')}` : null].filter(Boolean).join(', '), word: 'Missing', tone: 'danger', until: null, places: 'EU, UK', certId: null })
  if (protective && n.buyerLanguages.length) {
    const have = new Set(n.manuals.map((m) => m.toUpperCase())), lacks = n.buyerLanguages.filter((l) => !have.has(l.code.toUpperCase())), there = n.buyerLanguages.filter((l) => have.has(l.code.toUpperCase()))
    rows.push({ id: 'MANUAL', kind: 'Paper for the buyer', what: there.length ? there.map((l) => l.name).join(', ') : 'how to wear and wash it, in the language of the buyer', word: lacks.length ? (there.length ? `${lacks.map((l) => l.name).join(', ')} missing` : 'Missing') : 'Good', tone: lacks.length ? 'danger' : 'success', until: null, places: lacks.length ? lacks.map((l) => l.market).join(', ') : 'EU, UK', certId: null })
  }
  rows.push(n.person.name && n.person.town ? { id: 'PERSON', kind: 'Responsible person in the EU', what: `${n.person.name}, ${n.person.town}`, word: 'Good', tone: 'success', until: null, places: 'EU', certId: null } : { id: 'PERSON', kind: 'Responsible person in the EU', what: 'the name and the address of your company', word: 'Missing', tone: 'danger', until: null, places: 'EU', certId: null })
  if (n.toUk) rows.push(n.product.hsCode ? { id: 'HS', kind: 'Customs code', what: n.product.hsCode, word: 'Good', tone: 'success', until: null, places: 'UK', certId: null } : { id: 'HS', kind: 'Customs code', what: 'the first 6 numbers are enough', word: 'Missing', tone: 'danger', until: null, places: 'UK', certId: null })
  const reach = of('REACH')
  if (reach) rows.push({ id: 'REACH', kind: KIND_NAME.REACH, what: words(reach) || 'on file', ...state(reach, n.now, warn), places: 'EU, UK', certId: reach.id })
  else rows.push(n.leather ? { id: 'REACH', kind: KIND_NAME.REACH, what: 'the product has leather', word: 'Missing', tone: 'danger', until: null, places: 'EU, UK', certId: null } : { id: 'REACH', kind: KIND_NAME.REACH, what: n.leather === false ? 'the product has no leather' : 'write the material down first', word: n.leather === false ? 'Not needed' : 'Not known', tone: 'neutral', until: null, places: '—', certId: null })
  // Whatever else is on file, one row each.
  for (const c of live) if (!isTestPaper(c) && !['EU_DECLARATION', 'EN_1621', 'REACH'].includes(c.certType)) rows.push({ id: `cert:${c.id}`, kind: KIND_NAME[c.certType] ?? c.certType, what: words(c) || 'on file', ...state(c, n.now, warn), places: '—', certId: c.id })
  return rows
}
export const openRows = (rows: readonly PaperRow[]) => rows.filter((r) => r.tone === 'warning' || r.tone === 'danger').length
