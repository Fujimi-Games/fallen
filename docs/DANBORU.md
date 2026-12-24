# Fallen on Danboru

Fallen is part of Danboru, Fujimi's player network on the Metaru server, under the studio **Fujimi**. Integrated 2026-11-26 from the public SDK only; moved to `@danboru/web-sdk` **0.8.0** (npm latest) on 2026-12-23, branch `claude/danboru-0.8-itch`.

| Environment | App key | State |
|---|---|---|
| development | in `.env.development` | published; sign-in, events and achievements verified end to end |
| staging | in `~/.config/danboru/fallen.env` only | not used |
| production | `app_qx5rsmrl` (in `.env.production`) | published: store page, 39 resources, 14 achievements, 5 avatars |

App keys, the API URL and the server's public key are public and ship in the build (`VITE_GJ_*`). **The app secrets never go in this repository**: publishing reads `GJ_APP_SECRET` from the shell.

## What the game does

- `src/platform/danboru.js`: one module beside audio and render. `createGame` attaches it to the game's event bus; the game never calls it. Without the `VITE_GJ_*` values (tests, other hosts) it is a no-op. A server that is down only means nothing is sent.
- **Fujimi account** (right panel, under the controls): the SDK's own `createAccounts` (`@danboru/web-sdk/accounts`, since 0.7.0). It signs in, calls `link_game` and `get_my_account`, and keeps the Danboru client in step (`setLogin`, `identify`, `reset`), so none of that is hand-written any more and `@supabase/supabase-js` is no longer a dependency. The panel offers only what the server has switched on (`accounts.methods()`; on 2026-12-23: guest, emailed link, password and Discord). **Inside another site's frame (the itch.io page)** only *Play as guest* is offered: a link or provider sign-in leaves the page and cannot return to the frame. Sessions are kept by the SDK under its own storage key (`danboru-auth:<app key>:`), and a stored session is restored and linked again on the next page load.
- **Consent**: a prompt over the stage until the player chooses; nothing is sent before, and nothing after Decline. The panel can stop or resume sharing. The wording was approved by the owner on 2026-12-24.
- **Achievements**: listed in the panel from `achievements.list()`, refreshed after each boss. All are `check: "rule"`: Metaru unlocks them from the events.
- `src/game/Game.js` gained three bus events for this: `run` (a run begins), `abandon` (Restart during a run), `inherit` (slot, trait, new/upgrade/kept).

## Events (`metaru/catalogue.mjs`)

| Event | Properties | Sent when |
|---|---|---|
| `run_started` | `aim_mode` | Play, or a new run after falling or restarting |
| `boss_defeated` | `bosses_in_run`, `flawless`, `aim_mode`, `run_score`, `fairness` | a boss falls |
| `trait_severed` | `category`, `trait` | a boss loses a trait |
| `weak_spot_broken` | none | a planet breaks |
| `phase_entered` | `phase` | fury or bare |
| `trait_inherited` | `slot`, `trait`, `result` | after a win, per inherited trait |
| `player_hit` | `lives_left` | a hit that does not end the run |
| `run_ended` | `reason` (`fell`/`abandoned`), `bosses_in_run`, `run_score`, `aim_mode` | the run ends |

No name, email or free text is ever a property.

## Declarations (`metaru/`)

- `manifest.mjs`: app details and store page, events, resources, achievements, avatars.
- `catalogue.mjs`: built from the game's own tables (`src/content/*`), so names cannot drift.
  - **Resources**: the 39 inheritable traits (13 muzzle, 4 flight, 4 rhythm, 2 shot, 16 melee), non-stackable. They are what a player receives in Fallen; the game does **not** grant them from outside (it does not read `rewards.pending()`), and none should be sold: see `PRODUCTS_PROPOSAL.md`.
  - **Achievements**: 14, 675 of 1000 points; 5 unlock an avatar.
- `listing.mjs`: the store page. The Fujimi site's `data/games.json` has **no entry for Fallen** (its six entries are the other five games and Two Castles), so the text comes from the game itself. No links (no public page exists yet). Tags `roguelite`; platform `web`.
- `art.mjs` draws every resource, achievement and avatar image from the game's curve library and palette (`node metaru/art.mjs`; needs `rsvg-convert`).
- The store media (`store/`) are the itch kit's cover and four of its screenshots, from real play (see `itch/`). **There is no video**: the earlier one was filmed with the player invulnerable and the boss damaged from outside, and was removed on 2026-12-23. `capture.mjs` (which made it) was deleted.

