# claude-mod-context-heat

A Claude Code mod that shows, at a glance, how full a session's context window is, whether anything is still running, and how the work is doing against its estimate. It is built around one habit: write the handoff and start a new session at about 350k tokens, before Claude Code compacts the conversation.

![The row above the message box reads Working: Claude is replying, 5:57 left of 6 min, and 362k of 600k, over a strip of dots that runs from blue through green and yellow to orange](docs/row.png)

The row above the message box: work status, countdown, context figure and dots.

## What it does

Each session gets a row above the message box. It says whether work is running, counts down Claude's own time estimate, and shows how full the context is. In the desktop app a faint background of blocks fills up behind the conversation as the context grows. Near the limit the mod reminds you to write the handoff and start a new session. Every feature can be turned off on its own.

## Terms used

- **Context:** everything Claude reads on each turn: your messages, its replies, files it opened and tool results. It is counted in tokens (roughly three quarters of a word each), so `212k` means about 212,000 tokens.
- **Why 350k:** by default Claude Code summarises the conversation (autocompact) when it nears 400k tokens, and fine details from earlier can be lost in the summary. Writing the handoff at about 350k gets it done before that happens, while Claude still has the whole conversation to draw on. You can move the autocompact point with `/autocompact`; if you do, change the mod's figures to match. They are constants (see Good to know).
- **Handoff:** a short document saying where the work stands and what comes next, so a new session can pick it up without re-reading the old one.
- **Prompt cache, warm and cold:** after each message, Claude's service keeps the conversation it has already read for a short time. While it is kept (warm), your next message reuses it, so it is cheaper and starts faster. Once that time runs out (cold), the next message has to read the whole conversation again at full price. Nothing breaks and nothing is lost; it only costs more and takes a little longer. Warm is good. If you mean to carry on, reply before it goes cold.
- **Compaction:** when the context reaches the autocompact point (near 400k tokens by default), Claude Code shrinks the conversation into a summary to make room. Work carries on, but fine details from earlier can be lost, so after a compaction or two it is often better to write the handoff and start a new session.
- **Agent:** a helper Claude starts to do part of the work in parallel, such as a search or a test run. It has its own short task and reports back when done.
- **Background command or workflow:** a long command or multi-step job Claude started that keeps running after its reply ends, such as a test suite.
- **Estimate:** the total time Claude says a piece of work will take, stated as `Estimate: 10 minutes` before it starts.
- **Status line:** the short line of text under the message box.

## Features

Each feature has a switch name, used in both ways of turning it off (see below).

### Background (`backdrop`)

Faint blocks behind the conversation in the desktop app stack up and warm from blue to red as the context fills.

![Faint blocks filling the lower half of the window, from blue at the bottom to amber higher up, behind the row and the message box](docs/features/backdrop.png)

### Dots (`dots`)

A strip of 240 dots across the row, filling evenly up to 350k (about 1.5k tokens a dot). In the terminal it is a short line of text characters.

![The row holding only its strip of dots, lit from blue through green and yellow to orange a little past half way](docs/features/dots.png)

### Context figure (`contextFigure`)

The figure on the right of the row, for example `212k of 350k`.

![The row with only the figure 362k of 600k on its right](docs/features/contextFigure.png)

### Work status (`workStatus`)

`Working: Claude is replying`, `Working: 3 agents running` or `Idle: nothing running`.

![The row reading Working: Claude is replying beside a turning mark](docs/features/workStatus.png)

### Background work (`backgroundTasks`)

Background commands and workflows count as work, so a long command reads `Working: 1 command running`, not Idle. Needs `workStatus`.

![The row reading Working: 1 command running](docs/features/backgroundTasks.png)

### Countdown (`countdown`)

When Claude states `Estimate: 10 minutes`, the row counts down (`6:40 left of 10 min`), then counts the overrun in amber (`3:12 over the 10 min estimate`). The countdown is always the latest estimate the main session wrote, counted from when it was written, for as long as anything runs: `1 agent running · 12:30 left of 200 min`. A newer estimate replaces it at once, so the row never disagrees with Claude's last answer. Work started with no estimate stated reads `running 41:10, no estimate given`; the row never guesses a figure.

