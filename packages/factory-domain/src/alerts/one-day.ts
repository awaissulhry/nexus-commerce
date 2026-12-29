/**
 * A sentence with `{days}` is written for many days. For exactly one it says "1 day late", "manca 1 giorno": asked of the sentence BEFORE its values are
 * put in, so that a name or a title is never touched. "gli ultimi / i prossimi {days} giorni" has no form for one and stays as it is.
 */
export function oneDay(template: string, days: unknown): string {
  if (String(days) !== '1') return template
  return template
    .replace(/\{days\} days\b/g, '{days} day')
    .replace(/\b([Mm])ancano \{days\} giorni\b/g, '$1anca {days} giorno')
    .replace(/(?<!\b(?:ai|I|ultimi|prossimi) )\{days\} giorni lavorativi\b/g, '{days} giorno lavorativo')
    .replace(/(?<!\b(?:ai|I|ultimi|prossimi) )\{days\} giorni\b/g, '{days} giorno')
}
