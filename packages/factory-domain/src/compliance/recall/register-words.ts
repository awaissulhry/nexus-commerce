/**
 * What of the PPE register may go to an authority. The entry of a return holds the customer's words behind a mark of their own
 * (sales/returns/register.ts writes them with `customerSaid`), so that a draft can leave them out: the authority reads the finding, not what a
 * customer said. Pure.
 */

export const customerSaid = (note: string): string => ` The customer: ${note}`

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** What may stand behind the customer's words: the inspection's note (entries made before it stayed on the return), the next line, nothing more. */
const ENDS = '(?=\\s+Condition: |\\s+Line \\d+: |\\s*$)'
const MARK = customerSaid('')

/** The entry's words without what the customer said. A note that changed since cannot be found: then everything after its mark goes too, and a person writes the rest. */
export function withoutCustomerWords(description: string, notes: readonly (string | null)[]): string {
  const said = [...new Set(notes.flatMap((note) => note ?? []))].sort((one, two) => two.length - one.length)
  const known = said.reduce((words, note) => words.replace(new RegExp(escaped(customerSaid(note)) + ENDS, 'g'), ''), description)
  const left = known.indexOf(MARK)
  return (left < 0 ? known : known.slice(0, left)).trim()
}
