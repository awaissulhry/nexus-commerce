/**
 * What one line of the server's log may hold. A report that somebody shared opens for whoever has its address, so the address is the key to
 * it: a line keeps the first 6 characters of the key, enough to find one opening again, and nobody who reads the log can open the report.
 *
 * It looks at the finished line, not at the address of the request: "Route … not found" and the words of a fault name an address too.
 */
const KEY = /(\/reporting\/public\/share\/|\/shared\/report\/)([^\s"\\/?#&]{6})[^\s"\\/?#&]+/g

export const withoutKeys = (line: string): string => (line.includes('/public/share/') || line.includes('/shared/report/') ? line.replace(KEY, '$1$2…') : line)

/** The log of the API: as it was, with that one thing taken out. */
export const LOG_LINES = { hooks: { streamWrite: withoutKeys } }
