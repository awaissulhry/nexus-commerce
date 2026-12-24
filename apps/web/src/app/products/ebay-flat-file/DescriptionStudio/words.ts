/**
 * The server's sentences about a description, for a person. Pure, tested. A sentence this list does not know is shown as
 * the server wrote it (first letter in capitals): nothing is ever dropped or replaced by a guess.
 */
const capital = (text: string) => { const t = text.trim(); const s = t.charAt(0).toUpperCase() + t.slice(1); return /[.!?]$/.test(s) ? s : `${s}.` }

type Rule = [RegExp, (m: RegExpMatchArray) => string]
const say = (rules: Rule[], text: string): string => {
  for (const [pattern, words] of rules) { const m = text.match(pattern); if (m) return words(m) }
  return capital(text)
}

/** Why the description on eBay may differ from the one Nexus would send now (`evaluateDescriptionStaleness`). */
const REASONS: Rule[] = [
  [/^no eBay listing row for this market/i, () => 'There is no eBay listing on this market yet.'],
  [/^never pushed since staleness tracking began/i, () => 'Nexus has not sent this description yet.'],
  [/^No reviewed delivery is recorded/i, () => 'Nexus has not sent this description yet.'],
  [/^images changed since last push/i, () => 'The photos changed since it was sent.'],
  [/^theme assignment changed since last push \(now "(.+)"\)/i, (m) => `It has another theme now: ${m[1]}.`],
  [/^theme assignment changed since last push/i, () => 'It has no theme now, only the text.'],
  [/^theme "(.+)" edited since last push/i, (m) => `The theme ${m[1]} was changed since it was sent.`],
  [/^curated image changes not yet published/i, () => 'Some photo changes are not on eBay yet.'],
  [/^The selected listing.s content, theme or gallery differs/i, () => 'The text, the theme or the photos changed since it was sent.'],
]
export const sayReason = (reason: string): string => say(REASONS, reason)

/** What happened while the description was built (`ebay-description-render`). */
const WARNINGS: Rule[] = [
  [/^gallery capped at (\d+) images/i, (m) => `The photo gallery shows the first ${m[1]} photos.`],
  [/^group galleries capped at (\d+) images/i, (m) => `The colour galleries show the first ${m[1]} photos.`],
  [/^hero gallery shows the first (\d+) of (\d+) images/i, (m) => `The big gallery shows ${m[1]} of ${m[2]} photos. Add “Photos by colour” or “Photo gallery” to the theme to show the rest.`],
  [/^upgraded http:\/\//i, () => 'Some addresses began with http://. Nexus uses https:// for them, because eBay asks for it.'],
  [/^removed active-content tags/i, () => 'Scripts, frames and forms were taken out: eBay does not allow them.'],
  [/^removed inline event handlers/i, () => 'Click actions were taken out: eBay does not allow them.'],
  [/^neutralized javascript/i, () => 'Links with a script were switched off: eBay does not allow them.'],
  [/^unknown token (.+) removed/i, (m) => `${m[1]} is not a field that Nexus knows. It was left out.`],
  [/^rendered description is large \((.+?)\)/i, (m) => `The description is large (${m[1]}). Use fewer photos if eBay refuses it.`],
]
export const sayWarning = (warning: string): string => say(WARNINGS, warning)

/** The theme did not do its job: a field was left out, or only the plain text is there. */
export const warningIsSevere = (warning: string): boolean => /unknown token|raw[- ]body/i.test(warning)
