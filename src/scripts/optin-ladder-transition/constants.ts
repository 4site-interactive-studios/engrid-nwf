/**
 * Message protocol and options for the Opt-In Ladder transition.
 *
 * Messages are posted from the Opt-In Ladder iFrame (child) to the
 * Thank You Page (parent). Every type uses the `engrid-optin-ladder:` prefix
 * so the parent can tell them apart from ENgrid's generic iFrame messages
 * (`frameHeight`, `scroll`, `scrollTo`, `status`).
 *
 * ENgrid migration: move this file into packages/scripts/src as part of
 * OptInLadder (or interfaces/), and merge the options into OptInLadderOptions.
 */

export const OPTIN_LADDER_MESSAGE_PREFIX = "engrid-optin-ladder:";

export const OptInLadderMessage = {
  /** Child → parent: a valid opt-in submit started. The next page is loading. */
  LOADING: `${OPTIN_LADDER_MESSAGE_PREFIX}loading`,
  /** Child → parent: the step (or final message) is rendered and settled. Carries `height`. */
  READY: `${OPTIN_LADDER_MESSAGE_PREFIX}ready`,
} as const;

export type OptInLadderMessageType =
  (typeof OptInLadderMessage)[keyof typeof OptInLadderMessage];

export interface OptInLadderTransitionMessage {
  type: OptInLadderMessageType;
  /** Final iFrame height in px. Sent with READY. 0 means "nothing to show". */
  height?: number;
  /** EN page number of the iFrame page that sent the message. */
  pageNumber?: number | null;
}

export interface OptInLadderTransitionOptions {
  /** Max time (ms) the parent stays in the loading state before releasing everything. */
  timeout: number;
  /** Scroll to the ladder on page load if the donor hasn't interacted yet. */
  autoScroll: boolean;
  /**
   * Idle time (ms) before the automatic scroll to the ladder. Counted from the
   * first READY, or from the donor's last scroll when autoScrollRestartOnScroll applies.
   */
  autoScrollDelay: number;
  /**
   * When a scroll restarts the auto-scroll timer instead of cancelling it.
   * `true` = always, a string = only when that media query matches,
   * `false` = a scroll always cancels the auto-scroll.
   */
  autoScrollRestartOnScroll: boolean | string;
  /** Time (ms) without size changes before the child considers its layout settled. */
  settleDelay: number;
  /** Max time (ms) the child waits for the layout to settle before sending READY anyway. */
  settleMaxWait: number;
  /** Space (px) kept above the ladder when the parent scrolls it into view. */
  scrollOffset: number;
  /** Text announced by the loader (visually hidden, read by screen readers). */
  loaderText: string;
}

export const OptInLadderTransitionDefaults: OptInLadderTransitionOptions = {
  timeout: 10000,
  autoScroll: true,
  autoScrollDelay: 15000,
  autoScrollRestartOnScroll: true,
  settleDelay: 150,
  settleMaxWait: 2000,
  scrollOffset: 18,
  loaderText: "Loading…",
};
