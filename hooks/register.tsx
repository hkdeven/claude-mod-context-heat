// FEATURE SWITCHES
//
// Every feature of the mod, one switch each. Set one to false to turn that feature off completely:
// no drawing, no notice, no note added to prompts, no hook left doing its work.
// Each switch is also a setting of the plugin (plugin.json, "userConfig"), so a feature can be turned off
// from the plugin's settings without editing this file. A feature runs only while both say true.
export const FEATURES = {
  // Faint blocks behind the conversation in the desktop app that stack up as the context fills.
  backdrop: true,
  // The strip of 240 dots across the row, filling evenly up to the handoff point (about 1.5k tokens a dot).
  dots: true,
  // The context figure on the right of the row, for example "212k of 350k".
  contextFigure: true,
  // "Working: ..." or "Idle: nothing running" on the left of the row.
  workStatus: true,
  // Counts background commands and workflows as work ("1 command running"). Shows only with workStatus.
  backgroundTasks: true,
  // The countdown from Claude's "Estimate: N minutes", for example "6:40 left of 10 min".
  countdown: true,
  // A short note on each prompt asking Claude to state an estimate. Only added while countdown or
  // notifications is on, since nothing else reads the estimate.
  estimateNote: true,
  // At 350k: the status line entry, the figure in the warning colour and the slow pulse of the background.
  handoffWarning: true,
  // From 350k to 400k the dots and background blocks deepen to dark red.
  redPastLimit: true,
  // Once per session at 335k, a notice to run /handoff; also adds the /handoff command.
  handoffNudge: true,
  // "Cache warm", then "Cache cold in m:ss", then "Cache cold", on a small line under the dots.
  cacheTimer: true,
  // "Compacted 2 times" on the small line under the dots; hidden until the first compaction.
  // Off by default since the PR number took the bottom right; set true to bring it back.
  compactionCount: false,
  // "PR #118" at the bottom right of the row, the pull request of the session's branch; hidden when there is none.
  prNumber: true,
  // The row turns amber and says "Waiting on you" while a question or a permission prompt is open.
  waitingOnYou: true,
  // A system notification when a session is done, or starts waiting on you. Not for turns under 30 seconds.
  notifications: true,
  // "N agents running" opens a list of the agents with a countdown each. Shows only with workStatus.
  agentList: true,
  // Leaves out time the Mac sleeps or the app is closed, and clears stale work after a restart.
  sleepFix: true,
}

import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { HeatAgent, HeatAgentEta, HeatCache, HeatEta, HeatStated, HeatTask, HeatWait, HeatWork } from '../types'

export type Feature = keyof typeof FEATURES
export type Features = Record<Feature, boolean>

const SCENE = 'heat-blocks'
// The handoff point, in tokens. Claude Code summarises (autocompacts) a conversation near 400k by default,
// so the handoff is written before that. The dots and the blocks both fill exactly at LIMIT, and every
// figure and message below is worked out from these constants: change the numbers here and nowhere else.
const LIMIT = 350_000
// Where the deepening to dark red ends: the autocompact point.
const DEEP_END = 400_000
const COLS = 144
const ROWS = 72
const STRIP_COLS = 120
const STRIP = STRIP_COLS * 2
// The width of the deepening, from LIMIT to DEEP_END.
const OVER = DEEP_END - LIMIT
const DEEP = [122, 16, 16] as const
const BLOCKS = COLS * ROWS
// LIMIT as it is shown, for example "350k".
const LIMIT_K = `${Math.round(LIMIT / 1000)}k`
const HANDOFF = `${LIMIT_K}: write the handoff`

// The context size at which the handoff nudge shows, once per session: 15k before the handoff point.
export const NUDGE_AT = LIMIT - 15_000
const NUDGE_TEXT = `${Math.round(NUDGE_AT / 1000)}k: run /handoff, then open a new session`

// How long the prompt cache is taken to last when a reply does not say. An assumption: the engine
// reports the lifetime of each cache write (5 minutes or 1 hour) and that is used where it is given.
export const CACHE_TTL_MINUTES = 60

// A countdown more than this many hours over (and 3 times its estimate) is dropped as stale.
export const STALE_HOURS = 4

// Work shorter than this raises no notification.
export const NOTIFY_FLOOR = 30 * 1000

const HANDOFF_PROMPT =
  "Update the handoff document for the current workstream so the next session can pick up where this one stops: " +
  'what was done, where it stands, what is left, and anything found the hard way. Then tell me to open a new ' +
  "session in this repo's folder."

const tokens = atom({ plugin: 'context-heat', key: 'tokens' } as const, 0)
const agents = atom({ plugin: 'context-heat', key: 'agents' } as const, 0)
const eta = atom({ plugin: 'context-heat', key: 'eta' } as const, null)
const clock = atom({ plugin: 'context-heat', key: 'clock' } as const, 0)
const tasks = atom({ plugin: 'context-heat', key: 'tasks' } as const, [])
const crew = atom({ plugin: 'context-heat', key: 'crew' } as const, [])
const agentEtas = atom({ plugin: 'context-heat', key: 'agentEtas' } as const, {})
const listOpen = atom({ plugin: 'context-heat', key: 'listOpen' } as const, false)
const waits = atom({ plugin: 'context-heat', key: 'waits' } as const, [])
const cache = atom({ plugin: 'context-heat', key: 'cache' } as const, null)
const compactions = atom({ plugin: 'context-heat', key: 'compactions' } as const, 0)
const pullRequest = atom({ plugin: 'context-heat', key: 'pullRequest' } as const, null)
const nudged = atom({ plugin: 'context-heat', key: 'nudged' } as const, false)
const busySince = atom({ plugin: 'context-heat', key: 'busySince' } as const, null)
const work = atom({ plugin: 'context-heat', key: 'work' } as const, [])
const latest = atom({ plugin: 'context-heat', key: 'latest' } as const, null)

// Agent states that mean it has ended.
const ENDED_AGENT = ['idle', 'completed', 'failed', 'killed']

// An agent just started may not be in the engine's list yet; it is not taken as ended before this.
const LIST_GRACE = 30 * 1000

// The fields of an engine agent the work list reads.
type AgentRow = { id: string; status: string; startTime: number; parentId?: string; spawnedBy?: string }

// Each agent's first start, by id, so one that goes idle and is woken again keeps it.
const remembered = new Map<string, HeatWork>()

// The names the tool that starts an agent goes by.
const AGENT_TOOLS = ['Agent', 'Task'] as const

// A background task nothing has reported on for this long is taken to be gone.
const TASK_TTL = 12 * 60 * 60 * 1000

// A gap this long between one-second ticks means the Mac slept or the app was closed.
const PAUSE = 20 * 1000

const TASK_WORDS: Record<string, readonly [string, string]> = {
  shell: ['command', 'commands'],
  workflow: ['workflow', 'workflows'],
  monitor: ['monitor', 'monitors'],
}

// The countdown follows the latest "Estimate: N minutes" line the main session writes, so each such line is
// the total time left for everything running, and an answer about time restates it (3 December 2026, after
// the row said 10 minutes while the reply said 60 and then 80).
export const ESTIMATE_RULE =
  'Before starting any piece of work that edits files or runs commands, state one total time estimate ' +
  'on a line of its own, in exactly this form: "Estimate: N minutes", N a whole number: the minutes left ' +
  'until everything is done, this work and any agents or background commands still running. State it ' +
  'before the first tool call. Whenever you answer a question about how long something will take, or your ' +
  'figure changes, write the line again with N the total minutes still left. A plain answer that needs no ' +
  'work and is not about time gets no estimate.'

export const AGENT_ESTIMATE_RULE =
  'Before your first tool call, state one total time estimate for this task on a line of its own, in exactly ' +
  'this form: "Estimate: N minutes", N a whole number. State it once.'

