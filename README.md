# MoonDragon · an animated Claude Code theme

![MoonDragon: a moonlit dragon sanctuary behind the Claude Code desktop app](docs/preview.jpg)

**A living dragon sanctuary behind your Claude Code desktop app, plus a live dashboard for the things you keep checking:** context window, compaction threshold, 5-hour and weekly plan usage, recent sessions, agents, tasks, Git and test runs.

A dragon glides across the moon, a small familiar breathes on the ledge, mist drifts and stars twinkle, all in pure vector, with calm and still modes for reduced motion. It is one plugin built only on Claude Code's official plugin (mod) API: no patched app, no injected CSS, no proxy, no network calls, no telemetry.

> Unofficial community theme. Not made or endorsed by Anthropic.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install moondragon --marketplace Elad73/claude-code-theme-moondragon
```

Answer `y` to add the marketplace, then pick the user scope. Or from a shell:

```
claude plugin install moondragon --marketplace Elad73/claude-code-theme-moondragon
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `Elad73/claude-code-theme-moondragon`, then **Add plugin**.

A plugin installed at the user scope also loads in the desktop app's Code tab. Then type `/moondragon` to open the dashboard.

Requires a Claude Code build with the plugin function-hooks (mods) API; the theme and backdrop are drawn by the desktop app.

## What you get

