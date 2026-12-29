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
  /** For the invoice (printed, and RiferimentoNormativo): the tax office's own words with the law, at most 100 signs. */
  paper: string
  /** Does an invoice above 77.47 euro without VAT for this reason owe the stamp duty of 2 euro (DPR 642/72)? */
  stamp: boolean
}

/** THE ONE TABLE of the reasons, with what each means for the paper. The accountant confirms `paper` and `stamp`. */
export const VAT_REASONS: readonly VatReason[] = [
  { code: 'N3.1', words: 'Sent outside the EU', paper: 'Non imponibile - esportazioni (art. 8 DPR 633/72)', stamp: false },
  { code: 'N3.2', words: 'Sold to a company in another EU country', paper: 'Non imponibile - cessioni intracomunitarie (art. 41 DL 331/93)', stamp: false },
  { code: 'N3.3', words: 'Sent to San Marino', paper: 'Non imponibile - cessioni verso San Marino (art. 71 DPR 633/72)', stamp: false },
  { code: 'N3.5', words: 'The company gave a letter of intent', paper: "Non imponibile - a seguito di dichiarazioni d'intento (art. 8, c. 1, lett. c, DPR 633/72)", stamp: true },
  { code: 'N7', words: 'VAT is paid in another EU country', paper: 'IVA assolta in altro stato UE (art. 41, c. 1, lett. b, DL 331/93)', stamp: false },
  { code: 'N2.1', words: 'The goods were not in Italy', paper: 'Non soggetta ad IVA ai sensi degli artt. da 7 a 7-septies del DPR 633/72', stamp: true },
  { code: 'N2.2', words: 'My business is too small for VAT (flat scheme)', paper: 'Non soggetta - regime forfettario (art. 1, commi 54-89, L. 190/2014)', stamp: true },
  { code: 'N5', words: 'Used goods, VAT on the margin', paper: 'Regime del margine / IVA non esposta in fattura (art. 36 DL 41/95)', stamp: false },
]

export const vatReason = (code: string | null | undefined): VatReason | null => VAT_REASONS.find((r) => r.code === code) ?? null
