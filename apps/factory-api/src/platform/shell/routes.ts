import { defineRoutes } from '../../core/manifest'
import { shellNavCountsContract, shellNoticesContract } from './contract'
import { manifest } from './manifest'
import { shellNavCounts } from './nav-counts'
import { shellNotices } from './notices'

/** The office shell's notices (B-W2b-F49): what is in test mode where the person works (the TEST MODE banner on every page). */
export default defineRoutes('shell', manifest, async (app) => {
  app.get('/shell/notices', { schema: shellNoticesContract }, async (request) => shellNotices(request, request.query))
  // owr-b-4: the office menu's numbers in ONE light read (the shell's sub-sidebar badges and the Sales rail).
  app.get('/shell/nav-counts', { schema: shellNavCountsContract }, async (request) => shellNavCounts(request, request.query))
})
