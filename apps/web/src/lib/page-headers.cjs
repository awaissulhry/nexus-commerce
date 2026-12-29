// The header of every page of the web app that stops code which came with a TEXT: a stored description, a name, a file. All our own
// handlers are set by React, never written into the HTML, so nothing of ours needs what these three lines forbid. CommonJS, so that
// next.config.js can require it and a Vitest test can import it.
//
//   script-src-attr 'none'   a handler written inside a mark does not run
//   object-src 'none'        no plugin page inside a page
//   base-uri 'self'          no text can turn our links to another site
//
// The cleaner (lib/clean-html.ts) is the first lock, this is the second. `/backend/…` is the API: it sends its own, much closed one.
const { oauthHeaders } = require('./oauth/oauthRoutes.cjs')

const PAGE_POLICY = "script-src-attr 'none'; object-src 'none'; base-uri 'self'"

function pageHeaders() {
  return [
    { source: '/((?!backend/|oauth/).*)', headers: [{ key: 'Content-Security-Policy', value: PAGE_POLICY }] },
    // Of two rules with the same header only the last one counts, so the consent page gets both in one.
    ...oauthHeaders().map((rule) => ({ ...rule, headers: rule.headers.map((h) => (h.key === 'Content-Security-Policy' ? { ...h, value: `${PAGE_POLICY}; ${h.value}` } : h)) })),
  ]
}

module.exports = { pageHeaders, PAGE_POLICY }
