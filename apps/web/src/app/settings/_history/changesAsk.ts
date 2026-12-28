/** Settings › Change history: what the page and its file ask the server for. Pure. */
/** "7" → since when; empty = the last 7 days; "all" = two years. */
export const daysOf = (days: string | undefined): string => new Date(Date.now() - (days === 'all' ? 730 : Number(days) || 7) * 86_400_000).toISOString().slice(0, 10)
/** What the page asks the server for, also for the file: a filter that only one of them knows makes a file that is not the page. */
export const changesAsk = (get: (key: string) => string, only: string | null) => ({ kind: only ?? get('kind'), q: get('q'), person: get('person'), channel: get('channel'), product: get('product'), since: daysOf(get('days')) })
