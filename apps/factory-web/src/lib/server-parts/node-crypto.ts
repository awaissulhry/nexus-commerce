/**
 * What a browser gets for `node:crypto` (next.config.ts, `resolveAlias`: in the place of Next's own replacement). The shared rules of the factory (packages/factory-domain) make their fingerprints
 * on the server; the browser reads the same files for their other rules and words, and never makes one. Without this the build puts a whole
 * cryptography program made for servers into every page of the office. The browser's own random numbers are `crypto.randomUUID()`, no part of this.
 * server-parts.vitest.test.ts bundles every browser part and holds that none needs it.
 */
const onTheServer = (name: string): never => {
  throw new Error(`${name} of node:crypto runs on the server alone (lib/server-parts)`)
}
export const createHash = (): never => onTheServer('createHash')
export const createHmac = (): never => onTheServer('createHmac')
export const hkdfSync = (): never => onTheServer('hkdfSync')
export const randomBytes = (): never => onTheServer('randomBytes')
export const randomInt = (): never => onTheServer('randomInt')
export const scrypt = (): never => onTheServer('scrypt')
export const timingSafeEqual = (): never => onTheServer('timingSafeEqual')
