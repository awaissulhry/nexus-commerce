/**
 * gh-b-8 (glitch hunt 12-07, BASE B9): where "Go to the start" of the error and not-found pages leads — the start of the
 * part of the app the address belongs to: a floor tablet stays on the floor, a partner in their portal, the rest goes to `/`
 * (the office start, or the sign-in: app/page.tsx).
 */
export function startOf(path: string | null | undefined): string {
  const parts = (path ?? '').split('?')[0]!.split('/').filter(Boolean)
  if (parts[0] === 'floor') return '/floor'
  if (parts[0] === 'p') return parts[1] && parts[1] !== 'signin' && parts[1] !== 'welcome' ? `/p/${parts[1]}` : '/p/signin'
  return '/'
}
