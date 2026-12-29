/**
 * A question that the page itself asks, by a line of its own (`earlyLine`), while its programs are still on the way: the part that then asks the same finds
 * the answer here, once (asked-once.ts). Only for what a door asks first of all, always. On a slow line the first screen comes one way there and back
 * sooner for each question that would have waited for the one before.
 */
declare global {
  var __fwEarly: Record<string, Promise<Response>> | undefined
}

/** So long after the page began an early answer still says what is; a page that starts later asks anew. */
export const EARLY_FOR_MS = 30_000

/** Takes the answer of an early question; undefined: none was asked, or it is too old. */
export function takeEarly(url: string, headers: Headers, sincePageBegan: () => number = () => performance.now()): Promise<Response | null> | undefined {
  const early = globalThis.__fwEarly?.[url]
  // Asked as this page's plain question: who asks for a company or by a link asks another one.
  if (!early || [...headers.keys()].some((name) => name !== 'accept')) return undefined
  delete globalThis.__fwEarly![url]
  return sincePageBegan() < EARLY_FOR_MS ? early.then((answer) => answer, () => null) : undefined
}

/** A change says that what was asked before is not what is now. */
export const forgetEarly = (): void => void (globalThis.__fwEarly = undefined)

/** The line for the page: asks `first`, and `then.url` when the answer says `then.when`. */
export const earlyLine = (first: string, then: { readonly when: string; readonly url: string }): string =>
  `(function(e){function g(u){var p=e[u]=fetch(u,{headers:{accept:"application/json"}});p.catch(function(){});return p}g(${JSON.stringify(first)}).then(function(r){return r.ok?r.clone().json():{}}).then(function(j){if(j[${JSON.stringify(then.when)}])g(${JSON.stringify(then.url)})}).catch(function(){})})(self.__fwEarly={})`
