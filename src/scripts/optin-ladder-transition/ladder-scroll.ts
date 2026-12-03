/**
 * Everything about scrolling on the parent: scroll anchoring, where the ladder
 * is relative to the screen, scrolling to it, and the auto-scroll on page load.
 */
import { logger, OptInLadderTransitionOptions } from "./constants";

/**
 * Formerly OptInLadderScrollFix (in production since November 2026).
 * When the iFrame height changes, the browser's scroll anchoring shifts the
 * page to keep the content below the iFrame in place. Disabling it keeps the
 * page still. Same fix as ENgrid's OptInLadder (fix/prevent-scroll-anchoring).
 */
export function preventScrollAnchoring() {
  document.documentElement.style.overflowAnchor = "none";
  logger.log("Scroll anchoring disabled on <html>");
}

// ---------------------------------------------------------------------------
// Ladder position
// ---------------------------------------------------------------------------

/**
 * True when the first part of the box (the whole box, or half the viewport if
 * the box is taller) ends above the bottom of the screen. Uses the visual
 * viewport so mobile browser toolbars are accounted for.
 */
function isTopPartOnScreenOrAbove(iframe: HTMLIFrameElement): boolean {
  const rect = iframe.getBoundingClientRect();
  // `any`: this project's TypeScript lib predates visualViewport typings.
  const viewportHeight: number =
    (window as any).visualViewport?.height ?? window.innerHeight;
  const mustBeVisible = Math.min(rect.height, viewportHeight / 2);
  return rect.top + mustBeVisible <= viewportHeight;
}

/**
 * Smooth-scrolls so the top of the ladder sits `scrollOffset` px below the top
 * of the screen, only when it isn't in view already. "In view" = the top is
 * below `scrollOffset` and the first part of the box fits on screen.
 * `reason` is only used in the logs.
 */
export function scrollLadderIntoView(
  iframe: HTMLIFrameElement,
  scrollOffset: number,
  reason: string
) {
  const rect = iframe.getBoundingClientRect();
  if (rect.top >= scrollOffset && isTopPartOnScreenOrAbove(iframe)) {
    logger.log(`Ladder already in view on ${reason}, not scrolling`);
    return;
  }
  const top = Math.max(0, Math.round(window.scrollY + rect.top - scrollOffset));
  const reduceMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)"
  ).matches;
  logger.log(
    `Ladder out of view on ${reason} (top at ${Math.round(rect.top)}px), scrolling to ${top}px`
  );
  window.scrollTo({ top, left: 0, behavior: reduceMotion ? "auto" : "smooth" });
}

// ---------------------------------------------------------------------------
// Auto-scroll on page load
// ---------------------------------------------------------------------------

/**
 * Scrolls to the ladder `autoScrollDelay` ms after the first `ready`.
 * Donors scroll to read the gift details, so each scroll restarts the timer.
 * A click or tap, a key press (other than scroll keys), interacting with the
 * ladder, or scrolling down to the ladder or past it cancels it.
 * It is also cancelled if the donor is already at or below the ladder on the
 * first ready or when the timer fires (e.g. the browser restored the scroll
 * position on reload): the page never scrolls the donor back up.
 */
export class OptInLadderAutoScroll {
  private armed = false;
  private timer: number | undefined;
  private removeListeners: (() => void) | null = null;
  private firstReadyHandled = false;

  /** Starts watching for donor interaction right away. `scrollToLadder` runs when the timer fires. */
  constructor(
    private iframe: HTMLIFrameElement,
    private options: Pick<OptInLadderTransitionOptions, "autoScroll" | "autoScrollDelay">,
    private scrollToLadder: () => void
  ) {
    if (!options.autoScroll) {
      logger.log("Auto-scroll disabled by options");
      return;
    }
    this.armed = true;
    this.removeListeners = this.listenForInteraction();
    logger.log("Auto-scroll armed (scrolling restarts the timer), waiting for the first ready");
  }

  /** First `ready` that isn't the end of a loading cycle: the initial step. */
  onInitialReady(height: number) {
    if (this.firstReadyHandled) return;
    this.firstReadyHandled = true;
    if (!this.armed) return;
    if (height <= 0) {
      this.cancel("nothing to show");
      return;
    }
    if (isTopPartOnScreenOrAbove(this.iframe)) {
      this.cancel("donor is already at or past the ladder");
      return;
    }
    logger.log(
      `Initial ready, auto-scroll in ${this.options.autoScrollDelay}ms unless the donor interacts`
    );
    this.schedule();
  }

  cancel(reason: string) {
    if (!this.armed) return;
    this.disarm();
    logger.log(`Auto-scroll cancelled: ${reason}`);
  }

  /** (Re)starts the timer. */
  private schedule() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (!this.armed) return;
      // Also catches a fast fling past the ladder that never produced a
      // scroll event with the ladder on screen.
      if (isTopPartOnScreenOrAbove(this.iframe)) {
        this.cancel("donor is at or past the ladder");
        return;
      }
      this.disarm();
      this.scrollToLadder();
    }, this.options.autoScrollDelay);
  }

  /** Called before our own scroll too, so it never cancels itself. */
  private disarm() {
    this.armed = false;
    window.clearTimeout(this.timer);
    this.removeListeners?.();
    this.removeListeners = null;
  }

  /** Each scroll restarts the timer, until the donor reaches the ladder. */
  private onScroll() {
    // Before the first ready the ladder has no height yet, so neither check means anything.
    if (!this.firstReadyHandled) return;
    if (isTopPartOnScreenOrAbove(this.iframe)) {
      this.cancel("donor scrolled to or past the ladder");
      return;
    }
    this.schedule();
  }

  /** Adds the window listeners and returns a function that removes them. */
  private listenForInteraction(): () => void {
    const listeners: [string, EventListener, AddEventListenerOptions | boolean][] = [];
    const listen = (
      type: string,
      handler: EventListener,
      options: AddEventListenerOptions | boolean = { passive: true, capture: true }
    ) => {
      window.addEventListener(type, handler, options);
      listeners.push([type, handler, options]);
    };

    listen("scroll", () => this.onScroll());
    // A tap fires `click`; a scroll gesture doesn't, so taps and scrolls
    // can be told apart (touchstart/pointerdown fire for both).
    listen("click", () => this.cancel("donor clicked or tapped"));
    // Keyboard scrolling restarts the timer through the scroll event;
    // any other key means the donor is doing something else.
    listen(
      "keydown",
      (event) => {
        if (!isScrollKey(event as KeyboardEvent)) this.cancel("donor pressed a key");
      },
      true
    );
    // Clicks inside the iFrame don't reach the parent, but they move focus
    // into it, which blurs the parent window.
    listen(
      "blur",
      () => {
        window.setTimeout(() => {
          if (document.activeElement === this.iframe) {
            this.cancel("donor interacted with the ladder");
          }
        }, 0);
      },
      false
    );

    return () =>
      listeners.forEach(([type, handler, options]) =>
        window.removeEventListener(type, handler, options)
      );
  }
}

/** Keys that scroll the page, unless the donor is typing in a field. */
function isScrollKey(event: KeyboardEvent): boolean {
  const scrollKeys = [
    "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Spacebar",
  ];
  const target = event.target as HTMLElement | null;
  // indexOf instead of includes: tsconfig targets ES2015, which has no Array.prototype.includes.
  const typing =
    !!target &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].indexOf(target.tagName) !== -1);
  return !typing && scrollKeys.indexOf(event.key) !== -1;
}
