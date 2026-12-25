/** Does this computer have the Mac keys? Ask it in the browser only (after a press, or in an effect): the server cannot know. */
export const isAppleKeyboard = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
