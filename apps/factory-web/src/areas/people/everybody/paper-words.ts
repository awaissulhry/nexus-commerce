import type { FloorLocale } from '../../../lib/i18n/locales'

/**
 * The words on a printed badge, in the worker's own language and not in the office's: who prints it may read none of them. Kept beside the
 * paper because the office's catalogues hold Italian and English only.
 */
export const PAPER_WORDS: Readonly<Record<FloorLocale, { readonly badge: string; readonly pin: string; /** For who signs with the PIN: the badge chooses none. */ readonly pinOfOffice: string }>> = {
  en: { badge: 'Your badge. Scan it to start.', pin: 'No PIN yet? The tablet lets you choose one: 6 numbers. Do it beside your team leader and tell nobody.', pinOfOffice: 'Ask the office for your PIN. You change it at once. Tell nobody.' },
  it: { badge: 'Il tuo badge. Scansionalo per iniziare.', pin: 'Non hai ancora un PIN? Lo scegli tu sul tablet: 6 numeri. Fallo accanto al tuo capo squadra e non dirlo a nessuno.', pinOfOffice: 'Chiedi il tuo PIN in ufficio. Lo cambi subito. Non dirlo a nessuno.' },
  ur: { badge: 'آپ کا بیج۔ شروع کرنے کے لیے اسے اسکین کریں۔', pin: 'ابھی پن نہیں ہے؟ ٹیبلٹ پر اپنا پن خود چنیں: 6 ہندسے۔ یہ اپنے ٹیم لیڈر کے پاس کریں اور کسی کو نہ بتائیں۔', pinOfOffice: 'اپنا پن دفتر سے لیں۔ اسے فوراً بدلیں۔ کسی کو نہ بتائیں۔' },
}
