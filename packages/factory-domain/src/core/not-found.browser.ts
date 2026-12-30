import type * as Server from './not-found'

/**
 * What a browser gets in the place of not-found.ts (package.json `exports`): no list. The API's answer brings its Italian with it, so the page never asks
 * the list; and it is some 14 KB of every first page. Every server has the full list without doing anything for it: `default` is the list itself.
 */
export const NOT_THERE: typeof Server.NOT_THERE = Object.freeze({})
export const notFoundInItalian: typeof Server.notFoundInItalian = () => undefined
