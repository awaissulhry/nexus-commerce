/**
 * A sum as the screen writes it, for a test that spells it: the blank between a sign and its number does not break (lib/i18n/format), and in a test one
 * types a plain one. `sums('Paid € 1,250 of € 2,000')`; every other word stays. The eye that hides sums writes
 * dots for the number; they count as one. Not for a text that the test has already made plain (`\s+` to one blank).
 */
export const sums = (text: string): string => text.replace(/([€$£¥]) (?=[\d•])/g, '$1\u00a0')
