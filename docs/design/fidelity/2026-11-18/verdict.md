# Login fidelity verdict — 18-11-2026

The built login compared with the chosen design (`docs/design/login.html`, direction F).

- **Web build:** `vite preview`, with `/v1` mocked in the browser. Nothing reaches a server.
- **Design:** opened from the file with `?ui=0&shot=1&hold=1&state=…`.
- **Shots:** taken with reduced motion and a fixed clock. Each state has `<state>-<width>-built.png`, `-design.png` and `-side-by-side.png`.
- **Motion:** `motion-390-*` and `motion-1440-*` record the flow from the number step to done, with motion on.

**Accepted before the check:**

- the masked number (values doc difference 3);
- "Not registered" shown on the code step (difference 1).

Every other difference the check found is listed below. Each one is either fixed or kept with a reason.

## Fixed during this check

| Where                   | What was different                                                                                                                            | Fix                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Number step, all widths | The gap between the field and "Get code" was 8px smaller than the design. The empty message line kept only 12px, where the design keeps 20px. | Removed `#phone-msg:empty { min-height: 12px }`. The 20px line now stays, as in the design.    |
| Code steps, 360         | Every step after the number step sat 8px higher than the design. The 374px rule cut their card top to 20px.                                   | Only the number step's card tightens below 375px. The later steps keep 28px, as in the design. |
| Legal line copy         | The build used ’ in "GroNext’s"; the design uses '.                                                                                           | Same character as the design.                                                                  |
| Footer, all widths      | "Privacy" and "Help" were both 500. The design has "Privacy" at 400 and "Help" (the call link) at 500. (Ruling 60, after review.)             | Same weights as the design.                                                                    |
| Locked (Task 12b)       | The call button sat 16px high: the design's `.btn.act.wide` has 24px above it.                                                                | `.btn.act.wide { margin-top: 24px }`, as in the design.                                        |

## Web: state × width

"Match" means no visible difference other than the reasons listed under the table.

| State               | 390                   | 360                   | 1440                 | 390 notch             |
| ------------------- | --------------------- | --------------------- | -------------------- | --------------------- |
| phone (slide 1)     | Match, except a, b, c | Match, except a, b, c | Match, except a, c   | Match, except a, b, c |
| phone-ready (typed) | Match, except a, b, c | Match, except a, b, c | Match, except a, c   | —                     |
| code                | Match, except d       | Match, except d       | Match, except d      | Match, except d       |
| code-wrong          | Match, except d       | Match, except d       | Match, except d      | —                     |
| not-registered      | Accepted (e)          | Accepted (e)          | Accepted (e)         | —                     |
| locked (Task 12b)   | Match                 | Match                 | Match                | —                     |
| done (success)      | Match, except f       | Match, except f       | Match, except f      | Match, except f       |
| privacy             | No design screen (g)  | No design screen (g)  | No design screen (g) | —                     |

### Reasons kept

- **a. Slide art.** Slide 1 reads "All our brands, one partner", with star and book tiles. The design reads "All our brands in one cart", with cart and bag tiles. This is pilot copy (Ruling 58). The slides are pictures sent by the API, not live HTML (values doc difference 5). For the same reason the picture's scale differs by a few pixels in the notch view, because the picture is fitted to the box the safe area leaves.
- **b. Dots pill.** The pill is 220px wide, against 104px in the design. Each dot has a 44px target (the Task 12 accessibility fix), and the pill wraps the targets. The dots, their colour and the bar for the current slide match.
- **c. "Terms of use".** It is not a link or underlined, because there is no Terms page yet (TODO-owner, values doc difference 6). "Privacy notice" is a link, as in the design.
- **d. Masked number.** Accepted. The design shows `+91 98765 43210` in its 800 weight, because the mock loads Inter 800 and no 700, so `<b>` resolves to 800. The build shows `+91 98765 ••••0` at 600. The lede line is 1px taller in the design for that reason. Everything else matches: cells, ring, caret, red cells, error text, shield line, Sign in, and the timer at 0:59.
- **e. Not registered.** Accepted. The design shows a red "This number is not registered" alert on the number step. The build shows the grey "No code yet?" note and "Call sales team" on the code step once the timer ends. The API never says whether a number is registered (anti-enumeration), so this is not an error and every partner sees it.
- **f. Done copy.** The build reads "Opening the partner portal for **Shree Traders**."; the design reads "Opening your partner portal." The build names the firm (values doc difference 7). The mark, tick, title and positions match.
- **g. Privacy.** The design has no privacy screen. The built screen uses the design's bar, card, title and lede, the primary button, and the tone panel from the alerts.

