# Which client carries the MVP (2026-12-02)

> **Decided 4 December 2026: `web/` is the launch client.** The owner chose social web first (then contributor projects
> without a raise, then an audited raise). Where this page recommends otherwise, the decision wins; see
> `BUSINESS-PLAN.md` section 6.

Written for the owner, after you said: "I didn't like the new app UI. It should work for both desktop web and mobile well. Not sure if `web/` looked good on mobile." It changes sections 1, 6, 7 and 8 of `MVP-PLAN.md` only as listed in section 5 below. Nothing was built for this page. I ran no code and changed nothing else in the repo. The pictures behind it are 100 screenshots taken today of both clients at 1440 and 390 wide, with a mock server. Compare page: `scratchpad/client/compare/index.html` (session scratchpad, not in the repo).

Marks: **[estimate]** = weeks from line counts at about 1,500 lines a day with agents, not measured. **[read]** = read from code, not run. Words: holders have **Shares**.

This page replaces an earlier pick ("use `web/` as the one client, 14 weeks"). A critic found that pick counted 16 weeks in its own table, left out about 60 `web/` files that still show old-line projects, and did the phone fix last. Those three points were right and are fixed here. The default changed.

---

## 1. The decision in 8 lines

1. **Keep `app/` as the one client, but give it `web/`'s calm light and dark look and a real desktop layout.** Not a recolour of the purple.
2. Why: the money screens (about 33,600 lines and 32,700 test lines, 20 pot specs, the anvil suite) already live in `app/`. Moving them is the biggest risk; restyling is the smallest cost.
3. Cost: about **3 to 4 weeks added**. The plan goes from 8 to about **11 to 12 weeks** (range 9 to 14) [estimate].
4. The look you reacted to is `app/`'s: purple-to-teal glass, dark only, a phone column in the middle of a monitor with a phone tab bar across the bottom. `web/` is the one you have not rejected.
5. **One question flips this:** are boards, the Work board and the left menu part of the first invite build? If yes, use `web/` instead, at about **17 to 18 weeks** (range 15 to 20) [estimate].
6. **Before spending anything**, week 0 makes two pictures at 1440 and 390 (3 days). You pick from the pictures, not from my guess about what "the new app UI" meant.
7. I read "the new app UI" as `app/`. If you meant the `web/` redesign (boards, Work board, Start form), say so now: the pick flips.
8. Either way, the weeks 1 to 2 gate (Sepolia, bundler, three people on a real phone) runs on the existing `app/` build. It is chain and passkey work, not a client choice.

---

## 2. Scores

Out of 10, from two judges looking at the shots, then checked by a critic who looked at 11 of them again. Same mock server seeds, but `web/`'s world is richer (4 boards, many posts) than `app/`'s (one project). Layout and style were judged, not how much content was shown.

| Client | Desktop (1440) | Phone (390) |
|---|---|---|
| `web/` | **6.5** | **5** (about 4.5 on Home) |
| `app/` | **4** | **7 to 7.5** |
| `app/` restyled and made wide (target, not measured) | 7 | 7.5 |

- `web/` at 1440 reads as a real product; its dark theme is the best-looking screen of the set. It has three menus at once (left menu, top links, right rail) and a wide empty band left of the feed. The project page and Projects list still carry old-line words ("Launchpad", "View launch", "Buyers acquire ownership only").
- `web/` at 390 is a desktop layout that wraps, not a broken page. Only the Work filter row spills sideways. Home is 2,956 px tall with two nav bars, the right rail under the feed and a "Work is waiting" card squeezed into about 90 px. These are shell faults, not faults at the roots [read]: one `md:hidden` strip and one `<aside>` in `SocialShell.tsx`.
- `app/` at 390 looks finished: large touch targets, clear hierarchy. Its flaw is the Back sheet, where the confirm button is below the screen.
- `app/` at 1440 is one 480 px column on purple, with the phone tab bar across the whole bottom. It has almost no responsive rules (3 `sm:`/`md:`/`lg:` hits in `app/src`, 21 `max-w-lg` containers), so desktop is design work from scratch.
- Facts [read]: `web/` 196k production lines (101k old line), 229 breakpoint rules, no manifest or service worker. `app/` 51k lines, 450 KB budget, 44 px and 360 px width tests.