let timer: { cancel: () => void } | null = null
let isMainRunning = false
let F: Features = features({})
// The next main turn was started by a background task's notification, not by the person.
let isNotificationNext = false
// The main loop's current turn; an estimate covers launches made in its own turn only.
let mainTurn: string | null = null
// A later look by settle is already set for when a just-started agent's grace ends.
let isRecheckDue = false
// The session's permission mode, as the last agent.spawn carried it; null until one has.
let mode: string | null = null

// A permission ask is shown only once it has been open this long: auto mode's classifier settles most
// asks within it, and until the first agent starts the mod cannot tell auto mode from the others.
export const ASK_GRACE = 8 * 1000

// The switches in force: FEATURES and the plugin's settings must both say on, then the dependencies apply.
export function features(options: PluginOptions): Features {
  const on = { ...FEATURES }

  for (const name of Object.keys(FEATURES) as Feature[]) {
    on[name] = FEATURES[name] && options[name] !== false
  }

  on.backgroundTasks = on.backgroundTasks && on.workStatus
  on.agentList = on.agentList && on.workStatus
  on.estimateNote = on.estimateNote && (on.countdown || on.notifications)

  return on
}

// Icons for the cache and compaction line: a database and two arrows pointing in, 12px, a dim grey that
// reads on light and dark.
const CACHE_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="#8a8a8a" ' +
  'stroke-width="1.2" stroke-linecap="round"><ellipse cx="6" cy="2.8" rx="4" ry="1.6"/>' +
  '<path d="M2 2.8v6.4c0 .9 1.8 1.6 4 1.6s4-.7 4-1.6V2.8"/><path d="M2 6c0 .9 1.8 1.6 4 1.6s4-.7 4-1.6"/></svg>'
const COMPACT_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="#8a8a8a" ' +
  'stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 .8v3.6M4.2 2.8 6 4.6 7.8 2.8"/>' +
  '<path d="M6 11.2V7.6M4.2 9.2 6 7.4 7.8 9.2"/><path d="M2 6h8"/></svg>'

// Rows the row's tree takes: the head line, the dots, the cache and compaction line, one per listed agent.
export function rowsOf(hasDots: boolean, hasMeta: boolean, agentLines: number): number {
  return 1 + (hasDots ? 1 : 0) + (hasMeta ? 1 : 0) + agentLines
}

// Whether the row above the message box has anything to show.
export function hasRow(f: Features): boolean {
  return f.workStatus || f.countdown || f.dots || f.contextFigure || f.cacheTimer || f.compactionCount || f.prNumber || f.waitingOnYou
}

const STOPS = [
  [55, 138, 221],
  [29, 158, 117],
  [242, 192, 55],
  [239, 122, 39],
  [214, 40, 40],
] as const

// How far past LIMIT the session is, 0 at the limit to 1 at DEEP_END; always 0 with redPastLimit off.
export function overrun(count: number, isRed = true): number {
  return isRed ? Math.max(0, Math.min(1, (count - LIMIT) / OVER)) : 0
}

// Cool blue for the first block, through green, yellow and orange, to red for the last.
// Past LIMIT every block deepens toward dark red, the warm ones most.
export function heat(fraction: number, over = 0): string {
  const f = Math.max(0, Math.min(1, fraction))
  const x = f * (STOPS.length - 1)
  const a = Math.min(STOPS.length - 2, Math.floor(x))
  const p = x - a
  const from = STOPS[a]!
  const to = STOPS[a + 1]!
  const deep = over * Math.max(0.35, f)

  return (
    '#' +
    [0, 1, 2]
      .map(i => {
        const base = from[i]! + (to[i]! - from[i]!) * p

        return Math.round(base + (DEEP[i]! - base) * deep).toString(16).padStart(2, '0')
      })
      .join('')
  )
}

export function blocksLit(count: number): number {
  return Math.max(0, Math.min(BLOCKS, Math.floor((count * BLOCKS) / LIMIT)))
}

// Small blocks stacked from the bottom row, left to right; each row one step warmer.
export function scene(count: number, isPulsing = true, isRed = true): string {
  const lit = blocksLit(count)
  const isFull = isPulsing && count >= LIMIT
  const over = overrun(count, isRed)
  const rows = Math.ceil(lit / COLS)
  const block = (fill: string) => `<rect x=".5" y=".5" width="9" height="9" rx="1" fill="${fill}"`
  let patterns = ''
  let rects = ''

  for (let row = 0; row < rows; row++) {
    const blocks = Math.min(COLS, lit - row * COLS)
    const y = (ROWS - 1 - row) * 10
    patterns +=
      `<pattern id="r${row}" width="10" height="10" patternUnits="userSpaceOnUse">` +
      `${block(heat(row / (ROWS - 1), over))}/></pattern>`
    rects += `<rect x="0" y="${y}" width="${blocks * 10}" height="10" fill="url(#r${row})"/>`
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${COLS * 10} ${ROWS * 10}" preserveAspectRatio="none">` +
    '<style>@keyframes glow{0%,100%{opacity:.06}50%{opacity:.14}}.full{animation:glow 3.2s ease-in-out infinite}</style>' +
    '<defs><pattern id="grid" width="10" height="10" patternUnits="userSpaceOnUse">' +
    `${block('#888888')} opacity=".04"/></pattern>${patterns}</defs>` +
    `<rect width="${COLS * 10}" height="${ROWS * 10}" fill="url(#grid)"/>` +
    `<g opacity=".07"${isFull ? ' class="full"' : ''}>${rects}</g>` +
    '</svg>'
  )
}

export function stripLit(count: number): number {
  return Math.max(0, Math.min(STRIP, Math.floor((count * STRIP) / LIMIT)))
}