## Checking it live

`node metaru/devcheck.mjs --read-only` reads the server's public sign-in settings and writes nothing. `node metaru/devcheck.mjs` runs the whole flow against the **development** app key (`.env.development`): one anonymous guest sign-in (it creates one development account), consent, one event and the achievement list. It never reads a secret. `test/platform.test.mjs` runs the same module against a fake server in the normal test run.

## Publish

```bash
SDK=<a clone of github.com/Fujimi-Games/danboru at tag com.fujimi.danboru/0.6.0>
export GJ_ENDPOINT=<the API URL> GJ_API_KEY=<the public key> GJ_APP_KEY=<the app key of one environment>
# GJ_APP_SECRET: set in your shell from your secret store, never typed into a command
node $SDK/web/bin/danboru.mjs validate metaru/manifest.mjs --strict
node $SDK/web/bin/danboru.mjs publish metaru/manifest.mjs --dry-run
node $SDK/web/bin/danboru.mjs publish metaru/manifest.mjs --env development
```

The CLI now comes from npm: `npx danboru ...` (0.8.0) validates the manifest clean and its dry-run lists the listing, achievements and avatars. (Until 0.6.0 reached npm it had to be run from a Git clone.) Only a production publish changes the store page.

**The itch.io link.** `metaru/listing.mjs` adds `links: { itch: ITCH_URL }` only when `FALLEN_ITCH_PUBLIC=1` is set, so a production publish made before the itch.io page is public carries no link. After the page is public: `FALLEN_ITCH_PUBLIC=1 node <cli> publish metaru/manifest.mjs --env production` (the owner's step).

## Not done or not verified

- Email sign-in was not tested end to end (it needs a real inbox); guest sign-in was.
- Account merge (a guest whose email already has an account) is not handled; Supabase reports the error in the panel.
- No player profile schema or `save_progress`: best score and lifetime record stay in `localStorage`.
- `rewards.pending()` and `moderation.status()` are not read: backer rewards, grants and declared restrictions would not reach the game.
- Events are not published by `danboru publish` (the SDK does not send them yet); they appear in the console once players send them.
- `dist/` in the repository is the old build; it was not rebuilt or deployed.

## Public media: shapes that must not appear

Some of the game's curves are chains of square hooks (the **Hilbert curve** at orders 2-3, the **Heighway dragon**, the **Lévy C curve**). At thumbnail size, rotating and with a red hazard wash, one of them can be misread as a hateful symbol. It is only maths, and the game keeps it, but **no public picture or video may show it**:

- `itch/src/capture.mjs` skips (`DENY`) every boss whose melee or muzzle uses one of these curves, waits for a safe boss behind the menu, and restarts the run with the game's own Restart key if the player has inherited one of them, so its swing is not drawn either. The bosses are still played; they are only not filmed.
- `metaru/art.mjs` draws the Hilbert resource and the Hard-plateau achievement at order 5 (a fine maze texture), never the coarse curve.
- Every still, 24 frames across the trailer, the GIF and the store images were checked at about 240-320 px wide on 2026-12-23.

**Done in the game (2026-12-24):** melee wires of the Hilbert curve are always order 4 (`src/content/curves.js`) and the Heighway dragon melee is drawn at 8 folds (`src/content/melee.js`, melee only; the ranged dragon spawner keeps its folds). Both use a fine link chain (cap 260 instead of 120, spacing 6 px) and Hilbert a thin pen (hit radius 3.5 instead of 9; the drawn wash is the hitbox, so the outline is thin too). Lévy was checked at several rotations and reads as a C/ring shape. The fairness proof was run on 40 bosses with these melees (levels 0-20): the bot was never hit, minimum viable fraction 0.66. Still public-media policy: the capture keeps skipping these bosses (belt and braces).

## itch.io

`itch/` is the kit for the itch.io page (HTML5 build, art, screenshots, trailer, copy, theme values, page settings, owner steps): open `itch/index.html`. Same layout as Delphi's kit. The build is `itch/fallen-html5.zip` (`npx vite build --base=./ --outDir itch/build`, then zip the folder). The footage is real play by input only (`itch/src/capture.mjs`, a production build, the bot in `itch/src/bot.mjs`); the art is rendered from it by `itch/src/render.mjs`. See the kit page for the commands.
