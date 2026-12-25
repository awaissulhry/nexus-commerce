/**
 * Pages that keep their own sizes on a phone: the ads console and the fleet (another team, style sheets of their own). On every other
 * page of the app a control is one a thumb can hit (`app/_shared/phone-touch.css`); only at 760 px and below, the desktop is the same.
 */
import { hrefMatchesPath } from '@/app/_shared/app-rail-active'

const OWN_PHONE_SIZES = ['/marketing/ads', '/marketing/advertising', '/settings/advertising', '/fleet']
export const hasPhoneSizes = (pathname: string): boolean => !OWN_PHONE_SIZES.some((root) => hrefMatchesPath(root, pathname))
