import type { ReactNode } from 'react'

/**
 * owr-s4-14c — a sentence of the catalogue with its strong words marked `**…**` (the design's `<b>` inside a line: the rates window's
 * note, js/cost.js:105 "the <b>cost now</b> … A <b>kept standard cost</b> …"; the Cost tab's answer line, js/cost.js:48 "<b>Standard cost
 * € x</b> …"), drawn bold. A sentence with no mark is drawn as it is. The same rule as the portal order page's (owr-s2: `**…**`).
 */
export function rich(text: string): ReactNode {
  const parts = text.split('**')
  if (parts.length < 3) return text
  return <>{parts.map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : part))}</>
}

