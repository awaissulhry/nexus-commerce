import { PRICE_REASONS } from '../sales/amendments/reasons'
import { AGREED_WORDS } from './agreed'

/** Why a typed price of an order line does not go, in both languages. */
export const PRICES_WRITE_WORDS = Object.freeze({
  noFactoryPrice: { en: 'This line has no factory price yet.', it: 'Questa riga non ha ancora un prezzo della fabbrica.' },
  frozen: { en: 'This request is no longer a draft.', it: 'Questa richiesta non è più una bozza.' },
  draftHere: { en: 'A draft takes its own price in its lines: type it there.', it: 'Una bozza prende il proprio prezzo nelle sue righe: scrivetelo lì.' },
  notSent: { en: 'This request is no longer sent: its prices stay as they were.', it: 'Questa richiesta non è più inviata: i suoi prezzi restano com’erano.' },
  // owb-of-wf4: a request confirmed, refused or withdrawn meanwhile keeps its lines' prices (the order's lines have their own).
  notOpen: { en: 'This order is no longer a draft or sent: type our price on its lines now.', it: 'Questo ordine non è più una bozza né inviato: scrivi ora il nostro prezzo sulle sue righe.' },
  noAgreed: { en: 'This line has no agreed price now.', it: 'Questa riga ora non ha un prezzo concordato.' },
  frozenLine: { en: 'This order keeps its prices now: it is past ready.', it: 'Questo ordine ora tiene i suoi prezzi: è oltre pronto.' },
  /** The amendment's own reason (sales/amendments). */
  closedShort: { en: 'This line is closed short: reopen it first.', it: 'Questa riga è chiusa in difetto: prima riaprila.' },
  /** A price of 0 is somebody's decision, at every door that takes one. */
  free: { en: 'A price of 0 is invoiced at 0: write why it is free.', it: 'Un prezzo di 0 va in fattura a 0: scrivi perché è gratis.' },
  ...PRICE_REASONS,
} as const)

type Both = { readonly en: string; readonly it: string }
const SAID: readonly Both[] = [...Object.values(PRICES_WRITE_WORDS), ...Object.values(AGREED_WORDS)].filter((words): words is Both => typeof words === 'object')

/** Somebody else changed the price in between: the prices are read again. Every other refusal has its own reason. */
export const isStalePrice = (message: string): boolean => message === AGREED_WORDS.stale.en
/** The price is 0 and nobody said why yet: the words are asked, then it goes. */
export const asksWhyFree = (message: string): boolean => message === PRICES_WRITE_WORDS.free.en
/** The server's reason in the reader's language; a reason that is not in the list is said as it came. */
export const priceRefusalWords = (message: string, locale: string): string => (locale === 'en' ? message : (SAID.find((words) => words.en === message)?.it ?? message))
