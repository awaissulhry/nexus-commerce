import { isApiError, issuePath } from '../../lib/api/errors'
import type { LabelAsk, LabelPlan, StandardLabel } from './api'

/**
 * "Make the standard label" in one press, where a product without a garment label stops the work (Print and start the work, Quality check):
 * who gets the button, what the label and its print still ask, each with the way to it, and what is missing when it cannot be made. Pure.
 */
export const STANDARD_LABEL_NS = 'standard-label'
export const mayMakeLabel = (permissions: readonly string[]): boolean => permissions.includes('compliance.labels.manage')

/** The facts a label may not go without, by the refusal's path (API compliance/labels/standard). */
const MISSING = ['makerName', 'makerAddress', 'style/ppeStandard', 'style/ppeClass', 'layout/notifiedBodyNumber', 'composition/colours', 'heightMm', 'widthMm'] as const

/** What the label lacks, as message keys (`problem.<key>`), each once. */
export function missingKeys(paths: readonly string[]): string[] {
  const named = MISSING.filter((path) => paths.includes(path)).map((path) => path.split('/').at(-1)!)
  // A name without an address is one thing to fix: the company's (or the customer's) own data.
  const keys = named.includes('makerName') ? named.filter((key) => key !== 'makerAddress') : named
  if (paths.some((path) => path !== '' && !(MISSING as readonly string[]).includes(path))) keys.push('other')
  return keys
}

/** What the press did for every product it was for: how many have a label now, and each that has none yet, with why (`problem.<key>`). */
export function pressSaid(answer: Pick<StandardLabel, 'others'>): { readonly count: number; readonly open: readonly { readonly name: string; readonly why: readonly string[] }[] } {
  const open = answer.others.filter((other) => !other.made)
  return { count: 1 + answer.others.length - open.length, open: open.map((other) => ({ name: other.name || other.code, why: missingKeys(other.missing).length > 0 ? missingKeys(other.missing) : ['started'] })) }
}

/** Why the label was not made, as message keys (`problem.<key>`), each once. */
export function labelProblems(error: unknown): string[] {
  if (!isApiError(error)) return ['failed']
  if (error.kind === 'forbidden') return ['forbidden']
  const keys = missingKeys(error.issues.map((issue) => issuePath(issue) ?? ''))
  if (keys.length > 0) return keys
  return [error.kind === 'conflict' ? 'started' : 'failed']
}

/** The label's own page, with the product chosen: where a label is finished by hand. */
export const labelsHref = (prefix: string, styleId: string): string => `${prefix}/compliance/labels?new=1&style=${encodeURIComponent(styleId)}`

/** Where the maker's name and address are typed: our company's page at that field, or the customer whose brand it is; null: that is not what is missing, or not this person's. */
export function makerDoor(problems: readonly string[], maker: LabelPlan['maker'], prefix: string, permissions: readonly string[]): { readonly key: string; readonly href: string } | null {
  if (!maker || !problems.some((key) => key === 'makerName' || key === 'makerAddress')) return null
  if (maker.kind === 'COMPANY') return permissions.includes('companies.manage') ? { key: 'maker.company', href: `${prefix}/admin/companies/${encodeURIComponent(maker.id)}?tab=legal&field=address` } : null
  return permissions.includes('parties.view') ? { key: 'maker.party', href: `${prefix}/sales/customers/${encodeURIComponent(maker.id)}?tab=people` } : null
}

// ---- what the print will ask --------------------------------------------------------------------------------------------------------

export interface AskRights {
  readonly sizes: boolean
  readonly printers: boolean
  readonly papers: boolean
  readonly certificates: boolean
  readonly materials: boolean
}
export const askRightsOf = (permissions: readonly string[]): AskRights => ({ sizes: permissions.includes('product.styles.manage'), printers: permissions.includes('print.manage'), papers: permissions.includes('compliance.declarations.manage'), certificates: permissions.includes('compliance.certificates.manage'), materials: permissions.includes('product.materials.manage') })

/** One thing the print will ask: its words (`ask.<key>`), and its button (`do.<do>`): a page, or an act done right here. */
export interface AskLine {
  readonly id: string
  readonly key: string
  readonly facts: { readonly parts?: readonly string[]; readonly sizes?: readonly string[]; readonly languages?: readonly string[]; readonly site?: string; readonly printer?: string; readonly holds?: string; readonly label?: string }
  readonly act?: { readonly do: string; readonly href?: string; readonly fill?: string }
}

export function askLines(asks: readonly LabelAsk[], prefix: string, styleId: string, may: AskRights): AskLine[] {
  const enc = encodeURIComponent
  const door = (yes: boolean, act: AskLine['act']) => (yes && act ? { act } : {})
  return asks.map((ask): AskLine => {
    switch (ask.kind) {
      case 'MEASURES':
        return { id: ask.kind, key: 'measures', facts: { sizes: ask.sizes }, ...door(may.sizes, ask.usual ? { do: 'fill', fill: ask.scaleId } : { do: 'sizes', href: `${prefix}/products/sizes/${enc(ask.scaleId)}` }) }
      case 'MEASURES_TO_CHECK':
        return { id: ask.kind, key: 'measuresToCheck', facts: { sizes: ask.sizes }, ...door(may.sizes, { do: 'check', href: `${prefix}/products/sizes/${enc(ask.scaleId)}` }) }
      case 'PAPER':
        return { id: `${ask.kind}:${ask.paper}`, key: ask.paper === 'USER_INFORMATION' ? 'leaflet' : 'declaration', facts: { languages: ask.languages }, ...door(may.papers, { do: 'paper', href: `${prefix}/compliance/declarations?new=1&style=${enc(styleId)}&newKind=${ask.paper}&lang=${enc(ask.languages[0] ?? '')}` }) }
      case 'FIBRES':
        return { id: ask.kind, key: 'fibres', facts: { parts: ask.parts }, ...door(may.materials && ask.materials.length > 0, { do: 'fibres', href: `${prefix}/products/materials/${enc(ask.materials[0]?.id ?? '')}?tab=properties` }) }
      case 'CERTIFICATE':
        return { id: ask.kind, key: 'certificate', facts: {}, ...door(may.certificates, { do: 'certificate', href: `${prefix}/compliance/certificates?new=1` }) }
      case 'NO_PRINTER':
        return { id: `${ask.kind}:${ask.siteId}`, key: 'noPrinter', facts: { site: ask.site }, ...door(may.printers, { do: 'printerAdd', href: `${prefix}/admin/devices?mode=printers&new=printer&site=${enc(ask.siteId)}` }) }
      case 'PRINTER_TOO_SMALL':
        return {
          id: `${ask.kind}:${ask.siteId}`,
          key: 'printerSmall',
          facts: { site: ask.site, printer: ask.printer.code, holds: `${ask.printer.widthMm} × ${ask.printer.heightMm}`, label: `${ask.label.widthMm} × ${ask.label.heightMm}` },
          ...door(may.printers, { do: 'printerChange', href: `${prefix}/admin/devices?mode=printers&change=${enc(ask.printer.id)}` }),
        }
    }
  })
}

/** What the press sends beside the product: the languages the person added; none added: the app's own (nothing is sent). */
export const chosenLanguages = (plan: Pick<LabelPlan, 'languages'> | null, extra: ReadonlySet<string>): readonly string[] | undefined => (plan && extra.size > 0 ? [...plan.languages.print, ...plan.languages.law.map((one) => one.language).filter((language) => extra.has(language))] : undefined)
