/** The question of the profile's address that begins the authenticator's set-up on arrival, so the person presses once. */
export const SETUP_PARAM = 'setup'

/**
 * Me › Authenticator with the set-up already begun (company-free, as every navigation address): for every door that says "set it up". Where the
 * app is on already, the page only shows the card.
 */
export const AUTHENTICATOR_SETUP_HREF = `/me?${SETUP_PARAM}=1#authenticator`