![The row reading Working: Claude is replying, then 6:40 left of 10 min](docs/features/countdown.png)

### Estimate note (`estimateNote`)

A short note on each prompt, about 110 tokens, asks Claude to state an estimate before any piece of work, as the total time left for everything running, and to write the line again whenever it answers a question about time. Only added while `countdown` or `notifications` is on. It has no look of its own.

### Handoff warning (`handoffWarning`)

At 350k the status line reads `350k: write the handoff`, the figure turns to the warning colour and the background pulses slowly.

![The row reading 610k: write the handoff in amber, and the status line under the message box reading 600k: write the handoff](docs/features/handoffWarning.png)

### Red past the limit (`redPastLimit`)

From 350k to 400k, the default autocompact point, the dots and blocks deepen to dark red.

![The row at 720k of 600k, every dot lit and the right half deepened to dark red](docs/features/redPastLimit.png)

### Handoff nudge (`handoffNudge`)

Once per session, when the context first reaches 335k, a notice says `335k: run /handoff, then open a new session`. It also adds the `/handoff` command, which asks Claude to update the handoff document for the current work and then tell you to open a new session in that repo's folder.

![A notice above the message box reading 585k: run /handoff, then open a new session](docs/features/handoffNudge.png)

### Cache timer (`cacheTimer`)

On a small line under the dots, after a database icon: `Cache warm` while work runs, then a live `Cache cold in 4:59` once the session is idle (amber in the last minute), then `Cache cold`. Warm means your next message is cheaper and quicker; cold means it reads the whole conversation again at full price (see Terms used). The countdown tells you how long you have to reply while it is still warm.

![The small line of the row with a database icon and Cache cold in 0:48 in amber](docs/features/cacheTimer.png)

### PR number (`prNumber`)

At the bottom right of the row, on the same small line as the cache timer: `PR #118`, the pull request of the session's current branch. Hidden when the branch has no pull request. It is read with the GitHub CLI (`gh pr view`) when the session starts and again when each reply ends, so it needs `gh` installed and signed in; without it the number stays hidden.

### Compaction count (`compactionCount`)

Off by default since the PR number took the bottom right; set `compactionCount` to `true` (see Turning a feature off) to bring it back. On the same small line, after an icon of two arrows pointing in: `Compacted 1 time` or `Compacted 3 times`. Hidden until the first compaction. Each compaction squeezes earlier detail into a summary, so a rising count is a sign to write the handoff and start a new session (see Terms used).

![The small line of the row with an icon of two arrows pointing in and Compacted 1 time](docs/features/compactionCount.png)

### Waiting on you (`waitingOnYou`)

While a question or a permission prompt waits on you, the row turns amber: `Waiting on you: a question is open, 6 min`.

![The row with an amber edge reading Waiting on you: a question is open, 6 min](docs/features/waitingOnYou.png)

### Notifications (`notifications`)

A system notification when a session is done (`my-repo: done, estimate 25, actual 22`) or starts waiting on you (`my-repo: waiting on you`). Work under 30 seconds raises none.

![A Mac notification reading my-repo: done, with estimate 25, actual 22 under it](docs/features/notifications.png)

### Agent list (`agentList`)

Click `3 agents running` to open a list of the agents under the row, each with its own countdown (`9:42 left of 12 min`, `3:05 over the 15 min estimate`, or `running 4:12, no estimate given`). Each agent is asked to state an estimate. The list starts closed. Needs `workStatus`.

![The row reading Working: 2 agents running, opened to list Review the diff for bugs, 9:42 left of 12 min, and Run the full test suite, 3:05 over 15 min in amber](docs/features/agentList.png)

### Sleep fix (`sleepFix`)

Time the Mac spends asleep or the app spends closed is not counted, and reopening the app clears work that ended with it. It has no look of its own.

## Turning a feature off

A feature runs only while both routes below say it is on. Use either one.

### Route 1: the plugin's settings (recommended)

This route survives updates.