// This session's own level: two rows of 120 dots across the full row, each dot an equal share of LIMIT, filled column by column.
export function strip(count: number, isRed = true): string {
  const lit = stripLit(count)
  const over = overrun(count, isRed)
  let dots = ''

  for (let i = 0; i < STRIP; i++) {
    const col = Math.floor(i / 2)
    const cx = col * 5 + 2.5
    const cy = (1 - (i % 2)) * 5.5 + 2.75
    const fill = i < lit ? heat(col / (STRIP_COLS - 1), over) : '#888888'
    dots += `<circle cx="${cx}" cy="${cy}" r="1.7" fill="${fill}"${i < lit ? '' : ' opacity=".25"'}/>`
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${STRIP_COLS * 5} 11" width="${STRIP_COLS * 20}" height="44">${dots}</svg>`
}

export function figure(count: number, isWarning = true): string {
  const thousands = Math.round(count / 1000)

  return isWarning && count >= LIMIT ? `${thousands}k: write the handoff` : `${thousands}k of ${LIMIT_K}`
}

// True the first time a session reaches NUDGE_AT; false before and after.
export function nudgeDue(count: number, isNudged: boolean): boolean {
  return count >= NUDGE_AT && !isNudged
}

// Background work the engine still holds for the session, by kind: commands, workflows, monitors.
// Subagents are left out here: the agent count already has them.
export function backgroundParts(kinds: readonly string[]): string[] {
  const counts = new Map<string, number>()

  for (const kind of kinds) {
    if (kind !== 'subagent') {
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
  }

  return [...counts].map(([kind, count]) => {
    const words = TASK_WORDS[kind] ?? ['background task', 'background tasks']

    return `${count} ${count === 1 ? words[0] : words[1]} running`
  })
}

export function agentWords(running: number): string {
  return `${running} ${running === 1 ? 'agent' : 'agents'} running`
}

export function workParts(isReplying: boolean, running: number, kinds: readonly string[] = []): string[] {
  const parts: string[] = []

  if (isReplying) {
    parts.push('Claude is replying')
  }

  if (running > 0) {
    parts.push(agentWords(running))
  }

  parts.push(...backgroundParts(kinds))

  return parts
}

export function workLabel(
  isReplying: boolean,
  running: number,
  kinds: readonly string[] = [],
  isBackground = false,
): string | null {
  const parts = workParts(isReplying, running, kinds)

  return parts.length === 0 ? null : `${workHead(isBackground)}: ${parts.join(', ')}`
}

// "Working" while a turn runs; "Working in background" once the turn has ended and only agents or
// background commands are left.
export function workHead(isBackground: boolean): string {
  return isBackground ? 'Working in background' : 'Working'
}

// Every estimate a reply states, in order, each at the start of a line: "Estimate: 10 minutes", "**Estimate:**
// about 5 min" or "On it. Estimate 25 min". A report of work already done ("estimate 5 min, actual 3",
// "estimate 10 min, took 7:12", "Estimate: 10 minutes. Actual: 3"), and one inside a sentence, quotes or a
// quoted block ('the agent said "Estimate: 10 minutes"', "> Estimate: 10 minutes") are not estimates.
export function parseEstimates(text: string): number[] {
  const pattern = /^[ \t#*_-]*(?:on it[.:!]?[ \t]*)?estimate[: \t*_]+(?:about[ \t]+|~)?(\d{1,3})[ \t]*min(?:ute)?s?\b(?![^\n]*\b(?:actual|took)\b)/gim

  return [...text.matchAll(pattern)].map(found => Number(found[1])).filter(minutes => minutes > 0)
}

// The minutes of the last estimate a reply states; null where it states none.
export function parseEstimate(text: string): number | null {
  return parseEstimates(text).at(-1) ?? null
}

// Seconds as "m:ss".
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))

  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function secondsSince(at: number, now: number): number {
  return Math.max(0, Math.floor((now - at) / 1000))
}

// "6:40 left of 10 min", or "3:12 over the 10 min estimate" once it has run past. An estimate covers the
// turn it was given in: once that turn has ended (`endedAt`) the clock stops and the row shows the result,
// "estimate 10 min, took 7:12", whatever is still running in the background.
export function etaLabel(
  minutes: number,
  startedAt: number,
  now: number,
  endedAt?: number,
): { text: string; isOver: boolean; isEnded: boolean } {
  if (endedAt !== undefined) {
    return { text: `estimate ${minutes} min, took ${clockText(secondsSince(startedAt, endedAt))}`, isOver: false, isEnded: true }
  }

  const left = minutes * 60 - secondsSince(startedAt, now)

  return left >= 0
    ? { text: `${clockText(left)} left of ${minutes} min`, isOver: false, isEnded: false }
    : { text: `${clockText(-left)} over the ${minutes} min estimate`, isOver: true, isEnded: false }
}

// The estimate as it stands when the main turn ends: its clock stopped there.
export function stopEta(estimate: HeatEta, now: number): HeatEta {
  return estimate.endedAt === undefined ? { ...estimate, endedAt: now } : estimate
}

// One agent's line: "9:42 left of 12 min", "3:05 over the 15 min estimate", or "running 4:12, no estimate given".
export function agentLabel(
  estimate: HeatAgentEta | undefined,
  startedAt: number,
  now: number,
): { text: string; isOver: boolean } {
  if (estimate === undefined) {
    return { text: `running ${clockText(secondsSince(startedAt, now))}, no estimate given`, isOver: false }
  }

  const left = estimate.minutes * 60 - secondsSince(estimate.at, now)

  return left >= 0
    ? { text: `${clockText(left)} left of ${estimate.minutes} min`, isOver: false }
    : { text: `${clockText(-left)} over the ${estimate.minutes} min estimate`, isOver: true }
}

// The row's countdown: the latest estimate the main session stated, counted from when it was written.
// "12:30 left of 60 min", or "3:12 over the 60 min estimate".
export function statedText(stated: HeatStated, now: number): { text: string; isOver: boolean } {
  const left = stated.minutes * 60 - secondsSince(stated.at, now)

  return left >= 0
    ? { text: `${clockText(left)} left of ${stated.minutes} min`, isOver: false }
    : { text: `${clockText(-left)} over the ${stated.minutes} min estimate`, isOver: true }
}

// Running work with no estimate stated: "running 41:10, no estimate given". Never a guessed figure.
export function workText(item: HeatWork, now: number): { text: string; isOver: boolean } {
  return { text: `running ${clockText(secondsSince(item.startedAt, now))}, no estimate given`, isOver: false }
}

// The running work the row speaks for when no estimate was stated: the one that has run longest.
export function pickWork(list: readonly HeatWork[]): HeatWork | null {
  return list.length === 0 ? null : list.reduce((best, item) => (item.startedAt < best.startedAt ? item : best))
}

// The row's countdown when several figures are running (the main session's latest line and each running
// agent's own): the one that ends last, so the row shows the most time left. Each counts from when written.
export function longestEta(candidates: readonly (HeatStated | null | undefined)[]): HeatStated | null {
  let best: HeatStated | null = null

  for (const item of candidates) {
    if (item != null && (best === null || item.at + item.minutes * 60_000 > best.at + best.minutes * 60_000)) {
      best = item
    }
  }

  return best
}

// Agent states the engine reports for one still at work.
export function isLiveAgent(status: string): boolean {
  return status === 'pending' || status === 'running' || status === 'waiting'
}

// An agent the engine still lists as running, but long past anything it said, is taken as finished or dead
// (8 December 2026, after the row counted one "1522:58 over the 60 min estimate"): over its own estimate by
// more than a countdown is kept (isStale), or, with no estimate, running for 12 hours.
export function isAgentStale(estimate: HeatAgentEta | undefined, startedAt: number, now: number): boolean {
  return estimate === undefined
    ? now - startedAt >= TASK_TTL
    : isStale({ minutes: estimate.minutes, startedAt: estimate.at }, now)
}

// The ids of the agents in the engine's list that are live by status but stale.
export function staleAgents(
  list: readonly AgentRow[],
  stated: Readonly<Record<string, HeatAgentEta>>,
  now: number,
): string[] {
  return list.filter(agent => isLiveAgent(agent.status) && isAgentStale(stated[agent.id], agent.startTime, now)).map(agent => agent.id)
}

// The cache line: warm while work runs, then a countdown to cold, warning colour in the last minute.
export function cacheLabel(
  isActive: boolean,
  last: HeatCache | null,
  now: number,
): { text: string; isWarning: boolean } | null {
  // Work running keeps the cache warm, whether or not a request has been seen yet (a reload mid-turn).
  if (isActive) {
    return { text: 'Cache warm', isWarning: false }
  }

  if (last === null) {
    return null
  }

  const left = Math.ceil((last.at + last.ttlMinutes * 60_000 - now) / 1000)

  return left > 0
    ? { text: `Cache cold in ${clockText(left)}`, isWarning: left <= 60 }
    : { text: 'Cache cold', isWarning: false }
}

// How long a reply's cache lasts, in minutes, from the usage it reported: a write's own lifetime, else the
// last write's (`previous`), else the constant; null where it neither read nor wrote.
export function cacheTtl(
  usage: {
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
    ephemeral_5m_input_tokens?: number
    ephemeral_1h_input_tokens?: number
  },
  previous: number | null = null,
): number | null {
  if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) {
    return 60
  }

  if ((usage.ephemeral_5m_input_tokens ?? 0) > 0) {
    return 5
  }

  return (usage.cache_creation_input_tokens ?? 0) > 0 || (usage.cache_read_input_tokens ?? 0) > 0
    ? (previous ?? CACHE_TTL_MINUTES)
    : null
}

export function prLabel(number: number | null): string | null {
  return number === null || !Number.isInteger(number) || number <= 0 ? null : `PR #${number}`
}

// The number of the pull request of the session's branch, from the GitHub CLI; null where there is none.
export function parsePr(stdout: string): number | null {
  const number = Number.parseInt(stdout.trim(), 10)

  return Number.isInteger(number) && number > 0 ? number : null
}

