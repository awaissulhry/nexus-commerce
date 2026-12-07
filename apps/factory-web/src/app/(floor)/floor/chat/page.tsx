import { FloorChatPage } from '../../../../floor/chat/FloorChat'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor:nav.chat')

/** B-W2b-F6: visited once, a phone opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/**
 * `/floor/chat` — owr-s5-3: the floor chat ("Floor · everybody" and one chat per basket; `?key=` the chat open). Its tab and the
 * basket's Chat tile show only while the site's FLOOR_CHAT gate is ON (D13); a link from before says it is not on here.
 */
export default function FloorChatRoute() {
  return <FloorChatPage />
}
