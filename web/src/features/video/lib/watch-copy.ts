/**
 * Every sentence of the "Let people watch" sheet. Alias-free: `watch-copy.test.mjs` checks none of them names the
 * machinery and that each failure says what happened and what to do next.
 */

export const WATCH_COPY = {
  button: "Let people watch",
  title: "Let people watch",
  intro:
    "Choose who can watch your private videos. Everyone else sees the cover picture and the free opening.",
  peopleHeading: "People who can watch",
  nobody: "No one yet. Search for someone below.",
  searchLabel: "Search for someone to let watch",
  remove: "Remove",
  removalNote:
    "Taking someone off starts from your next private video. Videos you have already posted stay open to people you let watch, and what they have already watched stays watched.",
  /** Who is on the list can be found out by others, so the creator is told before adding anyone. */
  publicNote:
    "Other people can find out who is on this list, so only add people you are happy for others to know about. Someone you take off may still show on older lists you have already published.",
  copyNote:
    "People you let watch can also record or share what they see, and taking them off can't undo that.",
  keptHere:
    "This list is kept only in this browser. If you clear this browser's data or use another device, you won't be able to see or change it.",
  newPeopleNote:
    "Anyone you add can watch the private videos you have posted since you last took someone off, and the ones you post next.",
  close: "Close",
  loading: "Getting your list…",
  working: "Updating your list…",
  tryAgain: "Try again",
  /** The last change was kept here but is not on the server yet. */
  notSent:
    "Your last change has not reached the server yet. People may not see it until it does.",
  /** This browser holds no private keys for the account. */
  noSecret:
    "This account signs in a way that doesn't let this browser keep private-video keys, so you can't let people watch from here. Use an account made with a recovery key.",
  /** The account's first key was made in another browser (or cleared from this one). */
  keysElsewhere:
    "The keys to your private videos are in another browser, or were cleared from this one, so nothing was changed. Open this from the browser you posted them from.",
  unreadableKeys:
    "The private videos' keys saved in this browser belong to another account or are damaged, so nothing was changed. Sign in with the account that posted them.",
  notKept:
    "This browser couldn't save your list, so nothing was changed. Free some space or allow this site to store data, then try again.",
  boxCheck:
    "Something went wrong making your list, so nothing was sent. Try again.",
  full: "Your list is full. Take someone off before adding more.",
} as const;

/** Said after adding. */
export function addedWords(name: string): string {
  return `${name} can watch your private videos now.`;
}

/** Said when the person is already on the list. */
export function alreadyWords(name: string): string {
  return `${name} can already watch.`;
}

/** Said after taking someone off. */
export function removedWords(name: string): string {
  return `${name} is off your list. Private videos you post from now on are closed to them. The ones you already posted stay open to them.`;
}

/** Said when a person has not published what the creator needs to let them in. */
export function notReadyWords(name: string): string {
  return `${name} can't be let in yet. Ask them to open one of your private videos here once, then try again.`;
}

/** The name of the button that takes someone off, for a screen reader. */
export function removeName(name: string): string {
  return `Remove ${name} from the people who can watch`;
}
