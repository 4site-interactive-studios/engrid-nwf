/**
 * TEMPORARY (theme-only): lets OptInLadderTransition stop ENgrid's iFrame
 * messages (`frameHeight`, `scroll`) before ENgrid's iFrame listener sees them.
 *
 * Why it must be installed before `new App()`: ENgrid's iFrame registers its
 * window `message` listener during App startup. Being a capture listener is
 * not enough to run first (verified in Chrome: ENgrid's bubble listener still
 * ran before a capture listener added later), so this listener has to be
 * registered earlier than ENgrid's.
 *
 * ENgrid version: delete this file. iFrame's parent listener skips
 * `frameHeight` and `scroll` for the ladder iFrame while OptInLadder is loading.
 */

/** Returns true when the message must not reach ENgrid's listener. */
export type EngridMessageFilter = (event: MessageEvent) => boolean;

let installed = false;
let filter: EngridMessageFilter | null = null;

export function installEngridMessageGuard() {
  if (installed) return;
  installed = true;
  window.addEventListener(
    "message",
    (event: MessageEvent) => {
      if (filter && filter(event)) event.stopImmediatePropagation();
    },
    true
  );
}

export function isEngridMessageGuardInstalled(): boolean {
  return installed;
}

export function setEngridMessageFilter(newFilter: EngridMessageFilter | null) {
  filter = newFilter;
}
