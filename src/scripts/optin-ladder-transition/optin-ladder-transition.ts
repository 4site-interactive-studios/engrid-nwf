/**
 * TEMPORARY (theme-only) component: smooth transition between Opt-In Ladder steps.
 * Will be migrated into ENgrid's OptInLadder / iFrame in January. See MIGRATION.md.
 *
 * This file has the entry point and the parent side (Thank You Page that hosts
 * `.opt-in-ladder-iframe`):
 *   on `loading`, locks the iFrame height and shows a loader over it;
 *   on `ready`, applies the final height and removes the loader;
 *   on both, scrolls the top of the box into view when it isn't visible;
 *   releases everything after `timeout` ms if `ready` never arrives.
 * Scrolling and the auto-scroll on page load live in ladder-scroll.ts.
 * The child side (the Opt-In Ladder page inside the iFrame) lives in child.ts.
 *
 * Must be constructed BEFORE `new OptInLadder()` (see captureLadderState() in child.ts).
 */
import { ENGrid } from "@4site/engrid-scripts";
import {
  logger,
  OPTIN_LADDER_MESSAGE_PREFIX,
  OptInLadderMessage,
  OptInLadderTransitionDefaults,
  OptInLadderTransitionMessage,
  OptInLadderTransitionOptions,
} from "./constants";
import {
  installEngridMessageGuard,
  isEngridMessageGuardInstalled,
  setEngridMessageFilter,
} from "./engrid-message-guard";
import { OptInLadderChild } from "./child";
import {
  OptInLadderAutoScroll,
  preventScrollAnchoring,
  scrollLadderIntoView,
} from "./ladder-scroll";
import "./optin-ladder-transition.scss";

export class OptInLadderTransition {
  private options: OptInLadderTransitionOptions;

  // Parent state
  private iframe: HTMLIFrameElement | null = null;
  private loader: HTMLDivElement | null = null;
  private status: HTMLDivElement | null = null;
  private autoScroll: OptInLadderAutoScroll | null = null;
  private isLoading = false;
  private loadingTimeout: number | undefined;
  /** Last height ENgrid tried to apply while loading; restored on timeout. */
  private lastBlockedFrameHeight: number | null = null;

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
      // Synchronous on purpose: page 2 must read the ladder state before OptInLadder clears it.
      new OptInLadderChild(this.options);
    }
  }

  private inIframe(): boolean {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }

  // ---------------------------------------------------------------------------
  // Parent setup
  // ---------------------------------------------------------------------------

  private runAsParent() {
    if (!ENGrid.isThankYouPage()) {
      logger.log("Not a Thank You Page");
      return;
    }
    // This component is constructed before OptInLadder, which injects the
    // iFrame synchronously, so set up on the next task.
    window.setTimeout(() => this.setupParent(), 0);
  }

  private setupParent() {
    const iframe = document.querySelector<HTMLIFrameElement>(
      ".opt-in-ladder-iframe"
    );
    if (!iframe) {
      logger.log("No Opt-In Ladder iFrame found");
      return;
    }
    this.iframe = iframe;
    logger.log("Running as Parent", this.options);
    preventScrollAnchoring();
    this.createLoader(iframe);
    this.blockEngridIframeMessagesWhileLoading(iframe);
    this.autoScroll = new OptInLadderAutoScroll(iframe, this.options, () =>
      this.scrollIntoView("auto-scroll")
    );
    window.addEventListener("message", (event) => this.onParentMessage(event));
  }

  private onParentMessage(event: MessageEvent) {
    if (!this.isLadderMessage(event)) return;
    const message = event.data;
    switch (message.type) {
      case OptInLadderMessage.LOADING:
        logger.log(`Parent received "${message.type}"`, message);
        this.autoScroll?.cancel("ladder submitted");
        this.startLoading();
        break;
      case OptInLadderMessage.READY:
        logger.log(
          `Parent received "${message.type}" (height ${message.height}px)`,
          message
        );
        if (this.isLoading) {
          this.finishLoading(message.height ?? 0);
        } else {
          this.autoScroll?.onInitialReady(message.height ?? 0);
        }
        break;
      default:
        logger.log(`Parent received unknown "${message.type}"`, message);
    }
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

  // ---------------------------------------------------------------------------
  // Loading cycle
  // ---------------------------------------------------------------------------

  private startLoading() {
    if (!this.iframe || !this.loader || !this.status) return;
    window.clearTimeout(this.loadingTimeout);
    this.loadingTimeout = window.setTimeout(
      () => this.onLoadingTimeout(),
      this.options.timeout
    );
    if (this.isLoading) {
      logger.log("Already loading, timeout restarted");
      return;
    }
    this.isLoading = true;
    this.lastBlockedFrameHeight = null;

    // Lock the current height so the box keeps its size while the iFrame
    // navigates (page 2 hides itself and reports 0px).
    const height = this.iframe.getBoundingClientRect().height;
    this.iframe.style.height = `${height}px`;
    this.iframe.setAttribute("aria-busy", "true");
    this.showLoader(height);
    this.status.textContent = this.options.loaderText;
    logger.log(`Loading: height locked at ${height}px`);
    this.scrollIntoView("loading");
  }

  private finishLoading(height: number) {
    this.applyHeight(height);
    this.release();
    logger.log(`Ready: height set to ${height}px, loader removed`);
    if (height > 0) this.scrollIntoView("ready");
  }

  private onLoadingTimeout() {
    logger.warn(`Timeout after ${this.options.timeout}ms without "ready", releasing`);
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
    this.lastBlockedFrameHeight = null;
    this.iframe?.removeAttribute("aria-busy");
    this.loader?.classList.remove("engrid-optin-ladder-loader--active");
    if (this.status) this.status.textContent = "";
  }

  private scrollIntoView(reason: string) {
    if (this.iframe) {
      scrollLadderIntoView(this.iframe, this.options.scrollOffset, reason);
    }
  }

  // ---------------------------------------------------------------------------
  // Loader
  // ---------------------------------------------------------------------------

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
      loader.getBoundingClientRect().top - this.iframe.getBoundingClientRect().top;
    loader.style.marginTop = `${-offset}px`;
    loader.style.marginBottom = `${offset - height}px`;
  }

  // ---------------------------------------------------------------------------
  // TEMPORARY (theme-only)
  // ---------------------------------------------------------------------------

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
      logger.warn(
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
        logger.log(`Blocked ENgrid frameHeight ${data.frameHeight}px while loading`);
        return true;
      }
      if (data.hasOwnProperty("scroll")) {
        logger.log(`Blocked ENgrid scroll (${data.scroll}) while loading`);
        return true;
      }
      return false;
    });
  }
}