| Piece | Where it shows | What it does |
|---|---|---|
| Look | The whole Code tab | Dark plum palette (made with the design system's `makeColors`), lavender accents, plum message bubbles with thin lavender edges, frosted glass over the backdrop. |
| Backdrop scene | Behind the app | A vector redraw of the supplied sanctuary: arch, misty amethyst peaks, castle, waterfall, moon, stars, lantern glows, reflective floor. The flying dragon glides on a 52 s loop with a 7 s bob, the familiar breathes on a 5 s cycle, mist drifts, stars twinkle, the waterfall flows. |
| Summary band | Above the prompt | Context %, tokens, 5-hour %, weekly %, model and session state, plus a Dashboard button. |
| Dashboard pane | Side pane or corner widget | Dragon-ring context meter with the compaction threshold mark, 5-hour and weekly bars with reset times, five recent sessions with dragon portraits, then Agents, Task progress, Git status, Tests and builds, Session stats and Context health. |
| `/moondragon` | Prompt | `/moondragon` opens the dashboard; `on`, `off`, `settings`, `refresh`. |

## Where each reading comes from (all read-only)

| Reading | Source | Notes |
|---|---|---|
| Context used / window / % | `session.measure` event (engine push) | No polling. |
| Compaction threshold, category breakdown | `$.session.usage({ breakdown: 'summary' })` | Estimated locally by the engine: no token-count requests, no model calls. At most every 2 minutes, and after a compaction. Shows "threshold unavailable" when the engine gives none. |
| 5-hour and weekly windows, resets | `session.measure` `rateLimits` | Exactly what the API last reported. Empty on API keys and cloud providers, and said so. Other windows (such as a gateway's spend limit) sit behind "Other windows". |
| Session state | `session.state` event | Working, waiting (with what for), idle, last turn failed. |
| Model | `$.session.model()` | |
| Recent sessions | `~/.claude/projects/*/*.jsonl`: a directory listing plus the last 48 KB of the 8 newest files | Only the title, folder, branch and timestamp records are parsed; message text is never stored or shown. Other sessions show "Last active …", never a guessed status. Informational cards only: the API cannot switch the desktop app to another session. |
| Agents | `$.agent.list()` | This session's agents only. |
| Tasks | `TodoWrite`, `TaskCreate`, `TaskUpdate` calls seen in this session | No counts are invented. |
| Git | `git status --porcelain=v2 --branch`, `git diff --numstat HEAD` | Local only, `GIT_OPTIONAL_LOCKS=0`, never fetches. Ahead/behind is against the last fetch. Batched 3 s after edits. |
| Tests and builds | The last Bash command that looks like a test or build run (npm/pnpm/yarn test or build, pytest, vitest, jest, cargo, go, dotnet, tsc…) | Pass/fail from the exit, counts parsed from the output when it prints them. Nothing is ever run to refresh. |
| Session stats | Turns and tool calls counted from events since the mod loaded | |

## Permission footprint

- Reads: the session's own usage, state, model, repository and agents; the mod's own `assets/`; transcript tails under `~/.claude/projects` (title/folder/branch/time only); env `USERPROFILE`/`HOME`.
- Runs: `git status` and `git diff --numstat` in the session's repository. Nothing else.
- Writes: its own preferences in the mod store (`$.store` key `prefs`). Nothing in your projects.
- Network: none. No telemetry, no remote assets.
- Never: compacts, sends messages, starts tasks, changes a repository, or touches approval or security settings.

## Settings

Open with `/moondragon settings` or the pane's Settings button. Saved across sessions and projects.

- Backdrop motion: Full, Calm (slower, smaller drift), Still. The app's reduced-motion setting also stills the scene.
- Backdrop veil: Clear, Soft, Dim, Dark.
- Dashboard layout: Expanded or Compact (no art cards, fewer details).
- Show or hide: the summary band, plan usage, recent sessions, the indicator cards.
- Open as a widget when a session starts; refresh the sessions list every minute.
- Turn MoonDragon off (restores the app's own look and stops its timers); reset to defaults.

## Asset mapping

| Supplied asset | Used as |
|---|---|
| `backgrounds/sanctuary-clean.png` | Vector-traced into the backdrop plate (arch, pillars, wisteria, lanterns, crystals, books, ledge). The vista, moon, stars, mist and floor are hand-drawn vectors. |
| `backgrounds/sanctuary-complete.png` | Placement reference for both dragons. Not drawn (it already holds both dragons). |
| `dragons/flying-dragon.png` | Vector-traced; the gliding dragon. |
| `dragons/sleeping-dragon.png` | Vector-traced; the breathing familiar, anchored bottom-centre on the ledge. |
| `dragons/context-dragon-ring.png` | Vector-traced; the context meter's frame. Arc, mark and numbers are drawn live on top. |
| `portraits/*.png` | 112 px copies in `assets/`; one per project, picked by a stable hash of the project folder. |
| `cards/*.png` | 400 px copies; the art on the Agents, Tasks, Git, Tests, Session stats and Context health cards. |
| `branding/moondragon-mark.png` | The pane's header mark and `.claude-plugin/icon.png`. |
| `atlases/*`, `reference/*` | Not shipped. |

Why vectors: the desktop backdrop accepts only pure-vector SVG (no embedded pictures, under about 110,000 characters), so the scene, the dragons and the ring are traced to SVG. PNG pictures are allowed in the pane, so portraits and card art stay raster.

## Files

```
moondragon/
  .claude-plugin/plugin.json, marketplace.json, icon.png
  hooks/hooks.json           names the hooks module
  hooks/register.tsx         hooks: look, backdrop, band, pane, command, data
  hooks/data.ts              pure helpers: maths, parsing, ring SVG
  hooks/art.ts               generated vector art (scene in 3 motion variants, ring)
  hooks/make-colors.js/.d.ts the design system's palette builder (copied as is)
  assets/                    optimized PNGs for the pane
  types/index.d.ts           the $.state contract
  tests/moondragon.test.tsx  claude plugin test
```

## Develop it

```
git clone https://github.com/Elad73/claude-code-theme-moondragon
claude --plugin-dir ./claude-code-theme-moondragon
claude plugin validate ./claude-code-theme-moondragon
claude plugin test ./claude-code-theme-moondragon
```

`hooks/art.ts` is generated: the supplied raster artwork was traced to SVG with [vtracer](https://github.com/visioncortex/vtracer) and composed with a hand-drawn vector vista, then checked against the backdrop's limits (pure vector, under ~110k characters). Issues and pull requests are welcome.

## Turn it off or remove it

- `/moondragon off`: the app's own look returns and the readings stop. `/moondragon on` brings it back.
- Uninstall: `claude plugin uninstall moondragon`, then start a new session. Nothing else on the machine was changed.

## License

MIT, code and artwork alike; see [LICENSE](LICENSE). `hooks/make-colors.*` is Claude Code's palette helper, included unchanged under its own terms.
