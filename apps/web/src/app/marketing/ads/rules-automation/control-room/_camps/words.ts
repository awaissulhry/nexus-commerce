/** Small words of the tab Campaigns. */
export { onoffWords, type OnOff } from '../../../campaigns/_manager/changes'
const SIGN: Readonly<Record<string, string>> = { EUR: '€', GBP: '£', USD: '$', JPY: '¥' }
/** The sign in front of a number box: "€", "SEK". */
export const unitsWord = (currency: string | null): string => (currency ? SIGN[currency] ?? currency : '')
