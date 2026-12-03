# Look and text pass for web/ (2026-12-03)

The owner likes `app/`'s look and `web/`'s desktop layout, and finds both clients too wordy: the interface should explain
itself through design and components, not sentences. This pass keeps `web/`'s layout (side menu, centred timeline,
rail from 1024 px, the Stage 1 phone shell) and brings in `app/`'s look, then cuts text screen by screen.

## Owner decisions

- **Theme:** `app/`'s dark violet look is the default for everyone. Light stays available as a setting.
- **Phone places:** keep the five place buttons on Home (Explore, Boards, Messages, Bookmarks, Rooms), restyled only.

## Rules for every slice

1. Replace, don't just delete: a sentence becomes a chip, stat tile, icon, count, progress bar or one info button
   (`MoreInfo`). One info button per block; never the same explanation twice on a page.
2. Hide empty or negative cards instead of explaining them; keep the one action where the action is the point.
3. Keep visible whatever protects people: "No real money" in the test strip, what a recovery key loss means, that
   terms apply, what Yes does on an offer or task, and the Shares sell/award rule beside the button that commits to it.
   These change only with the owner's sign-off.
4. Every icon-only control keeps its old words as its accessible name, has a 44 px target on a phone, and never hides
   an explanation in a hover-only tooltip.
5. Text sizes from rem tokens only; plain words (`scripts/check-copy.mjs`). Text on mint is dark ink; every colour pair
   passes 4.5:1 in both themes (axe suites in light and dark).
6. Each text cut updates the specs that pin it in the same change; assertions move to the new text, a test id or an
   accessible name, never deleted.
7. One primary (mint) button per view; secondary actions are outline or ghost.

## Slices

| # | Slice | What changes | Status |
|---|---|---|---|
| 1a | Tokens and wash | Violet-to-blue wash with violet and mint glows as the default theme; glass (12 % white, blur 14) and a calmer reading surface; mint primary with dark ink; Geist with tabular figures; headline style. Light theme kept as a setting with its own passing values. | done `ac45de435` |
| 1c | Shared components | Button (gradient primary, glass outline, desktop h-10, phone 44 px), card radius 16, chip tones, count badge, avatar hue (keeping the darker initials palette), meter, input, empty state, toasts, stat rows, tabs. | done `eb76f0ed4` |
| 1b | Colour literals | `text-black dark:text-white` pairs to theme tokens, one folder per commit, excluding fixed-colour fills (e.g. the amber unread badge); a check blocks new pairs. | done `b2f1dec5e` (one change; `check:colour` in `pnpm check`) |
| 2 | Chrome | Side menu items in `app/`'s style; test strip keeps "No real money", its long explanation shortens. | done `e6b450ef6` (phone places and the strip's "No real money here." kept, per owner) |
| 3 | Home | Welcome, newcomer cards, next step, record feed scope and footers, update-day banner, week card, divider, rail pitches, composer: chips and one info button each. | done `3f0d8f7a3` |
| 4 | Project page | Stat tiles for the record (kept, missed, changed), chips for late/due, one "How work counts" info, People & agents as tiles. The ownership line waits (raises are hidden). | done `035ae5cf0` (ownership line waits) |
| 5 | Work | Needs-you rows as icon + subject + one verb; empty lanes collapse; explanations behind info. | done `f97dfdfcc` |
| 6 | Boards, notifications, profile | Rules, muted, locked and removed as chips with the reason one tap away; offer and task rows keep one line saying what Yes does. | done `2be2fa9b2` |
| 7 | Start | Steps as a checklist with chips; the Shares rule stays in full beside the final button. | done `f97dfdfcc` |
| 8 | You, Discover, Rooms, Communities | Hide empty groups; one wallet card; one empty state per page. | done `d70dc808b` |
| 9 | Sign-up and recovery | Duplicates and jargon only; consent and recovery lines stay until signed off. | done `35fd7670c` (duplicates and jargon only) |

Also done: the invite landing in the violet look (`51cd19d39`), the main scroller as the containing block for screen-reader-only text (`8d6e0519d`), and one green button per view in the top bar. Still to cover: Explore, search, replies, Messages, Bookmarks, sign-in, settings, error pages (checked by the screen audit). A word-count script per
route at 1440 and 390 records the before numbers and checks each slice.

Source: the mapping workflow of 2026-12-03 (`app/` look, `web/` look, text inventories for Home, project, Work/Start),
its plan and an adversarial critique; the critique's fixes are folded into the rules above.