### Timer and 1440

- **Timer.** The API's timer is 60s, so the build starts at 1:00. The shots move the clock on 1s, so both sides read 0:59.
- **1440.** The footer's computed `margin-top` differs from the design's, but its position on the page is the same.

## Mobile app (web export at 390)

Built with `npx expo export --platform web --dev`. Same mock, same states. The files are `<state>-390-app.png` and `<state>-390-app-side-by-side.png`. The native screen uses the same React Native styles. The export is the closest we can shoot without a device.

### Fixed during this check

All the fixes are in `apps/mobile/src/login/*`:

**Number step**

- The empty message line now keeps 20pt, so the gap above "Get code" matches.
- The country code now matches the design: the drawn flag (an emoji flag differs per phone), its divider at 28pt, and 14pt padding.
- The placeholder is "10-digit mobile number".
- The lede gap is 12pt (8pt below 375pt).
- "Privacy notice" is an underlined link that opens the notice in place.
- "New partner?" is bold.
- The legal line now has the design's colour and size.

**Hero**

- The picture is anchored to the hero's bottom, as on the web.
- The dots pill is 24pt high, with 44pt targets that overhang it.

**Code step**

- The black outline around the cells is gone (the hidden field's focus outline).
- The current cell shows the yellow and black ring and a blinking caret.
- The cell gap is 6 + 12 + 6 (5 + 8 below 375pt).
- The error is plain red 13pt text, as on the web. It was a red box with an icon.
- The shield is filled green with a white tick.
- The gaps above the cells and above Sign in match the design.
- "No code yet?" is the tone note with the filled alert mark.

**Done**

- The tick matches the web: 32pt box, 3.5 stroke, drawn in.
- The title-to-lede gap matches.
- The firm name is bold.

**Screen**

- The card top is 28pt on later steps and 24pt (20pt below 375pt) on the number step.
- The footer top is 18pt.

**After review (Ruling 60)**

- The current slide dot is the design's stretched oval (the round dot at `scaleX(2.6)`), not a wider rounded bar.
- The footer matches the design: 13pt, 28pt apart, "Privacy" regular and "Help" medium.

**Locked screen (Task 12b)**

- Added with the same copy as the web (shared). The call button has 24pt above it, as the design's `.btn.act.wide` (8 + 16, since React Native does not collapse margins). "Use another number" is centred.

### State verdict

| State          | 390 (app)                                                |
| -------------- | -------------------------------------------------------- |
| phone          | Match, except a, b, c                                    |
| phone-ready    | Match, except a, b, c                                    |
| code           | Match, except d                                          |
| code-wrong     | Match, except d                                          |
| not-registered | Accepted (e)                                             |
| locked         | Match                                                    |
| done           | Match, except f                                          |
| privacy        | No design screen (g). Same look as the web privacy step. |

### Kept in the app

- **Fonts.** The export draws text with the app's bundled Inter, so letter shapes can differ by a pixel from the browser's Inter. This is not a layout difference.
- **Phones.** Checking safe-area insets and the keyboard on a real iPhone and Android phone is still to do. The export cannot show either.

## Final review fix wave (19-11-2026)

**Web.** `fidelity:docker` was re-run after the fix wave; the shots in this folder are the new ones. Every state reads as in the table above. The changes that matter for accessibility leave the pixels alone:

- the inline "Privacy notice" link has a taller hit area (padding with a negative margin);
- the help line may wrap with large text (one line at normal sizes);
- screen-reader-only text was added for the masked number, the digit count and the end of the resend timer.

One test change: the "No code yet?" wait now matches the exact text, because the new screen-reader line also starts with those words.

**App (not re-shot).** The app export was not re-taken in this wave. Two changes differ from what is described above:

- **Number step, "Privacy notice".** It is no longer a link inside the legal sentence. It is its own 44pt link under the sentence (design review I6: VoiceOver could not reach the nested one). The sentence now ends "…Terms of use and Privacy notice." as plain text. Re-shoot `phone` and `phone-ready` at 390 and mark the difference, or accept it as an accessibility reason.
- **Keyboard (design review C1).** While the keyboard is up, the hero collapses and the sheet fills the screen, so "Get code" stays above the number pad. The export cannot show the keyboard. Check this on a real iPhone SE or 13 mini, with large text.
