# Partner portal sign-in: values

The source is `docs/design/login.html` (direction F). It is option D's phone layout with the accepted review fixes, the owner's changes of 18-11-2026 (late), and the safe areas.
The build is `apps/web/src/login/` (`login.css`, `LoginPage.tsx`, `Hero.tsx`, `PhoneStep.tsx`, `CodeStep.tsx`, `PrivacyStep.tsx`, `FirmStep.tsx`, `DoneStep.tsx`).

## Layout

| Width            | Layout                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| < 900px (phones) | The number step shows the hero slides first, then the sheet below them. The sheet has a 16px top radius, sits 16px over the hero, and casts `0 -8px 24px rgba(0,0,0,.18)`. The hero gets whatever height the sheet leaves, at least 280px, or 240px when the screen is 700px tall or less. Later steps have no hero: they show a sticky white bar, then the card, with the footer at the bottom. |
| >= 900px         | The simple card: a 200px myGroNext lockup (option A), one card (max 400px wide, 24/26/22 padding, 1px #DADAD6 border, 8px radius), and a footer with a #EDEDEA top line on a #FAFAF8 to #fff fade. No slides and no bar.                                                                                                                                                                         |
| < 375px          | The side gutter is 16px instead of 20px. The title is 24px (22px on the code step), the code cells have a 5px gap, and the gap between the two groups of 4 is 8px.                                                                                                                                                                                                                               |

### Safe areas

- `index.html` sets `viewport-fit=cover`.
- **Hero logo:** top at `max(20px, inset-top + 10px)`.
- **Help pill:** top at `max(12px, inset-top)`, right at `12px + inset-right`.
- **Slides:** start at `head-top - 20px`, where `head-top` is `max(76px, inset-top + 66px)`.
- **White bar:** `padding-top` is the top inset, and the left and right padding add the side insets.
- **Card:** the left and right padding add the side insets.
- **Bottom:** on the number step, the sheet's bottom padding is the bottom inset. The footer's bottom padding is `20px + inset-bottom`.
- The `?notch=1` demo switch in the mock was not ported.

### Hero

- The ground is black, with a radial glow from the bottom: `rgba(254,204,0,.16)` falling to `rgba(247,167,11,.05)` at 45%.
- **Logo:** the myGroNext lockup for dark grounds (`apps/web/src/assets/brand/mygronext-lockup-dark.svg`, logo option A, 21-11-2026), 140px wide.
- **Help pill:** a `tel:` link, 44px tall, 22px radius, #1C1C1C (#2A2A2A on hover), white 15px/600 text, 0 20px padding.
- **Slides** are pictures from `GET /v1/public/login-slides` (Ruling 46: `{image, alt, order}`, at most 5).
  - They show sorted by `order`. Only same-origin paths or `https:` images are accepted.
  - If the request fails, the five bundled slides show instead (`src/assets/slides/slide-1..5.webp`, 1080px wide, rendered from the design's hero with drawn, brand-neutral products: no brand name, logo or mark, Ruling 301; the generator is kept outside git with the pilot-fix screenshots).
  - Ruling 58: the bundled slides promise only what the read-only pilot has. Their headlines (and alts) are "All our brands, one partner", "Live offers and cashback", "New launches as they land", "Your ledger and invoices, anytime" and "Your GroNext team, one call away". Slides 1, 4 and 5 were re-rendered with these headlines and pilot-true tile icons (star and catalogue; document and book; call and team). A test keeps order, cart and tracking wording out of them.
  - Slides are public, so they never show prices or cashback amounts.
  - Each picture is `object-fit: contain`, anchored to the bottom. Its side edges fade to black (6%), so a short or wide hero shows no seam.
- **Motion:**
  - No auto-rotate.
  - **Swipe:** the slide follows the finger at 0.6x (0.25x past either end). It changes when the swipe goes past 60px or 15% of the width; otherwise it springs back.
  - **Taps and keys:** tapping a dot or pressing ArrowLeft/ArrowRight also changes the slide.
  - **Transition:** the new slide enters from 48px to the side and fades in over 0.45 to 0.55s with the ease-out-expo curve.
- **Dots:** a pill at the bottom (24px from the edge) on `rgba(0,0,0,.42)` with a 6px blur. Each dot button is a 44 x 44px hit area around a 7px drawn dot. The current dot is white and stretched 2.6x; the others are white at 55%.

### White bar (phones, after the number step)

- Sticky, at least `60px + inset-top` tall, white.
- A 1px #E6E6E2 bottom border plus `box-shadow: inset 0 -3px 0 #FECC00`.
- A back chevron button (44px). Its label is "Change number" on the code step and "Back" on the privacy and firm steps; it is hidden on the done step.
- The myGroNext lockup (option A), 26px high.
- A "Help" `tel:` link on the right (15px/600).
- The code step keeps both the back chevron and the "Change number" link, as in F.

## Values

| Item        | Value                                                                                                                                                                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colours     | Ink #000; ink-2 #3D3D3D; mute #5C5C5C; tone #F4F4F2; field edge #888; yellow #FECC00 (hover #F7A70B); error #B42318 on #FEF3F2; success #0B6B3A; disabled #ECECEA with #595959 text; placeholder #767676                                                                          |
| Title       | 26px/1.2, 600, -0.02em, `text-wrap: balance`; 24px on the code step and on desktop                                                                                                                                                                                                |
| Lede        | 15px/1.45, ink-2; 20px below it on the number step                                                                                                                                                                                                                                |
| Label       | 15px/600, 20px line height, 8px below it                                                                                                                                                                                                                                          |
| Phone field | 52px tall, 1px #888 border, 8px radius. Focus: #000 border, a 2px #FECC00 outline offset 2px, and `0 0 0 2px #000`. The country code shows the flag and +91 at 17px/500 with a 1px #DADAD6 divider. The input is 18px/500.                                                        |
| Main button | 56px tall, 28px radius, 17px/600, #FECC00. A spinner (20px, 0.7s) replaces the label while waiting. The "Get code" button is always enabled and checks the number when tapped.                                                                                                    |
| Code        | One input (`one-time-code`, numeric), drawn as 4 + 4 cells: 56px tall, 1px #888 border, 8px radius, 24px/600, 6px gap, 12px between the groups. The current cell gets `0 0 0 2px #FECC00, 0 0 0 3.5px #000` and a blinking caret. A wrong code gives red cells and a 0.36s shake. |
| Trust line  | 13px, with a green shield: "GroNext will never ask for this code on a call." (Ruling 55)                                                                                                                                                                                          |
| Paste offer | When the clipboard holds 6 digits on a phone, "Paste 123 456" (the main button, with a clipboard icon) takes the Sign in button's place.                                                                                                                                        |
| Resend      | "Resend code in 0:59", then "Resend code" (Ruling 56), 15px/600                                                                                                                                                                                                                   |
| Legal       | 12px: "By continuing, you agree to GroNext's Terms of use and Privacy notice."                                                                                                                                                                                                    |
| Help line   | 13px (14px on desktop, with a 1px #E2E2DE line above): "New to myGroNext? Contact your GroNext sales representative to get your login."                                                                                                                                                                             |
| Footer      | Privacy and Help (44px targets), "© {year} GroNext Future Private Limited". On phones it is hidden on the number step.                                                                                                                                                            |

## Security check (Turnstile)

- The widget renders in the form, in a slot under the main button (`.ts-slot`, inside `SecurityCheck.tsx`) on the number step and under Sign in on the code step (for Resend). It is `interaction-only`, so it shows only when Cloudflare needs the partner.
- Layout (07-12-2026): the block under the button (`.ts-area`) is in the page flow and keeps a 24 px status line, so "Checking security…" appearing or going moves nothing and never overlaps the legal text (it used to be absolutely positioned and sat on top of the widget and "By continuing…"). When Cloudflare shows a challenge the block becomes a card: "Please confirm you are human to continue.", the widget (`size: flexible`, full width from 300 px; `compact`, 150 px, on a line narrower than 300 px; never wider than the line) and "Waiting for the check…". Theme is always `light`. A check that did not finish shows a red "!" with "The security check did not finish." and **Try again** (drops the check and starts a new one) in the same place; the hint above the button is for API answers only.
- After 30 s (`TURNSTILE_TIMEOUT_MS`) the check gives up: the widget is removed, the spinner stops, and the step shows "The security check did not finish. Try again."
- The app's token page (`/turnstile.html`) renders in `#ts`. After the same timeout it posts `{type: 'turnstile-error'}`.
- Warm-up (07-12-2026, [security.md](../security.md#robot-check)): the check starts when the step appears. Tapping with a token ready shows "Security check passed" at once. With none ready the line under the button reads "Checking security…" (spinner); after 10 s (`SECURITY_CHECK_RETRY_AFTER_MS`) a **Retry** link (13px, `.ts-retry`, 44px hit area) joins it. The app shows the same line and Retry under **Get code**.

## Copy

- **Number step:** "Welcome, partner" / "Sign in with your registered mobile number." / "Mobile number" / "Get code"
- **Number errors:**
  - "Enter your 10-digit mobile number."
  - "Indian mobile numbers start with 6, 7, 8 or 9."
  - "Enter all 10 digits of your mobile number."
- **No internet:** "No internet connection" / "Nothing was sent. Check your connection and try again." / "Try again"
- **Code step:**
  - "Enter the 6-digit code" / "Sent on WhatsApp to +91 98250 ••••0." / "Change number" / "Sign in"
  - Wrong code: "That code is not right. 2 tries left."
  - After 3 wrong tries: "3 wrong tries, so this code no longer works. Send a new code to continue." / "Send a new code"
  - Expired: "This code has expired. Send a new code to continue."
  - After a resend: "New code sent."
- **No code yet** (shown when the resend timer ends): "No code yet?" / "This number may not be registered with GroNext. Call our sales team to get access." / "Call sales team"
- **Done:** "You are signed in" / "Opening the partner portal for {firm}."

## Where the build differs from the mock, and why

1. **Not registered.** The mock shows "This number is not registered with GroNext" on the number step. The API never says whether a number is registered (anti-enumeration), so the build shows "No code yet? This number may not be registered…" with "Call sales team" on the code step once the resend timer ends.
2. **Locked number.** Built as in the mock (Task 12b, Ruling 57), changed by Ruling 391: `login_locked` from Get code, Sign in or Resend opens the "Number locked" screen; `rate_limited` longer than the 1-minute resend gap (from Get code) opens "Too many codes", and `login_paused` opens "Sign-in paused". Each shows the exact time left as a live countdown under the lede ("Try again in 12 min", 15px/600, tabular figures, `aria-live="polite"`), "Call GroNext" (a call, never WhatsApp) and "Use another number" (back to an empty number step), which becomes "Try again" (number kept) when the time is up. No "24 hours" anywhere. On the code step a limit stays a hint, since the code already sent still works. The lock is kept per lane, so a stranger's wrong guesses never lock out a partner's trusted device; `number:unlock` (admin CLI) or Sales Connect's "Unlock myGroNext login" lifts it.
3. **Masked number.** The mock shows the full number in "Sent on WhatsApp to …". The build masks it (`+91 98250 ••••0`), as the security brief asks. This is one helper call.
4. **Paste offer on phones only.** The offer appears on phones (coarse pointer) only. On a computer the code is on the phone, and reading the clipboard would show a permission prompt.
5. **Slides are pictures.** The mock's slides are live HTML (headline, products on a pedestal, floating tiles). The build shows them as pictures, because Ruling 46 sends `{image, alt, order}`. The bundled pictures are rendered from the mock.
6. **Privacy notice.** The mock links to "#". The build opens the notice in place, from both the legal line and the footer. Terms of use has no page yet (TODO-owner).
7. **Done step.** The done step names the firm. The mock's yellow wipe to "home" is left to the home-screen task.