async function readPr($: EngineInterface): Promise<void> {
  const found = await $.process
    .run(['gh', 'pr', 'view', '--json', 'number', '--jq', '.number'], { timeoutMs: 15_000 })
    .then(result => (result.exitCode === 0 ? parsePr(result.stdout) : null))
    .catch(() => null)

  await update($, pullRequest, () => found)
}

export function compactionLabel(count: number): string | null {
  return count <= 0 ? null : `Compacted ${count} ${count === 1 ? 'time' : 'times'}`
}

export function waitingLabel(kind: HeatWait['kind'], since: number, now: number): string {
  const minutes = Math.max(1, Math.floor((now - since) / 60_000))

  return `Waiting on you: a ${kind} is open, ${minutes} min`
}

// A notification is worth sending only once the work has run for 30 seconds.
export function worthNotifying(since: number | null, now: number): boolean {
  return since !== null && now - since >= NOTIFY_FLOOR
}

export function doneText(name: string, estimate: HeatEta | null, now: number): string {
  if (estimate === null) {
    return `${name}: done`
  }

  const actual = Math.max(0, Math.round(((estimate.endedAt ?? now) - estimate.startedAt) / 60_000))

  return `${name}: done, estimate ${estimate.minutes}, actual ${actual}`
}

// Whether a permission verdict may put the call to the person: an ask a person can answer, which in auto
// mode means one a hook made (the classifier settles the engine's own). The mode is null until known.
export function isPersonAsked(
  decision: string,
  approver: string | undefined,
  askedBy: string | undefined,
  permissionMode: string | null,
): boolean {
  return decision === 'ask' && approver === 'person' && (askedBy !== undefined || permissionMode !== 'auto')
}

// The context shrank the way a compaction shrinks it: from at least COMPACT_FLOOR to under half.
export const COMPACT_FLOOR = 50_000

export function isCompaction(before: number, after: number): boolean {
  return before >= COMPACT_FLOOR && after < before / 2
}

// The wait the row shows: a question at once; a permission once it has been open for ASK_GRACE, so an ask
// the classifier settles in a moment never shows.
export function shownWait(list: readonly HeatWait[], now: number): HeatWait | null {
  return list.find(wait => wait.kind === 'question' || now - wait.since >= ASK_GRACE) ?? null
}

export function waitingText(name: string): string {
  return `${name}: waiting on you`
}

// How far to move a countdown's start after a gap, so time asleep or closed is not counted.
// Always 0 with sleepFix off.
export function pausedFor(last: number, now: number, isOn = true): number {
  return isOn && last > 0 && now - last > PAUSE ? now - last - 1000 : 0
}

function needsClock(): boolean {
  return F.countdown || F.cacheTimer || F.waitingOnYou || F.agentList
}

// A countdown this far over is left from a sleep or restart the mod did not see (an older build, a lost
// tick): more than 4 hours over, or 3 times its estimate over, whichever is larger.
export function isStale(estimate: HeatEta, now: number): boolean {
  const over = now - estimate.startedAt - estimate.minutes * 60_000

  return over > Math.max(STALE_HOURS * 3_600_000, 3 * estimate.minutes * 60_000)
}

async function dropStale($: EngineInterface, now: number): Promise<void> {
  const running = await read($, eta)

  if (running !== null && isStale(running, now)) {
    await update($, eta, () => null)
  }

  const stated = await read($, latest)

  if (stated !== null && isStale({ minutes: stated.minutes, startedAt: stated.at }, now)) {
    await update($, latest, () => null)
  }
}

// Running work moved forward by a gap, so time asleep or closed is not counted.
export function shifted(item: HeatWork, paused: number): HeatWork {
  return { ...item, startedAt: item.startedAt + paused }
}

async function tick($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const paused = pausedFor(await read($, clock), now, F.sleepFix)
  const running = await read($, eta)

  if (paused > 0 && running !== null && running.endedAt === undefined) {
    const moved: HeatEta = { ...running, startedAt: running.startedAt + paused }
    await update($, eta, () => moved)
  }

  const stated = await read($, latest)

  if (paused > 0 && stated !== null) {
    const moved: HeatStated = { ...stated, at: stated.at + paused }
    await update($, latest, () => moved)
  }

  if (paused > 0 && (await read($, work)).length > 0) {
    await update($, work, list =>
      (list ?? []).map(item => shifted(item, paused)),
    )
  }

  if (paused > 0) {
    for (const [id, item] of remembered) {
      remembered.set(id, shifted(item, paused))
    }
  }

  // Each agent's own figure is moved forward too, so a sleep neither makes it stale nor loses it the countdown.
  if (paused > 0 && Object.keys(await read($, agentEtas)).length > 0) {
    await update($, agentEtas, all =>
      Object.fromEntries(Object.entries(all ?? {}).map(([id, item]) => [id, { ...item, at: item.at + paused }])),
    )
  }

  await dropStale($, now)
  await update($, clock, () => now)

  // A dead agent raises no event of its own: once a minute while agents are counted, the list is looked at
  // again, so one that has gone stale drops out and the work can settle.
  if (now - lastAgentLook >= AGENT_LOOK && (await read($, agents)) > 0) {
    lastAgentLook = now
    await countAgents($).catch(() => undefined)
    await settle($).catch(() => undefined)
  }
}

// How often the tick looks at the agent list again while agents are counted.
const AGENT_LOOK = 60 * 1000
let lastAgentLook = 0

function startTimer($: EngineInterface): void {
  if (timer === null && needsClock()) {
    timer = $.clock.every(1000, () => {
      void tick($).catch(() => undefined)
    })
  }
}

// The main session's assistant wrote an "Estimate: N minutes" line: it is now the row's countdown, counted
// from now, replacing any earlier one. Only the main loop's own reply text gets here: never an agent's, never
// a hook's note or a prompt.
async function startEta($: EngineInterface, minutes: number): Promise<void> {
  const startedAt = await $.clock.now()
  await update($, clock, () => startedAt)
  // A figure restated while work runs (an answer about time) covers that work too, so the done notification
  // keeps it until the work ends.
  const covers = (await read($, work)).map(item => item.id)
  const started: HeatEta = { minutes, startedAt, turn: mainTurn ?? undefined, ...(covers.length > 0 ? { covers } : {}) }
  await update($, eta, () => started)
  await update($, latest, () => ({ minutes, at: startedAt }))
  startTimer($)
}

// The main loop started an agent or a background command; with no estimate stated, the row counts from here.
async function noteLaunch($: EngineInterface, id: string, kind: string): Promise<void> {
  // One woken again under its own id keeps its first start.
  const before = remembered.get(id)

  if (before !== undefined) {
    await update($, work, list => [...(list ?? []).filter(other => other.id !== id), before])

    return
  }

  const now = await $.clock.now()
  const known = (await read($, work)).find(item => item.id === id)
  const item: HeatWork = { id, kind, startedAt: known?.startedAt ?? now }
  await update($, work, list => [...(list ?? []).filter(other => other.id !== id), item])
  remembered.set(id, item)
}

async function dropWork($: EngineInterface, ids: readonly string[]): Promise<void> {
  if ((await read($, work)).some(item => ids.includes(item.id))) {
    await update($, work, list => (list ?? []).filter(item => !ids.includes(item.id)))
  }
}

// The session's name in a notification: its repo's folder. (The session title came from a classic hook,
// which a plugin above this one passes on past it.)
async function sessionTitle($: EngineInterface): Promise<string> {
  const cwd = await $.session.cwd()

  return cwd.split('/').filter(part => part !== '').pop() ?? 'Claude'
}

async function notify($: EngineInterface, text: string): Promise<void> {
  await $.ui.notify(text).catch(() => undefined)
}

