/**
 * TEMPORARY (theme-only) component: smooth transition between Opt-In Ladder steps.
 * Will be migrated into ENgrid's OptInLadder / iFrame in January. See MIGRATION.md.
 *
 * Parent (Thank You Page that hosts `.opt-in-ladder-iframe`):
 *   on `loading`, locks the iFrame height and shows a loader over it;
 *   on `ready`, applies the final height and removes the loader;
 *   on both, scrolls the top of the box into view when it isn't visible;
 *   on page load, scrolls to the box `autoScrollDelay` ms after the first
 *   `ready`, unless the donor scrolled, tapped, clicked or pressed a key
 *   (by default a scroll restarts the timer instead of cancelling it, and
 *   reaching or passing the box cancels it);
 *   releases everything after `timeout` ms if `ready` never arrives.
 * Child (the Opt-In Ladder page inside the iFrame):
 *   page 1 sends `loading` on a valid submit, and `ready` once the step is settled;
 *   page 2 sends `ready` only when it shows the final message (no redirect).
 *
 * Must be constructed BEFORE `new OptInLadder()` (see captureLadderState()).
 */
import { ENGrid, EngridLogger, EnForm } from "@4site/engrid-scripts";
import {
  OPTIN_LADDER_MESSAGE_PREFIX,
  OptInLadderMessage,
  OptInLadderMessageType,
  OptInLadderTransitionDefaults,
  OptInLadderTransitionMessage,
  OptInLadderTransitionOptions,
} from "./constants";
import {
  installEngridMessageGuard,
  isEngridMessageGuardInstalled,
  setEngridMessageFilter,
} from "./engrid-message-guard";
import "./optin-ladder-transition.scss";

/** The sessionStorage values OptInLadder.runAsChildThankYou() decides on. */
interface LadderState {
  step: number;
  totalSteps: number;
  stop: boolean;
  persistStop: boolean;
}

export class OptInLadderTransition {
  private logger: EngridLogger = new EngridLogger(
    "OptInLadderTransition",
    "white",
    "darkgreen",
    "⏳"
  );
  private _form: EnForm = EnForm.getInstance();
  private options: OptInLadderTransitionOptions;

  // Parent state
  private iframe: HTMLIFrameElement | null = null;
  private loader: HTMLDivElement | null = null;
  private status: HTMLDivElement | null = null;
  private isLoading = false;
  private lockedHeight: number | null = null;
  private loadingTimeout: number | undefined;
  /** Last height ENgrid tried to apply while loading; restored on timeout. */
  private lastBlockedFrameHeight: number | null = null;
  // Auto-scroll on initial load
  private autoScrollArmed = false;
  private autoScrollTimer: number | undefined;
  private autoScrollCleanup: (() => void) | null = null;
  private firstReadyHandled = false;
  /** True when a scroll restarts the timer instead of cancelling it (see armAutoScroll). */
  private autoScrollIdleMode = false;

  /**
   * TEMPORARY (theme-only): call before `new App()`. See engrid-message-guard.ts.
   * ENgrid version: not needed.
   */
  static installEngridMessageGuard() {
    installEngridMessageGuard();
  }

  constructor(options: Partial<OptInLadderTransitionOptions> = {}) {
    this.options = { ...OptInLadderTransitionDefaults, ...options };
    if (!this.inIframe()) {
      this.runAsParent();
    } else {
      this.runAsChild();
    }
  }

  // ---------------------------------------------------------------------------
  // Parent (Thank You Page)
  // ---------------------------------------------------------------------------

  private runAsParent() {
    if (!ENGrid.isThankYouPage()) {
      this.logger.log("Not a Thank You Page");
      return;
    }
    // This component is constructed before OptInLadder, which injects the
    // iFrame synchronously, so set up on the next task.
    window.setTimeout(() => this.setupParent(), 0);
  }

  private setupParent() {
    this.iframe = document.querySelector<HTMLIFrameElement>(
      ".opt-in-ladder-iframe"
    );
    if (!this.iframe) {
      this.logger.log("No Opt-In Ladder iFrame found");
      return;
    }
    this.logger.log("Running as Parent", this.options);
    this.preventScrollAnchoring();
    this.createLoader(this.iframe);
    this.blockEngridIframeMessagesWhileLoading(this.iframe);
    this.armAutoScroll();
    window.addEventListener("message", (event) => this.onParentMessage(event));
  }

