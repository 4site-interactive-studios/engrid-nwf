/**
 * Child side: the Opt-In Ladder page inside the iFrame.
 *
 * Page 1 sends `loading` on a valid submit, and `ready` once the step is settled.
 * Page 2 sends `ready` only when it shows the final message (no redirect).
 *
 * Runs synchronously from the OptInLadderTransition constructor, before
 * `new OptInLadder()` (see captureLadderState()).
 */
import { ENGrid, EnForm } from "@4site/engrid-scripts";
import {
  logger,
  OptInLadderMessage,
  OptInLadderMessageType,
  OptInLadderTransitionMessage,
  OptInLadderTransitionOptions,
} from "./constants";

/** The sessionStorage values OptInLadder.runAsChildThankYou() decides on. */
interface LadderState {
  step: number;
  totalSteps: number;
  stop: boolean;
  persistStop: boolean;
}

export class OptInLadderChild {
  private _form: EnForm = EnForm.getInstance();

  constructor(private options: OptInLadderTransitionOptions) {
    if (ENGrid.getBodyData("embedded") !== "thank-you-page-donation") {
      logger.log("Not Embedded on a Thank You Page");
      return;
    }
    if (ENGrid.getPageNumber() === 1) {
      this.runAsChildRegular();
    } else {
      this.runAsChildThankYou();
    }
  }

  // ---------------------------------------------------------------------------
  // Page 1: the visible opt-in step
  // ---------------------------------------------------------------------------

  private runAsChildRegular() {
    if (!document.querySelector(".optin-ladder")) {
      logger.log("No optin-ladder elements found");
      return;
    }
    logger.log("Running as Child (page 1)");
    // EnForm.onSubmit only fires after client-side validation passes,
    // so a validation error (e.g. SMS without a phone) never sends `loading`.
    this._form.onSubmit.subscribe(() => this.onChildSubmit());
    // OptInLadder runs right after this constructor and trims the steps
    // synchronously, so check the result on the next task.
    window.setTimeout(() => this.sendReadyForRegularPage(), 0);
  }

  private onChildSubmit() {
    // Another onSubmit subscriber can still cancel the submit (form.submit = false)
    // or delay it (form.submitPromise). Check once the dispatch has finished.
    window.setTimeout(() => {
      if (!this._form.submit) {
        logger.log("Submit cancelled by another handler, not sending loading");
        return;
      }
      const submitPromise = this._form.submitPromise;
      if (submitPromise instanceof Promise) {
        // Some handlers (e.g. TidyContact's phone/address check) resolve with
        // `undefined`, not `true`, and EN submits the form anyway. So any
        // resolution means the submit is going ahead; only a rejection stops it.
        submitPromise.then(
          () => this.sendToParent(OptInLadderMessage.LOADING),
          (error) =>
            logger.log("Submit promise rejected, not sending loading", error)
        );
        return;
      }
      this.sendToParent(OptInLadderMessage.LOADING);
    }, 0);
  }

  private sendReadyForRegularPage() {
    if (this.isPageHidden()) {
      // No remaining steps (or no email): OptInLadder hid the page.
      logger.log("Page 1 is hidden by OptInLadder, nothing to show");
      this.sendReady(0);
      return;
    }
    if (!document.querySelector(".en__component--formblock.optin-ladder")) {
      // OptInLadder is redirecting (opt-in-ladder-persist) or the page is misconfigured.
      logger.log("No step left on page 1, not sending ready");
      return;
    }
    this.whenLayoutSettles((height) => this.sendReady(height));
  }

  // ---------------------------------------------------------------------------
  // Page 2: redirects back to page 1 or shows the final message
  // ---------------------------------------------------------------------------

  private runAsChildThankYou() {
    logger.log("Running as Child (page 2)");
    const state = this.captureLadderState();
    if (this.willChildThankYouRedirect(state)) {
      logger.log("Page 2 will redirect, not sending ready", state);
      return;
    }
    logger.log("Page 2 is final, sending ready once settled", state);
    // Let OptInLadder (constructed right after) hide or show the page first.
    window.setTimeout(() => {
      if (this.isPageHidden()) {
        this.sendReady(0);
        return;
      }
      this.whenLayoutSettles((height) => this.sendReady(height));
    }, 0);
  }

  /**
   * TEMPORARY (theme-only): OptInLadder.runAsChildThankYou() clears this
   * sessionStorage in its final branch, so the theme has to read it before
   * OptInLadder runs (that is why OptInLadderTransition is constructed first).
   * ENgrid version: send READY directly from the non-redirect branches of
   * runAsChildThankYou(); no snapshot and no ordering requirement.
   */
  private captureLadderState(): LadderState {
    const ladder = JSON.parse(sessionStorage.getItem("engrid.optin-ladder") || "{}");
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

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** OptInLadder.hidePage() adds `.hide` to #engrid. */
  private isPageHidden(): boolean {
    return !!document.getElementById("engrid")?.classList.contains("hide");
  }

  /**
   * Calls back with the body height once it stops changing for `settleDelay` ms
   * (after web fonts are ready), or after `settleMaxWait` ms at most.
   */
  private whenLayoutSettles(callback: (height: number) => void) {
    const start = Date.now();
    let settleTimer: number | undefined;
    let observer: { disconnect(): void } | null = null;
    let done = false;

    const finish = (reason: string) => {
      if (done) return;
      done = true;
      window.clearTimeout(settleTimer);
      window.clearTimeout(maxTimer);
      observer?.disconnect();
      const height = document.body.offsetHeight;
      logger.log(`Layout settled (${reason}) after ${Date.now() - start}ms at ${height}px`);
      callback(height);
    };
    const restartSettleTimer = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => finish("quiet"), this.options.settleDelay);
    };

    const maxTimer = window.setTimeout(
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

  private sendReady(height: number) {
    this.sendToParent(OptInLadderMessage.READY, { height });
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
    logger.log(`Child sending "${type}"`, message);
    window.parent.postMessage(message, "*");
  }
}