// The work ends when the main turn is over and no agent or background task is still running:
// the countdown clears and, for work of 30 seconds or more, the done notification goes out.
async function settle($: EngineInterface): Promise<void> {
  const held = F.backgroundTasks ? (await read($, tasks)).length : 0

  if (isMainRunning || held > 0 || (await read($, agents)) > 0) {
    return
  }

  // An agent just started may not be in the engine's list yet: it is not taken as ended before LIST_GRACE.
  const at = await $.clock.now()

  const young = (await read($, work)).filter(item => item.kind === 'agent' && at - item.startedAt < LIST_GRACE)

  if (young.length > 0) {
    // Looked at again once the grace is over, in case no later turn ends to do it; one look at a time.
    if (!isRecheckDue) {
      isRecheckDue = true
      const wait = Math.max(...young.map(item => item.startedAt + LIST_GRACE - at)) + 1000
      $.clock.after(wait, () => {
        isRecheckDue = false
        void countAgents($)
          .then(() => settle($))
          .catch(() => undefined)
      })
    }

    return
  }

  const running = await read($, eta)
  const since = await read($, busySince)

  if (since !== null) {
    await update($, busySince, () => null)

    if (F.notifications) {
      const now = await $.clock.now()

      if (worthNotifying(since, now)) {
        await notify($, doneText(await sessionTitle($), running, now))
      }
    }
  }

  if (running !== null) {
    await update($, eta, () => null)
  }

  // Nothing runs: the next piece of work starts with no estimate until one is stated.
  if ((await read($, latest)) !== null) {
    await update($, latest, () => null)
  }

  if ((await read($, work)).length > 0) {
    await update($, work, () => [])
  }

  // An idle agent may be woken later and keeps its estimate; one started over 12 hours ago is forgotten.
  const now = await $.clock.now()

  for (const [id, item] of remembered) {
    if (now - item.startedAt >= TASK_TTL) {
      remembered.delete(id)
    }
  }
}

// Whether an estimate is still counting: it has not stopped, and either its turn is still running or one of
// the agents and background commands its own turn started (`covers`) is among those running (`live`).
export function isEtaLive(estimate: HeatEta | null, isTurnRunning: boolean, live: readonly string[]): boolean {
  return (
    estimate !== null &&
    estimate.endedAt === undefined &&
    (isTurnRunning || (estimate.covers ?? []).some(id => live.includes(id)))
  )
}

// The running estimate's turn started an agent or a background command: the estimate covers that work too.
async function coverLaunch($: EngineInterface, id: string): Promise<void> {
  const running = await read($, eta)

  if (
    running !== null &&
    running.endedAt === undefined &&
    running.turn !== undefined &&
    running.turn === mainTurn &&
    !(running.covers ?? []).includes(id)
  ) {
    await update($, eta, () => ({ ...running, covers: [...(running.covers ?? []), id] }))
  }
}

// The ids of the agents and held background commands running now.
async function liveIds($: EngineInterface): Promise<string[]> {
  const list = await freshList($).catch(() => [])
  const running = list.filter(agent => isLiveAgent(agent.status))
  const held = F.backgroundTasks ? await read($, tasks) : []

  return [...running.map(agent => agent.id), ...held.map(task => task.id)]
}

// The main turn ended: its estimate's clock stops unless work its own turn started is still running. Each
// agent and command it left running keeps its own estimate and start time (`work`), whatever turns follow.
async function endMainTurn($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const running = await read($, eta)

  if (running !== null && running.endedAt === undefined && !isEtaLive(running, false, await liveIds($))) {
    const stopped = stopEta(running, now)
    await update($, eta, () => stopped)
  }
}

// A new main turn: an estimate from an earlier turn is kept (for the done notification) while work its turn
// started runs, or when this turn only reports that some of it ended. The row shows it as the main turn's
// countdown only in its own turn; running work keeps its own estimate in `work`.
async function startMainTurn($: EngineInterface, isNotification: boolean): Promise<void> {
  const earlier = await read($, eta)
  const isKept = earlier !== null && (isNotification || isEtaLive(earlier, false, await liveIds($)))

  if (earlier !== null && !isKept) {
    await update($, eta, () => null)
  }
}

// The ids of background tasks a notification says have ended.
export function endedTasks(text: string): string[] {
  const ended: string[] = []
  const blocks = text.split('<task-notification>').slice(1)

  for (const block of blocks) {
    const id = /<task-id>([^<]+)<\/task-id>/.exec(block)?.[1]
    const status = /<status>([^<]+)<\/status>/.exec(block)?.[1]

    if (id !== undefined && status !== undefined && status !== 'running' && status !== 'pending') {
      ended.push(id.trim())
    }
  }

  return ended
}

// The kinds of the background tasks still held, the stale ones dropped.
export function liveKinds(held: readonly HeatTask[], now: number): string[] {
  return held.filter(task => now - task.at < TASK_TTL).map(task => task.kind)
}

async function addTask($: EngineInterface, id: string, kind: string): Promise<void> {
  const at = await $.clock.now()
  await update($, tasks, held => [...(held ?? []).filter(task => task.id !== id), { id, kind, at }])
}

async function dropTasks($: EngineInterface, ids: readonly string[]): Promise<void> {
  const held = await read($, tasks)

  if (held.some(task => ids.includes(task.id))) {
    await update($, tasks, now => (now ?? []).filter(task => !ids.includes(task.id)))
  }

  // Agents leave `work` by the engine's list only, so a notice that races the list cannot strip an estimate.
  const commands = (await read($, work)).filter(item => item.kind !== 'agent' && ids.includes(item.id)).map(item => item.id)
  await dropWork($, commands)
}

// Drops tasks nothing has reported on for a long time, so a lost notice cannot leave the row on Working for good.
async function pruneTasks($: EngineInterface): Promise<void> {
  const held = await read($, tasks)
  const now = await $.clock.now()

  if (liveKinds(held, now).length !== held.length) {
    await update($, tasks, list => (list ?? []).filter(task => now - task.at < TASK_TTL))
  }

  const kept = new Set((await read($, tasks)).map(task => task.id))
  const gone = (await read($, work)).filter(item => item.kind !== 'agent' && !kept.has(item.id)).map(item => item.id)
  await dropWork($, gone)
}

// The agents in `work` follow the engine's list: an ended one drops (one just started is given LIST_GRACE to
// appear), and a running one the mod did not see start (a reload, a spawn above it) is added with its start
// time (`startOf`). Pure, so the write can apply it to the list as it stands then, not to an earlier read.
export function syncedWork(
  known: readonly HeatWork[],
  list: readonly AgentRow[],
  now: number,
  startOf: (agent: AgentRow) => number = agent => agent.startTime,
): HeatWork[] {
  const byId = new Map(list.map(agent => [agent.id, agent]))
  const isLive = (status: string) => !ENDED_AGENT.includes(status)
  const kept = known.filter(item => {
    if (item.kind !== 'agent') {
      return true
    }

    const agent = byId.get(item.id)

    return agent === undefined ? now - item.startedAt < LIST_GRACE : isLive(agent.status)
  })
  const ids = new Set(kept.map(item => item.id))
  const added: HeatWork[] = list
    .filter(agent => isLive(agent.status) && !ids.has(agent.id) && agent.parentId === undefined)
    .map(agent => ({ id: agent.id, kind: 'agent', startedAt: startOf(agent) }))

  return added.length === 0 && kept.length === known.length ? [...known] : [...kept, ...added]
}

async function syncWork(
  $: EngineInterface,
  list: readonly AgentRow[],
): Promise<void> {
  const now = await $.clock.now()
  // One the mod already knew (gone idle and woken, or listed late) keeps its first start.
  const startOf = (agent: AgentRow) => remembered.get(agent.id)?.startedAt ?? agent.startTime
  const known = await read($, work)

  const ids = (items: readonly HeatWork[]) => items.map(item => item.id).join(' ')

  if (ids(syncedWork(known, list, now, startOf)) !== ids(known)) {
    await update($, work, all => syncedWork(all ?? [], list, now, startOf))
  }
}