  private onParentMessage(event: MessageEvent) {
    if (!this.isLadderMessage(event)) return;
    const message = event.data;
    switch (message.type) {
      case OptInLadderMessage.LOADING:
        this.logger.log(`Parent received "${message.type}"`, message);
        this.cancelAutoScroll("ladder submitted");
        this.startLoading();
        break;
      case OptInLadderMessage.READY:
        this.logger.log(
          `Parent received "${message.type}" (height ${message.height}px)`,
          message
        );
        if (this.isLoading) {
          this.finishLoading(message.height ?? 0);
        } else {
          this.onInitialReady(message.height ?? 0);
        }
        break;
      default:
        this.logger.log(`Parent received unknown "${message.type}"`, message);
    }
  }

  /**
   * Formerly OptInLadderScrollFix (in production since November 2026).
   * When the iFrame height changes, the browser's scroll anchoring shifts the
   * page to keep the content below the iFrame in place. Disabling it keeps the
   * page still. Same fix as ENgrid's OptInLadder (fix/prevent-scroll-anchoring).
   */
  private preventScrollAnchoring() {
    document.documentElement.style.overflowAnchor = "none";
    this.logger.log("Scroll anchoring disabled on <html>");
  }

  // ---- Auto-scroll on initial load -------------------------------------------

  /**
   * Starts watching for donor interaction as soon as the parent is set up.
   * Two modes, picked once on page load from `autoScrollRestartOnScroll`:
   * - "idle" (default, all screens): donors scroll to read the gift details,
   *   so a scroll restarts the timer and the auto-scroll fires after
   *   `autoScrollDelay` ms without scrolling. A click or tap, a key press
   *   (other than scroll keys) or interacting with the ladder cancels it, and
   *   so does scrolling down to the ladder or past it.
   * - "cancel" (option `false`, or a media query that doesn't match): any
   *   scroll, tap, click or key press before the auto-scroll cancels it.
   * In both modes, the auto-scroll is also cancelled if the donor is already
   * at or below the ladder on the first ready or when the timer fires (e.g. the
   * browser restored the scroll position on reload): the page never scrolls up.
   */
  private armAutoScroll() {
    if (!this.options.autoScroll) {
      this.logger.log("Auto-scroll disabled by options");
      return;
    }
    this.autoScrollArmed = true;
    const query = this.options.autoScrollRestartOnScroll;
    const idleMode =
      query === true ||
      (typeof query === "string" && !!window.matchMedia?.(query).matches);
    this.autoScrollIdleMode = idleMode;
    const listeners: [string, EventListener, AddEventListenerOptions | boolean][] = [];
    const listen = (
      type: string,
      handler: EventListener,
      options: AddEventListenerOptions | boolean = { passive: true, capture: true }
    ) => {
      window.addEventListener(type, handler, options);
      listeners.push([type, handler, options]);
    };

    if (idleMode) {
      // A tap fires `click`; a scroll gesture doesn't, so taps and scrolls
      // can be told apart (touchstart/pointerdown fire for both).
      const onScroll = () => this.onIdleModeScroll();
      listen("scroll", onScroll);
      listen("click", () => this.cancelAutoScroll("donor clicked or tapped"));
      // Keyboard scrolling restarts the timer through the scroll event;
      // any other key means the donor is doing something else.
      listen(
        "keydown",
        (event) => {
          if (!this.isScrollKey(event as KeyboardEvent)) {
            this.cancelAutoScroll("donor pressed a key");
          }
        },
        true
      );
    } else {
      const startScrollY = window.scrollY;
      listen("scroll", () => {
        // Ignore tiny layout-driven shifts; a real scroll moves the page more.
        if (Math.abs(window.scrollY - startScrollY) > 50) {
          this.cancelAutoScroll("donor scrolled");
        }
      });
      listen("wheel", () => this.cancelAutoScroll("donor scrolled (wheel)"));
      listen("touchstart", () => this.cancelAutoScroll("donor touched the page"));
      listen("pointerdown", () => this.cancelAutoScroll("donor clicked"));
      listen("keydown", () => this.cancelAutoScroll("donor pressed a key"), true);
    }
    // Clicks inside the iFrame don't reach the parent, but they move focus
    // into it, which blurs the parent window.
    listen(
      "blur",
      () => {
        window.setTimeout(() => {
          if (document.activeElement === this.iframe) {
            this.cancelAutoScroll("donor interacted with the ladder");
          }
        }, 0);
      },
      false
    );
    this.autoScrollCleanup = () => {
      listeners.forEach(([type, handler, options]) =>
        window.removeEventListener(type, handler, options)
      );
    };
    this.logger.log(
      `Auto-scroll armed (${idleMode ? "idle mode: scrolling restarts the timer" : "cancel mode: any interaction cancels"}), waiting for the first ready`
    );
  }

