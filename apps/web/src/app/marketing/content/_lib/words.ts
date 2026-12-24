/** Content — days, sizes and languages in words. Pure. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')
export const clock = (iso: string) => { const d = new Date(iso); return `${two(d.getHours())}:${two(d.getMinutes())}` }
/** "today 09:06", "4 Nov", "2 Mar 26" (another year). */
export function dayWords(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (d.toDateString() === now.toDateString()) return `today ${clock(iso)}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${String(d.getFullYear()).slice(2)}`}`
}
/** "read from Amazon at 08:55" today, "on 4 Nov" before. */
export const readWords = (iso: string, now = new Date()) => (new Date(iso).toDateString() === now.toDateString() ? `at ${clock(iso)}` : `on ${dayWords(iso, now)}`)
export const sizeWords = (bytes: number | null | undefined): string => { if (bytes === null || bytes === undefined) return 'Not known'; const mb = bytes / 1024 / 1024; if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`; if (mb >= 10) return `${Math.round(mb)} MB`; if (mb >= 0.1) return `${mb.toFixed(1)} MB`; return `${Math.max(1, Math.round(bytes / 1024))} KB` }
export const pixelWords = (width: number | null, height: number | null) => (width && height ? `${width.toLocaleString('en-US')} × ${height.toLocaleString('en-US')} px` : 'Not known')
export const secondsWords = (seconds: number | null) => (seconds === null ? '' : `${Math.floor(seconds / 60)}:${two(Math.round(seconds % 60))}`)
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const LANGUAGES: Record<string, string> = { it: 'Italian', de: 'German', fr: 'French', es: 'Spanish', en: 'English', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', tr: 'Turkish' }
export const languageName = (code: string) => LANGUAGES[code.slice(0, 2).toLowerCase()] ?? code.toUpperCase()