---

## 3. What you likely dislike in `app/`

In order of how sure I am:
1. **The purple-to-teal glass, dark only.** `app.css` sets `color-scheme: dark` for both themes; the shots are identical in light and dark. It looks more like a wallet than the calm product `web/` is.
2. **A phone column on a monitor.** About 480 px of empty gradient each side, a bottom tab bar over a desktop window, a bottom sheet rising on a monitor.
3. **The project page.** The money card, a rights card, a Back box, Share, started-by and "Lately" come first. The tabs start about 1,400 px down at 1440 and about 1,490 px down at 390.
4. **The same sentence everywhere.** "You can take your money out any time. Nothing here promises a profit." is a card on the project page and a footer on most screens, and appears up to four times in a sheet. "Test network, play money" repeats the same way.
5. **Numbers without units.** "156.14" with no "dollars". "0.009958 for each Share" on the project page.
6. **The Back and Take out sheets.** Four warning paragraphs sit between the numbers and the confirm button, which is below the fold at 390. The sheet still says "Buyers acquire ownership only" (`OwnershipLine.tsx`): old-line wording inside the client the plan says is clean.
7. **Small details.** The disabled Post and Comment buttons are a grey-teal that looks like another style. "Shipping now" shows four large cards before the first post. You page has the tab strip pushed below the fold.

What is good, so we keep it: Tasks tab (state, what, pay, one action), Start as three questions, plain Back and Take out numbers, large touch targets.

---

## 4. Recommended client and why

**`app/`, restyled in `web/`'s tokens, with a desktop layout from 1024 px.**

1. **The pot code does not move.** `web/` knows nothing about the pot (0 files import `core/pot`). About 32k lines of pot screens and 20 pot specs are in `app/src/features`. The take-out guard, the passkey sender and the pending-send record are the most tested code in the repo. Any difference after a move is a money bug.
2. **The look is cheap to change.** One stylesheet (418 lines) and the parts in `ui/` (846 lines). Screens carry almost no colours of their own, but there are 58 white-overlay classes in 46 files (`bg-white/8`, `divide-white/10`) that must flip for a light page, and `text-muted` is used 380 times. A 1 to 2 day sweep, found by search.
3. **Desktop is concentrated in about 10 files:** `Shell.tsx`, `TabBar.tsx`, `MoneyBanner.tsx`, `ui/sheet.tsx` (19 callers), the project page, Home, You, Week, Start.
4. **It keeps the plan's scope, the 6-week cut and the phone basics** `web/` lacks (manifest, service worker, safe area, push renewal, 450 KB budget). One client of 51k lines, not 196k with 101k hidden.
5. **`web/` is a bigger move than it looked.** Hiding the old-line routes is not enough: Home, the right rail, You and the profile still read the old line (`RightRail.tsx` imports `useLaunches` and links to `/launchpad/$launchId`; about 60 non-test files import the launchpad in `feed`, `start`, `board`, `work`, `social`, `projects`, `portfolio`). With only pot projects live, "Your projects", "Moving now" and "Work is waiting" would be empty or link to a route that is gone. That is 1.5 to 2.5 weeks the first pick did not count. Port friction also: `app/` uses `text-muted` as grey text, but in `web/` `muted` is the pale page background, so ported text can turn near-invisible. Both clients have `button`, `card` and `empty-state` with different props, and both declare the router `Register`. Route names clash (`/start`, `/u/$pubkey`, `/p/...`).
6. **What `web/` only has is thinner than it looks.** The contributor Start runs on the old contracts and is replaced by a pot Start anyway. The Work board reads the old task tags and would be hidden until it reads pot tasks. What is left is boards, the timeline and the side menu. Boards are on the plan's agreed Out list (6.2 item 4).

