# Opt-In Ladder transition: migration to ENgrid

This folder is a temporary theme component. It smooths the transition between
Opt-In Ladder steps on the donation Thank You Page and will move into ENgrid
(`packages/scripts/src` and `packages/styles/src`) in January 2027.

Everything marked `// TEMPORARY (theme-only):` in the code exists only because
the theme can't change ENgrid. Those parts are deleted, not migrated.

## What the component does

| Where | Behavior |
|---|---|
| Child, page 1 | On a valid submit (`EnForm.onSubmit`), posts `engrid-optin-ladder:loading`. After `OptInLadder` trims the steps and the layout settles, posts `engrid-optin-ladder:ready` with the final height (0 if the page is hidden). |
| Child, page 2 | Posts `ready` only when it shows the final message. Posts nothing when it redirects back to page 1. |
| Parent | On `loading`: locks the iFrame height, shows an accessible loader over it, ignores ENgrid's `frameHeight` and `scroll` messages, and keeps the box in view. On `ready`: applies the final height, removes the loader, keeps the box in view. Releases everything after `timeout`. |
| Parent, page load | `autoScrollDelay` ms (15s) after the first `ready`, scrolls to the box. With `autoScrollRestartOnScroll` (default `true`), each scroll restarts the timer, and a click, a tap, a non-scroll key, interacting with the ladder, or scrolling to or past the ladder cancels it. With `false`, any interaction cancels it. In both modes, if the donor is already at or below the ladder on the first `ready` or when the timer fires, the auto-scroll is cancelled: the page never scrolls the donor back up. |
| Parent | Disables scroll anchoring on `<html>` (`overflow-anchor: none`). This was `OptInLadderScrollFix`. |

## What to move into ENgrid, and where

### `constants.ts` → `packages/scripts/src`

- `OPTIN_LADDER_MESSAGE_PREFIX`, `OptInLadderMessage`, `OptInLadderTransitionMessage`:
  keep the names and the `engrid-optin-ladder:` prefix. Put them in `optin-ladder.ts`
  or a new `interfaces/optin-ladder-messages.ts`.
- `OptInLadderTransitionOptions` / `OptInLadderTransitionDefaults`: merge into the
  `OptInLadder` option in `interfaces/options.ts`, which today only has
  `iframeUrl`, `placementQuerySelector` and `excludePageIDs`:

  ```ts
  OptInLadder?: false | {
    iframeUrl: string;
    placementQuerySelector?: string | null;
    excludePageIDs?: string[];
    // new
    timeout?: number;          // 10000
    autoScroll?: boolean;      // true
    autoScrollDelay?: number;  // 15000
    autoScrollRestartOnScroll?: boolean | string; // true (or a media query)
    settleDelay?: number;      // 150
    settleMaxWait?: number;    // 2000
    scrollOffset?: number;     // 18
    loaderText?: string;       // "Loading…"
  };
  ```

### `optin-ladder-transition.ts` → `packages/scripts/src/optin-ladder.ts`

The method names already match `OptInLadder`, so most of it is a copy into the
existing methods.

| Theme method | Destination in `OptInLadder` |
|---|---|
| `runAsParent()` / `setupParent()` | End of `OptInLadder.runAsParent()`, right after `placement.appendChild(iframe)`. No `setTimeout`, the iFrame already exists there. |
| `preventScrollAnchoring()` | `runAsParent()`, after the iFrame is appended. If `fix/prevent-scroll-anchoring` already shipped, keep only one copy. |
| `createLoader()`, `startLoading()`, `finishLoading()`, `onLoadingTimeout()`, `applyHeight()`, `release()`, `showLoader()`, `hideLoader()` | New private methods of `OptInLadder` (parent side). |
| `onParentMessage()`, `isLadderMessage()` | A `message` listener added in `runAsParent()`. |
| `ensureLadderInView()`, `isLadderInView()` | New private methods (parent side). |
| `armAutoScroll()`, `isScrollKey()`, `onIdleModeScroll()`, `hasReachedLadder()`, `onInitialReady()`, `scheduleAutoScroll()`, `cancelAutoScroll()`, `disarmAutoScroll()` | New private methods (parent side). |
| `runAsChildRegular()` | Merge into `OptInLadder.runAsChildRegular()`: subscribe `onChildSubmit()` to `this._form.onSubmit`, and call `sendReadyForRegularPage()` at the end, after the steps are trimmed (no `setTimeout`). Also send `ready` with height 0 in the early returns that call `hidePage()`. |
| `runAsChildThankYou()` | Merge into `OptInLadder.runAsChildThankYou()`: send `ready` from the branches that show the page (persist stop, stop, final `else`) and from the `totalSteps === 0` branch when it hides the page (height 0). Send nothing from the redirect branches. |
| `onChildSubmit()`, `whenLayoutSettles()`, `sendToParent()` | New private methods (child side). |
| `inIframe()`, `isEmbeddedThankYouPage()` | Already exist in `OptInLadder`. Use those. |
| `isPageHidden()` | Not needed: `OptInLadder` knows when it calls `hidePage()`. |