  private isScrollKey(event: KeyboardEvent): boolean {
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

  /** Idle mode: each scroll restarts the timer, until the donor reaches the ladder. */
  private onIdleModeScroll() {
    // Before the first ready the ladder has no height yet, so neither check means anything.
    if (!this.firstReadyHandled) return;
    if (this.hasReachedLadder()) {
      this.cancelAutoScroll("donor scrolled to or past the ladder");
      return;
    }
    this.scheduleAutoScroll();
  }

  /**
   * True once the top part of the ladder is on screen or above it, i.e. the
   * donor is at the ladder or below it. Checked on every scroll and again
   * before the auto-scroll fires, so a fast fling past the ladder (which may
   * never produce a scroll event with the ladder on screen) still counts.
   */
  private hasReachedLadder(): boolean {
    if (!this.iframe) return false;
    const rect = this.iframe.getBoundingClientRect();
    // `any`: this project's TypeScript lib predates visualViewport typings.
    const viewportHeight: number =
      (window as any).visualViewport?.height ?? window.innerHeight;
    const mustBeVisible = Math.min(rect.height, viewportHeight / 2);
    return rect.top + mustBeVisible <= viewportHeight;
  }

  /** First `ready` that isn't the end of a loading cycle: the initial step. */
  private onInitialReady(height: number) {
    if (this.firstReadyHandled) return;
    this.firstReadyHandled = true;
    if (!this.autoScrollArmed) return;
    if (height <= 0) {
      this.cancelAutoScroll("nothing to show");
      return;
    }
    if (this.hasReachedLadder()) {
      this.cancelAutoScroll("donor is already at or past the ladder");
      return;
    }
    this.logger.log(
      `Initial ready, auto-scroll in ${this.options.autoScrollDelay}ms unless the donor interacts`
    );
    this.scheduleAutoScroll();
  }

  /** (Re)starts the auto-scroll timer. */
  private scheduleAutoScroll() {
    window.clearTimeout(this.autoScrollTimer);
    this.autoScrollTimer = window.setTimeout(() => {
      if (!this.autoScrollArmed) return;
      if (this.hasReachedLadder()) {
        this.cancelAutoScroll("donor is at or past the ladder");
        return;
      }
      this.disarmAutoScroll();
      this.ensureLadderInView("auto-scroll");
    }, this.options.autoScrollDelay);
  }

  private cancelAutoScroll(reason: string) {
    if (!this.autoScrollArmed) return;
    this.disarmAutoScroll();
    this.logger.log(`Auto-scroll cancelled: ${reason}`);
  }

  /** Called before our own scroll too, so it never cancels itself. */
  private disarmAutoScroll() {
    this.autoScrollArmed = false;
    window.clearTimeout(this.autoScrollTimer);
    this.autoScrollCleanup?.();
    this.autoScrollCleanup = null;
  }

  /** Only accept prefixed messages coming from the ladder iFrame itself. */
  private isLadderMessage(
    event: MessageEvent
  ): event is MessageEvent & { data: OptInLadderTransitionMessage } {
    return (
      !!this.iframe &&
      event.source === this.iframe.contentWindow &&
      typeof event.data?.type === "string" &&
      event.data.type.startsWith(OPTIN_LADDER_MESSAGE_PREFIX)
    );
  }

  /**
   * Overlay (visual) + status (screen readers), both inserted right after the
   * iFrame. The iFrame itself is never moved: moving it would reload it.
   */
  private createLoader(iframe: HTMLIFrameElement) {
    const loader = document.createElement("div");
    loader.className = "engrid-optin-ladder-loader";
    loader.setAttribute("aria-hidden", "true");
    loader.innerHTML = `<div class="engrid-optin-ladder-loader__spinner"></div>`;

    // Live region must exist before its text changes to be announced.
    const status = document.createElement("div");
    status.className = "engrid-optin-ladder-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    iframe.insertAdjacentElement("afterend", loader);
    loader.insertAdjacentElement("afterend", status);
    this.loader = loader;
    this.status = status;
  }

  private startLoading() {
    if (!this.iframe || !this.loader || !this.status) return;
    window.clearTimeout(this.loadingTimeout);
    this.loadingTimeout = window.setTimeout(
      () => this.onLoadingTimeout(),
      this.options.timeout
    );
    if (this.isLoading) {
      this.logger.log("Already loading, timeout restarted");
      return;
    }
    this.isLoading = true;
    this.lastBlockedFrameHeight = null;

    // Lock the current height so the box keeps its size while the iFrame
    // navigates (page 2 hides itself and reports 0px).
    const height = this.iframe.getBoundingClientRect().height;
    this.lockedHeight = height;
    this.iframe.style.height = `${height}px`;
    this.iframe.setAttribute("aria-busy", "true");
    this.showLoader(height);
    this.status.textContent = this.options.loaderText;
    this.logger.log(`Loading: height locked at ${height}px`);
    this.ensureLadderInView("loading");
  }

  private finishLoading(height: number) {
    if (!this.iframe) return;
    this.applyHeight(height);
    this.release();
    this.logger.log(`Ready: height set to ${height}px, loader removed`);
    if (height > 0) this.ensureLadderInView("ready");
  }

  /**
   * Smooth-scrolls so the top of the ladder is visible, only when needed.
   * "In view" = the top is below `scrollOffset` and the first part of the box
   * (the whole box, or half the viewport if the box is taller) fits on screen.
   * Uses the visual viewport so mobile browser toolbars are accounted for.
   */
  private ensureLadderInView(reason: string) {
    if (!this.iframe) return;
    if (this.isLadderInView()) {
      this.logger.log(`Ladder already in view on ${reason}, not scrolling`);
      return;
    }
    const rect = this.iframe.getBoundingClientRect();
    const offset = this.options.scrollOffset;
    const top = Math.max(0, Math.round(window.scrollY + rect.top - offset));
    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    this.logger.log(
      `Ladder out of view on ${reason} (top at ${Math.round(rect.top)}px), scrolling to ${top}px`
    );
    window.scrollTo({ top, left: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }

  /** See ensureLadderInView() for what "in view" means. */
  private isLadderInView(): boolean {
    if (!this.iframe) return false;
    const rect = this.iframe.getBoundingClientRect();
    // `any`: this project's TypeScript lib predates visualViewport typings.
    const viewportHeight: number =
      (window as any).visualViewport?.height ?? window.innerHeight;
    const mustBeVisible = Math.min(rect.height, viewportHeight / 2);
    const topVisible = rect.top >= this.options.scrollOffset;
    const enoughVisible = rect.top + mustBeVisible <= viewportHeight;
    return topVisible && enoughVisible;
  }

  private onLoadingTimeout() {
    this.logger.warn(
      `Timeout after ${this.options.timeout}ms without "ready", releasing`
    );
    // Go back to ENgrid's normal behavior: apply the last height it sent.
    if (this.lastBlockedFrameHeight !== null) {
      this.applyHeight(this.lastBlockedFrameHeight);
    }
    this.release();
  }

  /** Same effect as ENgrid's iFrame `frameHeight` handler. */
  private applyHeight(height: number) {
    if (!this.iframe) return;
    this.iframe.style.height = `${height}px`;
    this.iframe.classList.toggle("loaded", height > 0);
  }

  private release() {
    window.clearTimeout(this.loadingTimeout);
    this.isLoading = false;
    this.lockedHeight = null;
    this.lastBlockedFrameHeight = null;
    this.iframe?.removeAttribute("aria-busy");
    this.hideLoader();
    if (this.status) this.status.textContent = "";
  }

  /** Covers the iFrame exactly, without changing the space it takes in the flow. */
  private showLoader(height: number) {
    if (!this.iframe || !this.loader) return;
    const loader = this.loader;
    loader.style.height = `${height}px`;
    loader.style.marginTop = "0";
    loader.style.marginBottom = "0";
    loader.classList.add("engrid-optin-ladder-loader--active");
    // Distance from the iFrame top to the loader top: the iFrame height plus
    // any gap (e.g. an inline iFrame's baseline gap).
    const offset =
      loader.getBoundingClientRect().top -
      this.iframe.getBoundingClientRect().top;
    loader.style.marginTop = `${-offset}px`;
    loader.style.marginBottom = `${offset - height}px`;
  }

  private hideLoader() {
    this.loader?.classList.remove("engrid-optin-ladder-loader--active");
  }

  /**
   * TEMPORARY (theme-only): ENgrid's iFrame parent listener applies every
   * `frameHeight` (0px, then ~1900px, then the final height) and `scroll`
   * message from the ladder iFrame, which is what makes the page jump.
   * The theme can't change that listener, so it stops those messages while
   * loading through a guard listener registered before `new App()`
   * (see engrid-message-guard.ts).
   * ENgrid version: iFrame's parent listener skips `frameHeight` and `scroll`
   * for the ladder iFrame while OptInLadder is loading (shared state or a
   * data attribute on the iFrame), so no interception is needed.
   */
  private blockEngridIframeMessagesWhileLoading(iframe: HTMLIFrameElement) {
    if (!isEngridMessageGuardInstalled()) {
      this.logger.warn(
        "Message guard was not installed before new App(), installing late: ENgrid may still see frameHeight/scroll"
      );
      installEngridMessageGuard();
    }
    setEngridMessageFilter((event: MessageEvent) => {
      if (!this.isLoading || event.source !== iframe.contentWindow) return false;
      const data = event.data;
      if (!data || typeof data !== "object") return false;
      if (data.hasOwnProperty("frameHeight")) {
        this.lastBlockedFrameHeight = Number(data.frameHeight) || 0;
        this.logger.log(
          `Blocked ENgrid frameHeight ${data.frameHeight}px while loading`
        );
        return true;
      }
      if (data.hasOwnProperty("scroll")) {
        this.logger.log(`Blocked ENgrid scroll (${data.scroll}) while loading`);
        return true;
      }
      return false;
    });
    // Safety net for browsers that run ENgrid's bubble listener first anyway:
    // put the locked height back before the next paint.
    new MutationObserver(() => {
      if (!this.isLoading || this.lockedHeight === null) return;
      const locked = `${this.lockedHeight}px`;
      if (iframe.style.height !== locked) {
        this.logger.log(
          `ENgrid changed the height to ${iframe.style.height} while loading, restoring ${locked}`
        );
        iframe.style.height = locked;
      }
    }).observe(iframe, { attributes: true, attributeFilter: ["style"] });
  }

  // ---------------------------------------------------------------------------
  // Child (Opt-In Ladder page inside the iFrame)
  // ---------------------------------------------------------------------------

  private runAsChild() {
    if (!this.isEmbeddedThankYouPage()) {
      this.logger.log("Not Embedded on a Thank You Page");
      return;
    }
    if (ENGrid.getPageNumber() === 1) {
      this.runAsChildRegular();
    } else {
      this.runAsChildThankYou();
    }
  }

  /** Page 1: the visible opt-in step. */
  private runAsChildRegular() {
    if (!document.querySelector(".optin-ladder")) {
      this.logger.log("No optin-ladder elements found");
      return;
    }
    this.logger.log("Running as Child (page 1)");
    // EnForm.onSubmit only fires after client-side validation passes,
    // so a validation error (e.g. SMS without a phone) never sends `loading`.
    this._form.onSubmit.subscribe(() => this.onChildSubmit());
    // OptInLadder runs right after this constructor and trims the steps
    // synchronously, so check the result on the next task.
    window.setTimeout(() => this.sendReadyForRegularPage(), 0);
  }

  private sendReadyForRegularPage() {
    if (this.isPageHidden()) {
      // No remaining steps (or no email): OptInLadder hid the page.
      this.logger.log("Page 1 is hidden by OptInLadder, nothing to show");
      this.sendToParent(OptInLadderMessage.READY, { height: 0 });
      return;
    }
    if (!document.querySelector(".en__component--formblock.optin-ladder")) {
      // OptInLadder is redirecting (opt-in-ladder-persist) or the page is misconfigured.
      this.logger.log("No step left on page 1, not sending ready");
      return;
    }
    this.whenLayoutSettles((height) =>
      this.sendToParent(OptInLadderMessage.READY, { height })
    );
  }

  /** Page 2: either redirects back to page 1 or shows the final message. */
  private runAsChildThankYou() {
    this.logger.log("Running as Child (page 2)");
    const state = this.captureLadderState();
    if (this.willChildThankYouRedirect(state)) {
      this.logger.log("Page 2 will redirect, not sending ready", state);
      return;
    }
    this.logger.log("Page 2 is final, sending ready once settled", state);
    // Let OptInLadder (constructed right after) hide or show the page first.
    window.setTimeout(() => {
      if (this.isPageHidden()) {
        this.sendToParent(OptInLadderMessage.READY, { height: 0 });
        return;
      }
      this.whenLayoutSettles((height) =>
        this.sendToParent(OptInLadderMessage.READY, { height })
      );
    }, 0);
  }

  /**
   * TEMPORARY (theme-only): OptInLadder.runAsChildThankYou() clears this
   * sessionStorage in its final branch, so the theme has to read it before
   * OptInLadder runs (that is why this component is constructed first).
   * ENgrid version: send READY directly from the non-redirect branches of
   * runAsChildThankYou(); no snapshot and no ordering requirement.
   */
  private captureLadderState(): LadderState {
    const ladder = JSON.parse(
      sessionStorage.getItem("engrid.optin-ladder") || "{}"
    );
    return {
      step: ladder.step || 0,
      totalSteps: ladder.totalSteps || 0,
      stop: !!sessionStorage.getItem("engrid.optin-ladder-stop"),
      persistStop: !!sessionStorage.getItem("engrid.optin-ladder-persist-stop"),
    };
  }

  /**
   * TEMPORARY (theme-only): same decision as OptInLadder.runAsChildThankYou(),
   * duplicated because ENgrid doesn't expose it.
   * ENgrid version: not needed, the branches of runAsChildThankYou() are the rule.
   */
  private willChildThankYouRedirect(state: LadderState): boolean {
    if (state.persistStop) return false; // shows the thank-you page
    if (state.stop) return false; // donor declined: shows the thank-you page
    if (state.totalSteps === 0) {
      // hidePage(): with opt-in-ladder-persist it redirects to page 2, otherwise it hides.
      return ENGrid.getBodyData("opt-in-ladder-persist") === "true";
    }
    if (state.step <= state.totalSteps) return true; // back to page 1 for the next step
    return false; // ladder finished: shows the thank-you page
  }

  private onChildSubmit() {
    // Another onSubmit subscriber can still cancel the submit (form.submit = false)
    // or delay it (form.submitPromise). Check once the dispatch has finished.
    window.setTimeout(() => {
      if (!this._form.submit) {
        this.logger.log("Submit cancelled by another handler, not sending loading");
        return;
      }
      const submitPromise = this._form.submitPromise;
      if (submitPromise instanceof Promise) {
        submitPromise.then((ok) => {
          if (ok) this.sendToParent(OptInLadderMessage.LOADING);
        });
        return;
      }
      this.sendToParent(OptInLadderMessage.LOADING);
    }, 0);
  }

  /**
   * Calls back with the body height once it stops changing for `settleDelay` ms
   * (after web fonts are ready), or after `settleMaxWait` ms at most.
   */
  private whenLayoutSettles(callback: (height: number) => void) {
    const start = Date.now();
    let settleTimer: number | undefined;
    let maxTimer: number | undefined;
    let observer: { disconnect(): void } | null = null;
    let done = false;

    const finish = (reason: string) => {
      if (done) return;
      done = true;
      window.clearTimeout(settleTimer);
      window.clearTimeout(maxTimer);
      observer?.disconnect();
      const height = document.body.offsetHeight;
      this.logger.log(
        `Layout settled (${reason}) after ${Date.now() - start}ms at ${height}px`
      );
      callback(height);
    };
    const restartSettleTimer = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(
        () => finish("quiet"),
        this.options.settleDelay
      );
    };

    maxTimer = window.setTimeout(
      () => finish("max wait"),
      this.options.settleMaxWait
    );
    const fontsReady: Promise<unknown> =
      (document as any).fonts?.ready ?? Promise.resolve();
    fontsReady.then(() => {
      if (done) return;
      // `any`: this project's TypeScript lib predates ResizeObserver typings.
      const RO = (window as any).ResizeObserver;
      if (RO) {
        // The observer fires once right away, which starts the first timer.
        const resizeObserver = new RO(restartSettleTimer);
        resizeObserver.observe(document.body);
        observer = resizeObserver;
      } else {
        restartSettleTimer();
      }
    });
  }

  private sendToParent(
    type: OptInLadderMessageType,
    data: Omit<OptInLadderTransitionMessage, "type"> = {}
  ) {
    const message: OptInLadderTransitionMessage = {
      type,
      pageNumber: ENGrid.getPageNumber(),
      ...data,
    };
    this.logger.log(`Child sending "${type}"`, message);
    window.parent.postMessage(message, "*");
  }

  // ---------------------------------------------------------------------------
  // Helpers (same as OptInLadder's private helpers; reuse them after migration)
  // ---------------------------------------------------------------------------

  private inIframe(): boolean {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }

  private isEmbeddedThankYouPage(): boolean {
    return ENGrid.getBodyData("embedded") === "thank-you-page-donation";
  }

  /** OptInLadder.hidePage() adds `.hide` to #engrid. */
  private isPageHidden(): boolean {
    return !!document.getElementById("engrid")?.classList.contains("hide");
  }
}