Costs of the options, same basis (weeks counted through the buffer, as the plan counts):

| Option | Added | Plan total | Range |
|---|---|---|---|
| Plan as written | 0 | 8 | 6 to 10 |
| **B-small: `app/` restyled and wide** | **3 to 4** | **11 to 12** | 9 to 14 |
| A: `web/`, old line hidden, project surfaces re-pointed at the pot | 8 to 9.5 | 17 to 18 | 15 to 20 |
| A, then delete the old line (after invites) | +2 to 3 | 20 to 21 | |
| B-full: `app/` plus boards, Work board, stepped Start | 7.5 to 11 | about 17 | 14 to 20 |
| C: a new thin client | 8 to 10.5 | about 16 | 13 to 19 |

C is never the cheapest and adds a third look. It stays the fallback if the real-phone test shows the pot screens are wrong at their roots.

**What would flip this to `web/`:** you answer yes to boards, Work board and menu in the first cohort; or the week 0 picture of `app/` in `web/`'s look is refused; or `web/`'s phone picture (nav and rail fixed, about 1 day) is the one you like better.

---

## 5. What changes in `MVP-PLAN.md`

**Scope (section 6):**
- 6.1 gets two new pieces: a light and dark theme from `web/`'s tokens, and a desktop layout from 1024 px (side menu, centre column, Money beside the tabs, sheets become dialogs).
- 6.2 item 4 stays (boards, Work board, Discover stay out). Boards stay in `web/`, which is frozen but kept.
- The "smaller cut" becomes about 9 weeks [estimate]. Restyle and desktop layout are not cut: you asked for them.

**Section 7:**
- Keep "`app/` is the one client". Drop two supporting reasons that do not hold: "`web/` reads the chain by log scans" (`core/pot` does too) and "`web/` buries project tabs on a phone" (`app/` does too, about 1,490 px down).
- Add the real reason: the pot code and its tests are in `app/`.
- Before freezing `web/`, commit the redesign on a branch (87 modified files and about 40 new ones, none saved). You do this; agents must not.
- Pick one task format now: `web` and `app` use different task tags, so a task made in one can read half right in the other. Also pick one sender.

**Section 8:**

| Week | What | Done when |
|---|---|---|
| 0 (3 days) | Answer section 8 below. Two pictures at 1440 and 390: (a) `web/` Home and a board with the strip and rail fixed (about 1 day); (b) `app/` Home, project page and Back sheet in `web/`'s light and dark tokens with a side menu (about 3 days). | You pick from the pictures. |
| 1 to 2 | The gate, unchanged, on the existing `app/` build. | Every pot journey green. Three people take out on a phone. |
| 3 | Founder side (old week 3) with the restyle: new tokens, flip the 58 overlay classes, `text-muted` rename, light and dark. Axe contrast run at 390 and 1280. | Founder starts and posts a task in 10 minutes; contrast clean at both widths. |
| 4 | Desktop shell: side menu from 1024 px, tab bar phone only, centre column about 38rem. Sheets become dialogs on wide screens with a sticky confirm button. | The take-out journey passes at 390 and 1280. |
| 5 | Project page: short header, tabs on the first screen, Money in a right column on desktop. Home, You, Week, Start wide layouts. | Tabs visible without scrolling at both sizes. |
| 6 | Notices (old week 4). | A helper does a Shares task and a dollar task on Sepolia. |
| 7 | Invite plumbing (old week 5) and the copy check. | An invited person backs in 10 minutes. |
| 8 | The 20 pot specs and `pot-layout` also run at 1280. Screen audit at 390 and 1440. | No blocker on the audit list. |
| 9 | Real-phone test 2 with 5 people, plus one desktop pass. | No blocker. |
| 10 | Cutover (image target `runtime-creaton`). Invite the first cohort. | Cohort projects live. |
| 11 to 12 | Buffer. Write the 60-day queries. | Queries run on a test project. |

