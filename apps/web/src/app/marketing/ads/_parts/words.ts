/** Words that every page of the ads builds the same way: how many, a list of names, money in more than one currency. Pure (`words.vitest.test.ts`). */
/** "1 campaign", "1,204 campaigns", "2 searches". */
export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`
/** "a", "a and b", "a, b and c". */
export const listOf = (xs: readonly string[]): string => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
/** Money of more than one currency is never added, it stands beside each other: "€140 + £12". When all of it is hidden, one dash says so. */
export const sideBySide = (amounts: readonly string[], between = ' + '): string => (amounts.length > 0 && amounts.every((x) => x === '–') ? '–' : amounts.join(between))
