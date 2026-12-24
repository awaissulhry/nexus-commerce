/**
 * Why a line has 0 % VAT: the code "Natura" of the Italian electronic invoice. The tax office refuses a file whose line has
 * 0 % and no code (error 00400), and Nexus never guesses one: a person chooses it beside the VAT rate of the line.
 *
 * Only the codes that a small seller of goods can meet. The list of the tax office is longer (services, building work,
 * reverse charge): an order that needs one of those is made by the accountant.
 */
export interface VatReason {
  code: string
  /** For the page, in plain words. */
  words: string
  /** For the invoice (RiferimentoNormativo): the tax office's own words, at most 100 signs. */
  paper: string
}

export const VAT_REASONS: readonly VatReason[] = [
  { code: 'N3.1', words: 'Sent outside the EU', paper: 'Non imponibile - esportazioni' },
  { code: 'N3.2', words: 'Sold to a company in another EU country', paper: 'Non imponibile - cessioni intracomunitarie' },
  { code: 'N3.3', words: 'Sent to San Marino', paper: 'Non imponibile - cessioni verso San Marino' },
  { code: 'N3.5', words: 'The company gave a letter of intent', paper: "Non imponibile - a seguito di dichiarazioni d'intento" },
  { code: 'N7', words: 'VAT is paid in another EU country', paper: 'IVA assolta in altro stato UE' },
  { code: 'N2.1', words: 'The goods were not in Italy', paper: 'Non soggetta ad IVA ai sensi degli artt. da 7 a 7-septies del DPR 633/72' },
  { code: 'N2.2', words: 'My business is too small for VAT (flat scheme)', paper: 'Non soggetta - altri casi' },
  { code: 'N5', words: 'Used goods, VAT on the margin', paper: 'Regime del margine / IVA non esposta in fattura' },
]

export const vatReason = (code: string | null | undefined): VatReason | null => VAT_REASONS.find((r) => r.code === code) ?? null
