/**
 * "Someone else changed it" on a record's page. The live stream tells of every write, the reader's own too, and that word can come after the answer of the
 * press: a page that takes each word for somebody else's says it after its own press. So the page reads the record again and speaks only when it says
 * something else than what stands on the page.
 */
export function newerThanShown(now: object, shown: object | null): boolean {
  if (shown === null) return false
  // Read before a press of our own that is answered by now: what the page shows is the newer one.
  const [version, on] = [versionOf(now), versionOf(shown)]
  if (version !== null && on !== null && version < on) return false
  return said(now) !== said(shown)
}

const versionOf = (record: object): number | null => {
  const { version } = record as { version?: unknown }
  return typeof version === 'number' ? version : null
}

/** What it says; the address of a picture is made anew at each read. */
const said = (record: object): string => JSON.stringify(record, (key, value: unknown) => (key === 'url' || key === 'expiresAt' ? undefined : value))