If you choose `web/`, the plan is 17 to 18 weeks: spike, gate, money path port (3 to 5 weeks), project surfaces re-pointed (1.5 to 2.5), one nav per size and phone layout (1 to 1.5), manifest and service worker, and a bundle budget moved from 1,000,000 bytes to 450 KB. The old line is deleted after invites.

---

## 6. UI changes, ranked

For the recommended path. Items 14 and 15 apply only if you choose `web/`.

1. **Calm light theme first, dark second, from `web/`'s tokens.** Replace the purple-to-teal glass. Follow the phone's setting.
2. **Desktop shell from 1024 px.** Side menu (Home, Start, This week, You, your projects), centre column, no phone tab bar on a monitor.
3. **Project page: short header.** Name, one next action, one money line, then the five tabs on the first screen at both sizes.
4. **Project page on desktop: two columns.** Tabs on the left, Money and Back on the right.
5. **Back and Take out: sheet on a phone, dialog on a desktop.** Confirm button always visible. Warnings become one line and a Details fold.
6. **Say the take-out line once per screen.** Remove it as a footer everywhere and as four copies in a sheet. Same for "test network, play money".
7. **Units on every number.** "156.14 dollars". Move "0.009958 for each Share" into Details.
8. **Remove old-line wording from `app/`.** "Buyers acquire ownership only" in `OwnershipLine.tsx` and its copies.
9. **Home opens on posts.** Projects become a compact strip, not four large cards. At 390 the first post shows without scrolling.
10. **You: shorter.** Tab strip above the fold, one play-money line, "Lantern" as a row with its numbers beside it.
11. **One disabled-button style** (Post, Comment) that matches the other buttons.
12. **Short pages on desktop (This week, Start, Search): use the width.** A second column with a summary, not an empty window.
13. **Body text 15 px from 1024 px up.** Labels at 12 to 14 px read small and sparse together on a monitor.
14. **(`web/` only) One nav per size.** Bottom bar plus a top bar with logo, search and bell on a phone; side menu on desktop; right rail hidden under 1024 px.
15. **(`web/` only) Work filter row and lane tabs fit at 390; Projects as compact rows;** project page cut from about ten cards before the tabs to one; the "Launchpad" back link gone.

---

## 7. What the critic still doubts

- **Nothing was built or run.** Every week figure is [estimate] from line counts. This repo's own history (the lite cut and restore) says estimates here have moved by weeks.
- **My reading of "the new app UI".** If you meant the `web/` redesign, `web/`'s phone problems are the question and the pick flips.
- **B-small's 3 to 4 weeks hides design work.** Desktop for `app/` was never designed: there are no layout decisions yet. The 3-day spike is what turns it into a picture.
- **The restyle may show contrast faults only on screen** (grey text on light surfaces; 380 `text-muted` uses). Axe at both widths is in the plan for that reason.
- **The 60-file count for `web/`'s project surfaces** is by import, not by reading each screen. It could be 40 or 80.
- **Seeds are not equal.** `web/`'s world has more content than `app/`'s. Some "density" in `web/`'s shots is data. "Someone" shown instead of a name in `web/` may be a real gap in name loading, or the mock.
- **No real phone has seen either client.** The weeks 1 to 2 gate is the first test.
- **Boards have never been put to you for the first cohort.** "You have not objected to `web/`" is not consent.
- **`web/`'s admin dashboard** is inside `web/` at `/admin`. With `app/` it has to be served from the admin host (the `runtime-creaton` image leaves it empty).

---

## 8. Questions for the owner

1. **Which did you mean by "the new app UI":** `app/` (purple, phone column), or the `web/` redesign (boards, Work board, 5-step Start)? If the second, the whole pick flips.
2. **Are boards, the Work board and the left menu part of the first invite build?** Yes: `web/`, about 17 to 18 weeks. No: `app/` in `web/`'s look, about 11 to 12 weeks.
3. **Who uses the first cohort's day one, on a phone or on a laptop?** It sets which size gets the first week of polish.
4. **Will you look at two pictures (3 days of work) at 1440 and 390 before we commit, and save the `web/` redesign on a branch first?** I do not commit for you.
