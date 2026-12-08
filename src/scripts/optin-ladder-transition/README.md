# Opt-In Ladder transition

The Opt-In Ladder is the box of follow-up questions (email, SMS, and similar opt-ins) shown on the donation thank-you page. Each question loads inside an iFrame. This component controls what the donor sees while the ladder moves from one question to the next, and scrolls the page to the ladder if the donor doesn't get there on their own.

It is a temporary theme component. It will move into ENgrid's `OptInLadder` in January 2027, and then this folder gets deleted. [MIGRATION.md](MIGRATION.md) has the plan.

## What was wrong before

When a donor clicked Opt In, the iFrame loaded the next page and ENgrid resized the box to match each page it went through. The box collapsed to nothing, grew to about 1900px, then shrank to the height of the next question. ENgrid also scrolled the page as part of that, so the donor lost their place. Donors who stayed on the gift details at the top of the page could also miss the ladder entirely.

## What the donor sees now

1. **The page loads.** The donor reads the gift details. If they stop scrolling for 15 seconds before reaching the ladder, the page scrolls to it.
2. **The donor answers a question.** A loader covers the box right away. The box keeps its size and stays on screen, and the rest of the page doesn't move.
3. **The next question is ready.** The loader goes away and the next question appears at once, already at its final height.
4. **No questions left.** After the last question, or when the donor declines, the final thank-you message appears the same way. It only shows when the ladder is done.

Whenever the box would be off screen during this, the page scrolls so the top of the box sits 18px below the top of the screen.

## Scenarios

| Donor action | What happens |
|---|---|
| Opts in to a question | Loader, then the next question |
| Submits with a validation error (for example SMS without a phone number) | Nothing changes except the error message. No loader |
| Declines | Loader, then the final thank-you message |
| Answers the last question | Loader, then the final thank-you message |
| Has already answered every question (returning email) | The box stays hidden, and the page doesn't auto-scroll |
| The next question takes more than 10 seconds to load | The loader goes away and the box goes back to ENgrid's normal resizing |

## Auto-scroll on page load

The timer starts when the first question is ready, not when the page starts loading. Each scroll restarts it, because most donors scroll to read the gift details first, especially on mobile, where the first screen is mostly an image.

The auto-scroll is cancelled when the donor:

- clicks or taps anywhere on the page
- presses a key that doesn't scroll the page (arrow keys, Page Up, Page Down, Home, End, and space don't cancel it)
- clicks inside the ladder
- scrolls down to the ladder or past it

The page never scrolls the donor back up. If the donor is already at the ladder or below it when the first question is ready, or when the 15 seconds run out, nothing happens. That also covers a browser restoring the scroll position on reload.

## Accessibility

- Screen readers hear "Loading…" when the loader appears. The iFrame is marked busy while it loads.
- With reduced motion turned on in the operating system, the page jumps to the ladder instead of scrolling smoothly, and the spinner turns more slowly.
- On mobile, the "is the box on screen" check uses the visible area, so the browser toolbars are taken into account.

## Settings

All settings use their defaults today. To change one, pass it in `src/index.ts`, for example `new OptInLadderTransition({ autoScrollDelay: 10000 })`.

| Setting | Default | What it controls |
|---|---|---|
| `autoScroll` | `true` | Turns the auto-scroll on page load on or off |
| `autoScrollDelay` | `15000` | Milliseconds without scrolling before the auto-scroll |
| `scrollOffset` | `18` | Space in px left above the box when the page scrolls to it |
| `timeout` | `10000` | Milliseconds the loader waits for the next question before giving up |
| `loaderText` | `"Loading…"` | What screen readers announce while loading |
| `settleDelay` | `150` | Milliseconds the next question has to stay the same size before it counts as ready |
| `settleMaxWait` | `2000` | Longest wait in milliseconds for the next question to stop changing size |

The loader's look comes from three CSS variables:

| Variable | Default |
|---|---|
| `--engrid-optin-ladder-loader-background` | `#fff` (opaque, so the page loading underneath never shows) |
| `--engrid-optin-ladder-loader-color` | `currentColor` (spinner color) |
| `--engrid-optin-ladder-loader-size` | `2.5rem` (spinner size) |

## How it works

The same theme script runs in two places: the thank-you page (the parent) and the ladder page inside the iFrame (the child). The child tells the parent two things:

- **loading**: the donor submitted a valid answer, and the next page is loading. The parent shows the loader and locks the box height.
- **ready**: the next question, or the final message, is on screen and has stopped changing size. The message includes its height. The parent applies the height and removes the loader.

While the loader is up, the parent ignores ENgrid's own resize and scroll messages from the iFrame. Those messages are what made the page jump.

When the ladder sends the donor back to the next question, the in-between page sends nothing, so the parent keeps the loader up until the question is ready.

| File | What it has |
|---|---|
| [optin-ladder-transition.ts](optin-ladder-transition.ts) | Starting point and the thank-you page side: loader, height lock, and blocking ENgrid's messages while loading |
| [ladder-scroll.ts](ladder-scroll.ts) | Scrolling to the ladder and the auto-scroll on page load |
| [child.ts](child.ts) | The ladder page side: sends "loading" and "ready" |
| [constants.ts](constants.ts) | Message names, settings, and defaults |
| [engrid-message-guard.ts](engrid-message-guard.ts) | Lets the theme stop ENgrid's messages before ENgrid reads them |
| [optin-ladder-transition.scss](optin-ladder-transition.scss) | Loader styles |

Two lines in `src/index.ts` have to stay in this order. `OptInLadderTransition.installEngridMessageGuard()` runs before `new App()`, and `new OptInLadderTransition()` runs before `new OptInLadder()`. Code comments marked `TEMPORARY (theme-only)` explain why.

## Testing

- Make a test donation with a new email each time. An email that has already answered every question hides the ladder.
- To test a branch before it ships, add `?assets=<branch-name>` to the thank-you page URL. The ladder page loses the URL parameter after the first answer, so its EN page also needs `window.EngridLoader = { assets: "<branch-name>" }` in a code block.
- Add `?debug=true` and filter the browser console by `OptInLadderTransition` to follow each step. [MIGRATION.md](MIGRATION.md) has more testing notes, including a debug-mode quirk with hidden pages.
