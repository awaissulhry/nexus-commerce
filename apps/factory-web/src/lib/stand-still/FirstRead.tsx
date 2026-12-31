import './stand-still.css'

/**
 * "I am still read for the first time": in a part of a box with `data-stand-still`, or in its place while there is no part yet. What stands below it comes
 * into sight when this is gone (stand-still.css). It draws nothing.
 */
export const FirstRead = () => <span hidden data-first-read="" />