### iFrame change → `packages/scripts/src/iframe.ts`

In the parent listener of `iFrame`, skip `frameHeight` and `scroll` for the
ladder iFrame while `OptInLadder` is loading. For example, `OptInLadder` sets
`data-engrid-optin-ladder-loading="true"` on the iFrame in `startLoading()` and
removes it in `release()`, and `iFrame` returns early when it sees it. Keep the
last skipped `frameHeight` (or re-request it) so the timeout can restore it.

### `optin-ladder-transition.scss` → `packages/styles/src/_engrid-optin-ladder.scss`

Move as is (classes are already `engrid-` prefixed) and import it from the
styles index. The CSS variables
(`--engrid-optin-ladder-loader-background`, `-color`, `-size`) stay as theme hooks.

## What to delete (theme-only workarounds)

| Item | Why it exists | ENgrid version |
|---|---|---|
| `engrid-message-guard.ts` and `OptInLadderTransition.installEngridMessageGuard()` | ENgrid's iFrame listener runs before any listener the theme can add later, even in the capture phase, so the theme registers one before `new App()`. | `iFrame` skips the messages itself (see above). |
| The `MutationObserver` in `blockEngridIframeMessagesWhileLoading()` | Safety net that restores the locked height if ENgrid applies a `frameHeight` anyway. | Not needed. |
| `blockEngridIframeMessagesWhileLoading()` | Sets the guard filter. | Replaced by the `iFrame` check. |
| `captureLadderState()` and `willChildThankYouRedirect()` | `runAsChildThankYou()` clears sessionStorage in its final branch, so the theme reads it before `OptInLadder` runs and duplicates its decision. | `ready` is sent from inside the branches. |
| Constructing `OptInLadderTransition` **before** `OptInLadder`, and the `setTimeout(0)` calls that wait for `OptInLadder` to finish | Ordering trick for the snapshot above and for the iFrame injection. | Same class, so the code runs at the right point. |
| `scss.d.ts` and `import "./optin-ladder-transition.scss"` | Lets the TS component import its own SCSS. | ENgrid scripts don't import SCSS. |

## What to remove from the theme after the ENgrid update

1. Update `@4site/engrid-scripts` and `@4site/engrid-styles` (`npm run update`).
2. In `src/index.ts`, remove:
   - `import { OptInLadderTransition } from "./scripts/optin-ladder-transition";`
   - `OptInLadderTransition.installEngridMessageGuard();` (before `new App(options)`)
   - `new OptInLadderTransition();` (before `new OptInLadder()`) and its comment.
3. Delete the folder `src/scripts/optin-ladder-transition/`.
4. If NWF needs non-default values (for example `scrollOffset` or `loaderText`),
   pass them in `options.OptInLadder` in `src/index.ts`.
5. Run `npm run build` and repeat the smoke test on page 88894: initial
   auto-scroll, a normal step, a decline, and the last step.

## Testing notes (for whoever validates the ENgrid version)

- `?assets=local` turns ENgrid Debug on, and in debug mode `.hide` does not hide
  anything (`_engrid-components-layout.scss`). Page 2 of a redirect and a page 1
  with no steps stay visible in local tests. On the test copy of the opt-in page,
  add `<style>body[data-engrid-debug] #engrid.hide { display: none !important; }</style>`
  to match production.
- EN drops the query string when the iFrame form is submitted, so page 2 of the
  iFrame loads production assets unless the page sets
  `window.EngridLoader = { assets: "local" }` in a code block on both pages.
- Use a new email for each test run. An email that already opted in to every
  question makes the ladder hide itself.
