/** eBay did a part of it: "enrolled 2/3 listing(s) (live). 1 not started: …", "2/2 rate(s) restored; 1 changed since and was not put back". The part that was left, as a sentence of its own; null: nothing was. Pure. */
export function leftWords(detail: string | null | undefined): string | null {
  const left = /(?:^|[.;] )(\d+ (?:not started: |changed since and )[^—;]+)/.exec(detail ?? '')?.[1]?.trim()
  return left ? `${left.replace(/\.$/, '')}` : null
}
