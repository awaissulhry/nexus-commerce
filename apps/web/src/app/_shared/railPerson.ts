/** The signed-in person as the rail's bottom row draws them: their name, their e-mail, their letter. Pure. */
export interface RailPerson { name: string; detail: string; letter: string }

export function railPerson(user: { displayName?: string | null; email?: string | null } | null): RailPerson | null {
  const name = user?.displayName?.trim() || ''
  const email = user?.email?.trim() || ''
  if (!name && !email) return null
  const shown = name || email
  // The first letter as written: an accent or a letter outside the basic plane stays one letter.
  return { name: shown, detail: name && email ? email : 'Your account', letter: [...shown][0].toLocaleUpperCase() }
}
