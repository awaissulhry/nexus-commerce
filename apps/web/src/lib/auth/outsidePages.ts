/**
 * The pages for people outside: a buyer who follows a parcel, unsubscribes or answers our mail, a supplier who answers an
 * order. They have no account here, so nothing of ours is around the page: no menu, no search, no account, no banner
 * (`components/layout/AppShell.tsx` asks this). Whole path parts only: `/r` is not `/reconciliation`.
 */
const OUTSIDE = ['/track', '/unsubscribed', '/r', '/po/ack', '/po/approve']

export const isOutsidePage = (pathname: string): boolean => OUTSIDE.some((page) => pathname === page || pathname.startsWith(`${page}/`))
