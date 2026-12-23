/** A word file as it lies in `messages/<locale>/<area>.json`, as flat keys: `nav.admin.users`. Throws on anything but objects and strings: the files are code. */
export function flattenMessages(tree: unknown, prefix = ''): Record<string, string> {
  if (typeof tree !== 'object' || tree === null || Array.isArray(tree)) throw new TypeError(`messages: ${prefix || 'the file'} is not an object`)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${name}` : name
    if (typeof value === 'string') out[key] = value
    else Object.assign(out, flattenMessages(value, key))
  }
  return out
}

/** The module of a JSON file: its value is `default` (Turbopack, Vite); some bundlers give the value itself. */
export const valueOf = (module: unknown): unknown => (typeof module === 'object' && module !== null && 'default' in module ? (module as { default: unknown }).default : module)

/** `<language>/<list>` of a file's path. The path is relative to the calling file (Turbopack) or to `base` (Vite): the last two parts are what count. */
export function listNameOf(path: string): string | null {
  const match = /([^/]+)\/([^/]+)\.json$/.exec(path)
  return match ? `${match[1]}/${match[2]}` : null
}