// The engine's list with the stale agents taken out: they are not counted, listed or given a countdown.
async function freshList($: EngineInterface): Promise<Awaited<ReturnType<EngineInterface['agent']['list']>>> {
  const list = await $.agent.list()
  const stated = await read($, agentEtas)
  const now = await $.clock.now()
  const stale = new Set(staleAgents(list, stated, now))

  return list.filter(agent => !stale.has(agent.id))
}

async function countAgents($: EngineInterface): Promise<void> {
  const raw = await $.agent.list()
  const stated = await read($, agentEtas)
  const now = await $.clock.now()
  const stale = new Set(staleAgents(raw, stated, now))
  const list = raw.filter(agent => !stale.has(agent.id))
  const live = list.filter(agent => isLiveAgent(agent.status))

  if (live.length !== (await read($, agents))) {
    await update($, agents, () => live.length)
  }

  await syncWork($, list).catch(() => undefined)

  if (!F.agentList) {
    return
  }

  const rows: HeatAgent[] = live.map(agent => ({ id: agent.id, description: agent.description, startedAt: agent.startTime }))
  const known = await read($, crew)

  if (JSON.stringify(rows) !== JSON.stringify(known)) {
    await update($, crew, () => rows)
  }

  // A stale agent keeps its stated figure while the engine still lists it, so it stays judged by that figure
  // and does not come back as "no estimate given".
  const ids = new Set([...rows.map(row => row.id), ...stale])

  if (Object.keys(stated).some(id => !ids.has(id))) {
    await update($, agentEtas, all => Object.fromEntries(Object.entries(all ?? {}).filter(([id]) => ids.has(id))))
  }
}

async function noteAgentEstimate($: EngineInterface, agentId: string, minutes: number): Promise<void> {
  const stated = (await read($, agentEtas))[agentId]
  const at = await $.clock.now()

  // The same figure restated keeps its start, unless the old one had gone stale: the agent is working again.
  if (stated?.minutes !== minutes || isAgentStale(stated, at, at)) {
    await update($, agentEtas, all => ({ ...(all ?? {}), [agentId]: { minutes, at } }))
  }
}

async function setTokens($: EngineInterface, count: number | undefined): Promise<void> {
  if (count === undefined) {
    return
  }

  if (count !== (await read($, tokens))) {
    await update($, tokens, () => count)
  }

  if (F.handoffWarning) {
    $.ui.status(count >= LIMIT ? HANDOFF : undefined)
  }

  if (F.handoffNudge && nudgeDue(count, await read($, nudged))) {
    await update($, nudged, () => true)
    $.ui.toast(NUDGE_TEXT, { timeoutMs: 30_000 })
  }
}

// A headless session has no theme, so this rejects there; every caller catches it (an uncaught throw skipped
// the whole session start and printed a line).
async function setLook($: EngineInterface): Promise<void> {
  await $.theme.set({ backdrop: { scene: SCENE, glass: { blur: 2, opacity: 0.8 } } })
}

async function addCommand($: EngineInterface): Promise<void> {
  await $.command.register({
    name: 'handoff',
    description: 'Update the handoff document for this workstream, then open a new session',
  })
}

async function startWaiting(
  $: EngineInterface,
  kind: HeatWait['kind'],
  id: string,
  loop: string | undefined,
  tool: string,
  isSurelyPerson = true,
): Promise<void> {
  const now = await $.clock.now()
  const open: HeatWait = { kind, since: now, id, loop: loop ?? null, tool }
  await update($, waits, list => [...(list ?? []).filter(wait => wait.id !== id), open])

  // A notification goes out at once, and only for an ask known to reach a person: with the mode unknown an
  // ask may be auto mode's classifier's, and a later check cannot tell an approved call that runs on from
  // an open prompt.
  if (isSurelyPerson && F.notifications && worthNotifying(await read($, busySince), now)) {
    await notify($, waitingText(await sessionTitle($)))
  }
}

type WaitMatch = { id?: string; loop?: string | null; kind?: HeatWait['kind']; tools?: readonly string[] }

// Ends the waits on that call, or in that loop, or (neither given) every wait; `kind` narrows to one kind,
// `tools` to asks about those tools.
export function isEnded(wait: HeatWait, match: WaitMatch): boolean {
  return (
    (match.id === undefined || wait.id === match.id) &&
    (match.loop === undefined || wait.loop === match.loop) &&
    (match.kind === undefined || wait.kind === match.kind) &&
    (match.tools === undefined || (wait.tool !== undefined && match.tools.includes(wait.tool)))
  )
}

async function endWaiting($: EngineInterface, match: WaitMatch): Promise<void> {
  const open = await read($, waits)

  if (open.some(wait => isEnded(wait, match))) {
    await update($, waits, list => (list ?? []).filter(wait => !isEnded(wait, match)))
  }
}

async function noteCache($: EngineInterface, at: number, ttlMinutes: number | null): Promise<void> {
  if (ttlMinutes !== null) {
    const last: HeatCache = { at, ttlMinutes }
    await update($, cache, () => last)
  }
}