1. In a Claude Code session, type `/config` and press Enter.
2. Scroll to the rows for `context-heat`. There is one row per feature, named by its switch, for example `cacheTimer`.
3. Select the row of the feature you want off and set it to `false`.
4. Close the settings. The mod reloads with the new settings straight away.

The same values live in your `~/.claude/settings.json`, under `pluginConfigs`, in the entry for `context-heat`, under `options`. You can also turn a feature off there by hand: add for example `"cacheTimer": false` to that `options` block and save the file.

To turn the feature back on, set the row back to `true`.

### Route 2: edit the code

1. Find the mod's files.
   - If you installed it with `/plugin install`, they are in Claude Code's plugin cache: `~/.claude/plugins/cache/claude-mod-context-heat/context-heat/<version>/`. To be sure of the folder, run `claude plugin list` in a shell and read the line for `context-heat`.
   - If you cloned this repository, they are in your clone.
2. Open `hooks/register.tsx` in a text editor.
3. At the very top is the `FEATURES` list, one line per feature with a comment above it saying what it does.
4. Change `true` to `false` on the line of the feature you want off, for example `cacheTimer: false,`.
5. Save the file.
6. Start a new session, or type `/reload-plugins` in an open one.

An update of the mod (`claude plugin update`, or an automatic update) replaces the files in the plugin cache, so an edit there is lost. Use route 1 if you installed with `/plugin install`.

## Install

At the prompt of a terminal session:

```
/plugin install context-heat --marketplace hkdeven/claude-mod-context-heat
```

Answer `y` to add the marketplace, then press Enter to choose the user scope. The next screen lists the feature settings, all on except the compaction count; press Enter to keep them.

From a shell:

```
claude plugin install context-heat --marketplace hkdeven/claude-mod-context-heat
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, then **Add marketplace** with `hkdeven/claude-mod-context-heat`, then **Add plugin**.

Start a new session afterwards. Sessions that were already open pick the mod up when they restart.

## Good to know

- The background needs a Claude desktop app build that draws mod themes. The row works everywhere, the terminal included.
- The desktop app draws one background for the whole window, so in split view the blocks follow a single session. The row and its dots are always per session.
- A background command or workflow that was already running when the mod loaded is not counted, and neither is anything the app watches outside the session, such as a pull request's checks.
- The countdown reads an estimate in minutes from Claude's reply: `Estimate: 10 minutes`, `Estimate: about 5 min` or `On it. Estimate 25 min`. A report of finished work, such as `estimate 15 min, actual 2` or `estimate 10 min, took 7:12`, and an estimate in quotes do not start one. Only the main session's own reply text is read: never an agent's reply, a prompt, a task notification or the mod's own notes. An estimate is taken up as it streams, before the tool call after it runs, so an agent started in the same reply runs under it. Once nothing runs, the estimate is cleared, so finished work never lends its figure to the next piece of work. A countdown more than 4 hours over, or 3 times its estimate over if that is longer, is dropped as stale.
- The cache timer counts from the time of Claude's last request. Each reply reports how long its cache lasts (5 minutes or 1 hour) and the timer uses that. Where a reply does not say, the mod assumes 60 minutes: the constant `CACHE_TTL_MINUTES` in `hooks/register.tsx`.
- A permission shows as `Waiting on you` only after it has been open for 8 seconds, so an ask that auto mode's classifier settles at once never shows. It clears when the call ends or, for an agent, when the agent starts.
- The mod uses no classic hook events (`classic.UserPromptSubmit`, `classic.PostToolUse` and the like): a security plugin installed above it can pass those on past it, so they may never arrive.
- Notifications go through your own notification setting in Claude Code. They are headed `context-heat` and named after the repo's folder.
- The 350k handoff point is the constant `LIMIT` and the 400k end of the dark red is `DEEP_END`, both at the top of `hooks/register.tsx`. The nudge point (`NUDGE_AT`, 15k before `LIMIT`), the size of each dot and block, and every figure shown are worked out from them.
- The pictures in this README were taken when the handoff point was 600k, so the figures in them (`362k of 600k`, `600k: write the handoff`, `585k`) are the old ones. The layout and colours are unchanged.

## Develop

```
claude plugin validate .
```

```
claude plugin test .
```
