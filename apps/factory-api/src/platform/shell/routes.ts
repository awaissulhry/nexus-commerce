import { defineRoutes } from '../../core/manifest'
import { shellNavCountsContract, shellNoticesContract } from './contract'
import { manifest } from './manifest'
import { shellNavCounts } from './nav-counts'
import { shellNotices } from './notices'
import { keepUndo, undoKeepContract } from './undo-keep'

/** The office shell's notices (B-W2b-F49): what is in test mode where the person works (the TEST MODE banner on every page). */
export default defineRoutes('shell', manifest, async (app) => {
  app.get('/shell/notices', { schema: shellNoticesContract }, async (request) => shellNotices(request, request.query))
  // owr-b-4: the office menu's numbers in ONE light read (the shell's sub-sidebar badges and the Sales rail).
  app.get('/shell/nav-counts', { schema: shellNavCountsContract }, async (request) => shellNavCounts(request, request.query))
  // A person is at the message with "Undo": what the act sends outside waits with it (office and portal).
  app.post('/shell/undo-keep', { schema: undoKeepContract }, async (request) => keepUndo(request, request.body))
})
