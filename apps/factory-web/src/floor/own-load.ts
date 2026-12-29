/**
 * The app loads itself anew: for a new version, or because a page's code is gone. Nobody may be there then, so the browser asks nobody ("leave this page?"):
 * while its question stands a page does nothing at all, and the device rings for no call and has no red button.
 */
let own = false

export const loadSelf = (reload: () => void): void => {
  own = true
  reload()
}
export const loadsItself = (): boolean => own
