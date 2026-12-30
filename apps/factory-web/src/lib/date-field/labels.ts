/** The typed date field's own words; lib/i18n/ds-parts fills them in the page's language, with the design system's. English by default, as there. */
export interface TypedDateLabels {
  /** How a day is written, while the cursor is in an empty field. */
  readonly hint: string
  readonly calendar: string
  readonly wrong: (text: string) => string
  readonly year: (year: string) => string
  readonly early: (day: string) => string
  readonly late: (day: string) => string
  readonly needed: string
  readonly short: string
}

export const TYPED_DATE_LABELS: TypedDateLabels = {
  hint: 'dd/mm/yyyy',
  calendar: 'Open the calendar',
  wrong: (text) => `“${text}” is no date. Write day, month and year.`,
  year: (year) => `The year ${year} is not possible. Write it again.`,
  early: (day) => `Not before ${day}.`,
  late: (day) => `Not after ${day}.`,
  needed: 'A date is needed here.',
  short: 'Write the year with four figures.',
}
