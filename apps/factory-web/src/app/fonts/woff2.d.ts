/** A font file imported in code is its address (the same file as in fonts.css: one download). */
declare module '*.woff2' {
  const address: string
  export default address
}