export const register: Register = (on, options) => {
  F = features(options)
  const isWatchingWaits = F.waitingOnYou || F.notifications

  on('session.start', async ($, e, next) => {
    // Coming back after the app was closed: the turn and its background commands ended with it.
    if (pausedFor(await read($, clock), await $.clock.now(), F.sleepFix) > 0) {
      await update($, tasks, () => [])
      await update($, eta, () => null)
      await update($, work, list => (list ?? []).filter(item => item.kind === 'agent'))
    }

    await dropStale($, await $.clock.now())

    // A new start: nothing from before it is still waiting on the person or running.
    await update($, waits, () => [])
    await update($, busySince, () => null)

    startTimer($)

    if (F.backdrop) {
      await setLook($).catch(() => undefined)
    }

    if (F.handoffNudge) {
      await addCommand($).catch(() => undefined)
    }

    const usage = await $.session.usage().catch(() => null)
    await setTokens($, usage?.context.tokens).catch(() => undefined)
    await countAgents($).catch(() => undefined)

    // A start with nothing left running: no earlier estimate is carried into the next piece of work. One that
    // agents still run under keeps counting.
    if ((await read($, agents)) === 0 && (await read($, tasks)).length === 0 && (await read($, latest)) !== null) {
      await update($, latest, () => null)
    }

    if (F.prNumber) {
      await readPr($).catch(() => undefined)
    }

    return next(e)
  })

  on('session.attach', async ($, e, next) => {
    const result = await next(e)

    if (F.backdrop) {
      await setLook($).catch(() => undefined)
    }

    return result
  })

  on('session.measure', async ($, e, next) => {
    // A hot reload stops the old timer and raises no session.start: start it again here and at each turn.
    startTimer($)

    // A compaction, read from the context shrinking: the compact event is passed on past this mod by
    // cc-plugin-sec-default, and each skip printed a line into the session.
    if (F.compactionCount && e.context.tokens !== undefined && isCompaction(await read($, tokens), e.context.tokens)) {
      await update($, compactions, count => (count ?? 0) + 1).catch(() => undefined)
    }

    await setTokens($, e.context.tokens)

    // A turn ended: where no request was seen yet (a reload mid-session), start the cache line from now.
    if (F.cacheTimer && e.changed.includes('context') && (await read($, cache)) === null) {
      const at = await $.clock.now()
      await noteCache($, at, CACHE_TTL_MINUTES).catch(() => undefined)
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // A background task's notification: note which tasks ended, and add no estimate note to it.
    // The turn it starts settles the work when it completes.
    if (e.origin?.kind === 'task-notification') {
      isNotificationNext = true

      if (F.backgroundTasks) {
        await dropTasks($, endedTasks(e.text)).catch(() => undefined)
      }

      return next(e)
    }

    isNotificationNext = false

    return F.estimateNote ? next({ ...e, context: [...(e.context ?? []), ESTIMATE_RULE] }) : next(e)
  })

  if (F.backgroundTasks) {
    // Only the main loop's background work is held. An agent's own background command reports its end to
    // that agent, never to the main loop's prompt.submit, so it was held until the 12-hour cut-off; the agent
    // itself is counted as running while it waits on it.
    on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
      const ran = await next(e)
      const id = ran.deny === undefined ? (ran.result as { backgroundTaskId?: string } | undefined)?.backgroundTaskId : undefined

      if (id !== undefined && e.agentId === undefined) {
        await addTask($, id, 'shell').catch(() => undefined)
        await coverLaunch($, id).catch(() => undefined)
        await noteLaunch($, id, 'shell').catch(() => undefined)
      }

      return ran
    })

    on('tool.call', { tool: 'Workflow' }, async ($, e, next) => {
      const ran = await next(e)
      const id = ran.deny === undefined ? (ran.result as { taskId?: string } | undefined)?.taskId : undefined

      if (id !== undefined && e.agentId === undefined) {
        await addTask($, id, 'workflow').catch(() => undefined)
        await coverLaunch($, id).catch(() => undefined)
        await noteLaunch($, id, 'workflow').catch(() => undefined)
      }

      return ran
    })

    on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
      const ran = await next(e)
      const id = ran.deny === undefined ? (ran.result as { task_id?: string } | undefined)?.task_id : undefined

      if (id !== undefined) {
        await dropTasks($, [id]).catch(() => undefined)
      }

      return ran
    })
  }

  if (isWatchingWaits) {
    // A question put to the person is open for as long as its call is.
    on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
      await startWaiting($, 'question', e.tool_use_id, e.agentId, e.tool).catch(() => undefined)

      try {
        return await next(e)
      } finally {
        await endWaiting($, { id: e.tool_use_id }).catch(() => undefined)
      }
    })

    // An ask a person can answer may open a permission prompt; it shows only after ASK_GRACE. In auto mode
    // the classifier settles the engine's own asks, so only an ask a hook made counts there. No classic.* hook
    // is used: cc-plugin-sec-default runs above this mod and passes those events on past it, so they never
    // arrive here; the mode is read from each agent.spawn instead.
    on('tool.check', async ($, e, next) => {
      const verdict = await next(e)

      if (
        isPersonAsked(verdict.decision, e.approver, verdict.plugin, mode) &&
        e.tool_use_id !== undefined &&
        e.op === undefined &&
        e.tool !== 'AskUserQuestion'
      ) {
        const isSurelyPerson = verdict.plugin !== undefined || (mode !== null && mode !== 'auto')
        await startWaiting($, 'permission', e.tool_use_id, e.agentId, e.tool, isSurelyPerson).catch(() => undefined)
      }

      return verdict
    })

    // The call is over, run, refused or failed: whatever it waited on has ended.
    on('tool.call', async ($, e, next) => {
      try {
        return await next(e)
      } finally {
        await endWaiting($, { id: e.tool_use_id }).catch(() => undefined)
      }
    })
  }

  if (F.handoffNudge) {
    on('command.run', { command: 'handoff' }, async ($, e, next) => {
      // A command.run hook cannot submit a prompt itself (the turn would wait on it), so a timer does it.
      $.clock.after(0, () => {
        void $.prompt.submit({ text: HANDOFF_PROMPT, asUser: true }).catch(() => undefined)
      })

      return { text: 'Asking Claude to update the handoff.' }
    })
  }


  on('turn.start', async ($, e, next) => {
    startTimer($)

    if (e.agentId === undefined) {
      isMainRunning = true
      mainTurn = e.turnId
      const isNotification = isNotificationNext
      isNotificationNext = false
      await startMainTurn($, isNotification).catch(() => undefined)

      if ((await read($, busySince)) === null) {
        const now = await $.clock.now()
        await update($, busySince, () => now)
      }
    }

    const result = await next(e)
    await countAgents($).catch(() => undefined)

    return result
  })

  on('turn.step', async function* ($, e, next) {
    const sentAt = await $.clock.now()

    // A new request in a loop means the tools of its last step have all finished.
    if (isWatchingWaits) {
      await endWaiting($, { loop: e.agentId ?? null }).catch(() => undefined)
    }

    // The request is on its way: the main loop's cache counts from now, its lifetime set when it answers.
    if (e.agentId === undefined && F.cacheTimer && (await read($, cache)) === null) {
      await noteCache($, sentAt, CACHE_TTL_MINUTES).catch(() => undefined)
    }

    const isMain = e.agentId === undefined
    const isCounting = isMain && (F.countdown || F.notifications)
    // The main reply's text so far, and how many estimates in it have been taken up.
    let written = ''
    let block = -1
    let taken = 0
    const takeNew = async (text: string) => {
      const found = parseEstimates(text)

      if (found.length > taken) {
        taken = found.length
        await startEta($, found.at(-1)!).catch(() => undefined)
      }
    }

    // An estimate is taken up as soon as a tool call follows it in the stream, before that call is passed on
    // and run: an agent the same reply starts then already runs under it, and the clock counts from when the
    // line was written, not from the end of a long reply.
    const stream = next(e)
    let item = await stream.next()

    // A step closed early (the person stops it) closes the stream beneath too, as `yield*` did.
    try {
      while (item.done !== true) {
        const chunk = item.value

        if (isCounting && chunk.kind === 'text') {
          // Each text block on its own line, so "Estimate: 60 minutes" and the next block never run together.
          written += (chunk.index !== block && written !== '' ? '\n' : '') + chunk.text
          block = chunk.index
        } else if (isCounting && chunk.kind === 'tool') {
          await takeNew(written)
        }

        yield chunk
        item = await stream.next()
      }
    } finally {
      if (item.done !== true) {
        await stream.return?.(undefined as never)
      }
    }

    const result = item.value
    const minutes = parseEstimate(result.answer)

    if (isMain) {
      if (isCounting) {
        await takeNew(written === '' ? result.answer : written)
      }

      if (F.cacheTimer && result.usage !== null) {
        await noteCache($, sentAt, cacheTtl(result.usage, (await read($, cache))?.ttlMinutes ?? null)).catch(() => undefined)
      }
    } else if (minutes !== null && F.agentList) {
      await noteAgentEstimate($, e.agentId, minutes).catch(() => undefined)
    }

    return result
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      isMainRunning = false
    }

    // A loop whose turn is over (answered, stopped or failed) waits on nobody.
    if (isWatchingWaits) {
      await endWaiting($, { loop: e.agentId ?? null }).catch(() => undefined)
    }

    const result = await next(e)
    await countAgents($).catch(() => undefined)

    if (F.backgroundTasks) {
      await pruneTasks($).catch(() => undefined)
    }

    if (e.agentId === undefined) {
      await endMainTurn($).catch(() => undefined)
    }

    await settle($).catch(() => undefined)

    if (F.prNumber && e.agentId === undefined) {
      await readPr($).catch(() => undefined)
    }

    return result
  })

  on('agent.spawn', async ($, e, next) => {
    // The main loop's mode; an agent's own spawns may carry a mode of its own.
    if (e.parentAgentId === undefined) {
      mode = e.permissionMode ?? mode
    }

    // An agent starting means the Agent call that starts it was allowed: that loop's Agent asks are no longer
    // open, though the call itself runs on for as long as the agent does. Asks on other tools stay.
    if (isWatchingWaits) {
      await endWaiting($, { loop: e.parentAgentId ?? null, kind: 'permission', tools: AGENT_TOOLS }).catch(() => undefined)
    }

    // Each agent is asked to state its own estimate, which its line in the agent list counts down from.
    const result = await next(F.agentList ? { ...e, prompt: `${e.prompt}\n\n${AGENT_ESTIMATE_RULE}` } : e)

    // An agent the main loop starts is part of the work its estimate covers, and keeps that estimate.
    if (e.parentAgentId === undefined && result.agentId !== undefined) {
      await coverLaunch($, result.agentId).catch(() => undefined)

      // A workflow's agents are the workflow's work, which carries its own estimate.
      if (e.workflow === undefined) {
        await noteLaunch($, result.agentId, 'agent').catch(() => undefined)
      }
    }

    await countAgents($).catch(() => undefined)

    return result
  })

  if (F.backdrop) {
    on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
      if (e.props.scene !== SCENE || (e.surface !== 'desktop' && e.surface !== 'mobile')) {
        return next(e)
      }

      const count = await read($, tokens)
      const { Svg } = $.ui.resolve(e)

      return (
        <Svg
          source={scene(count, F.handoffWarning, F.redPastLimit)}
          alt={`Context ${Math.round(count / 1000)}k of ${LIMIT_K}`}
          isInteractive
        />
      )
    })
  }

  if (hasRow(F)) {
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      if (e.props.hasSurvey) {
        return next(e)
      }

      const running = await read($, agents)
      const count = await read($, tokens)
      const kinds = F.backgroundTasks ? (await read($, tasks)).map(task => task.kind) : []
      const isWorking = workLabel(e.props.isWorking, running, kinds) !== null
      const pending = F.waitingOnYou ? await read($, waits) : []
      const estimate = F.countdown ? await read($, eta) : null
      const last = F.cacheTimer ? await read($, cache) : null
      const compacted = F.compactionCount ? compactionLabel(await read($, compactions)) : null
      const prText = F.prNumber ? prLabel(await read($, pullRequest)) : null
      const isListOpen = F.agentList && running > 0 ? await read($, listOpen) : false
      const team = isListOpen ? await read($, crew) : []
      const agentsStated = isListOpen ? await read($, agentEtas) : {}
      // The main turn has ended and only agents or background commands are left.
      const isBackground = isWorking && !e.props.isWorking
      // While anything runs, the countdown is the figure with the most time left: the latest estimate the main
      // session stated (whatever turn it came from) or a running agent's own; none stated, no countdown.
      const mainStated = F.countdown && isWorking ? await read($, latest) : null
      const isAgentCounted = F.countdown && F.agentList && running > 0
      const allStated = isAgentCounted ? await read($, agentEtas) : {}
      const agentStated = isAgentCounted ? (await read($, crew)).map(agent => allStated[agent.id]) : []
      const stated = F.countdown && isWorking ? longestEta([mainStated, ...agentStated]) : null
      // With no estimate stated, background work says how long it has run, in words.
      const picked = stated === null && isBackground && F.workStatus && F.countdown ? pickWork(await read($, work)) : null
      const isTicking =
        stated !== null ||
        picked !== null ||
        pending.length > 0 ||
        (last !== null && !isWorking) ||
        team.length > 0
      // Read the clock only while something on the row counts, so an idle row is not redrawn every second.
      const now = isTicking ? await read($, clock) : 0
      const open = shownWait(pending, now)
      const isActive = isWorking && open === null
      // Once nothing runs, only a stopped estimate's result is left to show ("estimate 10 min, took 7:12").
      const countdown =
        isWorking || estimate === null || estimate.endedAt === undefined
          ? null
          : etaLabel(estimate.minutes, estimate.startedAt, now, estimate.endedAt)
      const pickedText = stated !== null ? statedText(stated, now) : picked === null ? null : workText(picked, now)
      const head = workHead(isBackground)
      const cached = cacheLabel(isActive, last, now)
      const isLimit = F.handoffWarning && count >= LIMIT
      const table = $.ui.resolve(e)
      const { Box, Button, Text } = table
      // A surface without Progress (the test kit's, an older build) shows the words alone.
      const busy = (label: string) =>
        (table.Progress as unknown) === undefined ? <Text>{label}</Text> : <table.Progress label={label} />
      const toggle = () => update($, listOpen, isOpen => !(isOpen ?? false))

      let status = null

      if (open !== null) {
        status = (
          <Text color="warning" bold>
            {waitingLabel(open.kind, open.since, now)}
          </Text>
        )
      } else if (F.workStatus && F.agentList && running > 0) {
        const others = workParts(e.props.isWorking, 0, kinds)

        status = (
          <Box flexDirection="row" gap={1}>
            {busy(others.length === 0 ? `${head}:` : `${head}: ${others.join(', ')},`)}
            <Button key="agents" plain onPress={toggle}>
              {`${agentWords(running)} ${isListOpen ? '▾' : '▸'}`}
            </Button>
          </Box>
        )
      } else if (F.workStatus) {
        const label = workLabel(e.props.isWorking, running, kinds, isBackground)
        status = label === null ? <Text dimColor>Idle: nothing running</Text> : busy(label)
      }

      const blocks = !F.dots ? null : 'Svg' in table ? (
        <table.Svg source={strip(count, F.redPastLimit)} alt={figure(count, F.handoffWarning)} />
      ) : (
        <Text dimColor>{'●'.repeat(Math.floor(stripLit(count) / 10)) + '○'.repeat(24 - Math.floor(stripLit(count) / 10))}</Text>
      )

      const icon = (source: string, alt: string) =>
        'Svg' in table ? <table.Svg source={source} alt={alt} width={12} height={12} /> : null
      const meta =
        cached === null && compacted === null && prText === null ? null : (
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Box flexDirection="row" gap={2}>
            {cached === null ? null : (
              <Box flexDirection="row" gap={1}>
                {icon(CACHE_ICON, 'Cache')}
                <Text color={cached.isWarning ? 'warning' : undefined} dimColor={!cached.isWarning}>
                  {cached.text}
                </Text>
              </Box>
            )}
            {compacted === null ? null : (
              <Box flexDirection="row" gap={1}>
                {icon(COMPACT_ICON, 'Compactions')}
                <Text dimColor>{compacted}</Text>
              </Box>
            )}
            </Box>
            {prText === null ? null : <Text dimColor>{prText}</Text>}
          </Box>
        )
      // The band shows `maxRows` rows whole and scrolls a taller tree. Where the own line would not fit,
      // its words join the head line instead, so they are never out of view.
      const isMetaInHead = meta !== null && rowsOf(blocks !== null, true, team.length) > e.props.maxRows

      return (
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between">
            <Box flexDirection="row" gap={2}>
              {status}
              {pickedText === null ? null : (
                <Text color={pickedText.isOver ? 'warning' : undefined}>{`· ${pickedText.text}`}</Text>
              )}
              {countdown === null ? null : (
                <Text color={countdown.isOver ? 'warning' : undefined} dimColor={countdown.isEnded}>
                  {countdown.text}
                </Text>
              )}
            </Box>
            <Box flexDirection="row" gap={2}>
              {isMetaInHead ? meta : null}
              {F.contextFigure ? (
                <Text color={isLimit ? 'warning' : undefined} dimColor={!isLimit}>
                  {figure(count, F.handoffWarning)}
                </Text>
              ) : null}
            </Box>
          </Box>
          {blocks}
          {isMetaInHead ? null : meta}
          {team.length === 0 ? null : (
            <Box flexDirection="column" paddingLeft={2}>
              {team.map(agent => {
                const line = agentLabel(agentsStated[agent.id], agent.startedAt, now)

                return (
                  <Box key={agent.id} flexDirection="row" gap={2}>
                    <Text>{agent.description}</Text>
                    <Text color={line.isOver ? 'warning' : undefined} dimColor={!line.isOver}>
                      {line.text}
                    </Text>
                  </Box>
                )
              })}
            </Box>
          )}
        </Box>
      )
    })
  }
}
