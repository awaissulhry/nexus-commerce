let userId: string | null = null
const PERSON = 'nexus.person'
export function setBrowserUserId(id: string | null) {
  userId = id
  // Kept over an ended session, so that what this person left in the browser is found again, and by nobody else.
  try { if (id && typeof window !== 'undefined') window.localStorage.setItem(PERSON, id) } catch { /* a private window */ }
}
export function browserUserId() { return userId }
/** Who works in this browser: the person signed in, else the last one who was (a page may draw before the session is read). */
export function browserPerson(): string | null {
  if (userId) return userId
  try { return typeof window === 'undefined' ? null : window.localStorage.getItem(PERSON) } catch { return null }
}
