import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  ASK_GRACE,
  agentLabel,
  isEtaLive,
  AGENT_ESTIMATE_RULE,
  ESTIMATE_RULE,
  parseEstimates,
  statedText,
  pickWork,
  syncedWork,
  workText,
  shownWait,
  blocksLit,
  cacheLabel,
  cacheTtl,
  compactionLabel,
  parsePr,
  prLabel,
  doneText,
  endedTasks,
  etaLabel,
  FEATURES,
  features,
  figure,
  hasRow,
  heat,
  isCompaction,
  isEnded,
  isStale,
  isAgentStale,
  longestEta,
  staleAgents,
  isPersonAsked,
  liveKinds,
  nudgeDue,
  overrun,
  parseEstimate,
  pausedFor,
  register,
  rowsOf,
  scene,
  stopEta,
  strip,
  stripLit,
  waitingLabel,
  waitingText,
  workLabel,
  worthNotifying,
} from './register'

const BAND = {
  plugin: 'context-heat',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const BACKDROP = {
  plugin: 'context-heat',
  component: 'Backdrop',
  requestId: 'backdrop',
  surface: 'desktop',
  props: { scene: 'heat-blocks', plugin: 'context-heat', glass: false },
} as const

const SUMMARY = [{ role: 'user', text: 'summary', toolUses: [] }] as never

const ALL_OFF = Object.fromEntries(Object.keys(FEATURES).map(name => [name, false]))

// The engine beneath the mod, answered from memory, with what the mod asked of it.
function world(on: On, agents: readonly unknown[] = [], isSpawnAnswered = true) {
  const seen = { commands: [] as string[], toasts: [] as string[], statuses: 0, notes: [] as string[], contexts: [] as string[][] }
  // chunks: what the model streams before the step ends (text and tool chunks), for tests that need it.
  // isClosed: the engine's stream for the last step was closed before it finished.
  const reply: { answer: string; usage: unknown; chunks: unknown[]; isClosed: boolean } = { answer: '', usage: null, chunks: [], isClosed: false }
  const clock = mock.clock(on, { now: 1_000_000 })

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => e as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 0 }, rateLimits: [] } }) as never)
  on('session.cwd', () => ({ value: '/Users/someone/Code/repo' }))
  on('agent.list', () => ({ value: agents }) as never)
  on('command.register', (_, e) => {
    seen.commands.push(e.name)

    return { value: { command: e.name } }
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.status', () => {
    seen.statuses += 1

    return { value: undefined }
  })
  on('ui.notify', (_, e) => {
    seen.notes.push(e.text)

    return { value: { isSent: true, channel: 'terminal' } } as never
  })
  on('prompt.submit', (_, e) => {
    seen.contexts.push([...(e.context ?? [])])

    return { text: e.text }
  })
  on('session.compact', () => ({ messages: SUMMARY }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* () {
    let isDone = false

    try {
      for (const chunk of reply.chunks) {
        yield chunk as never
      }

      isDone = true
    } finally {
      reply.isClosed = !isDone
    }

    return { turnId: 't', index: 0, answer: reply.answer, toolUses: [], stopReason: 'end_turn', usage: reply.usage } as never
  })

  if (isSpawnAnswered) {
    on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  }

  return { seen, clock, reply }
}

type World = ReturnType<typeof world>

async function start($: Engine): Promise<void> {
  await $.session.start({ cwd: '/Users/someone/Code/repo', surface: 'desktop', isInteractive: true })
}

async function measure($: Engine, tokens: number): Promise<void> {
  await $.session.measure({ context: { tokens }, rateLimits: [], changed: [] } as never)
}

// One model request of the main loop (or an agent's) that answers `answer`.
async function step($: Engine, w: World, answer: string, agentId?: string, usage: unknown = null): Promise<void> {
  w.reply.answer = answer
  w.reply.usage = usage
  w.reply.chunks = []

  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId })) {
    // read to the end
  }
}

function done(turnId: string, agentId?: string) {
  return { turnId, agentId, answer: '', durationMs: 0, isAborted: false, reason: 'answer' } as never
}

test('blocks stack evenly to 350k and stop at 10,368', () => {
  expect(blocksLit(0)).toBe(0)
  expect(blocksLit(33)).toBe(0)
  expect(blocksLit(34)).toBe(1)
  expect(blocksLit(175_000)).toBe(5184)
  expect(blocksLit(349_999)).toBe(10367)
  expect(blocksLit(350_000)).toBe(10368)
  expect(blocksLit(700_000)).toBe(10368)
})

test('the strip lights 240 dots evenly to 350k and names the figure', () => {
  expect(stripLit(70_000)).toBe(48)
  expect(stripLit(210_000)).toBe(144)
  expect(stripLit(349_999)).toBe(239)
  expect(stripLit(350_000)).toBe(240)
  expect(stripLit(360_000)).toBe(240)
  expect(figure(210_000)).toBe('210k of 350k')
  expect(figure(360_000)).toBe('360k: write the handoff')
  expect(strip(210_000).split('<circle').length - 1).toBe(240)
  expect(strip(210_000).split('opacity=".25"').length - 1).toBe(96)
})

test('past 350k the red deepens until 400k', () => {
  expect(overrun(350_000)).toBe(0)
  expect(overrun(375_000)).toBe(0.5)
  expect(overrun(400_000)).toBe(1)
  expect(overrun(900_000)).toBe(1)
  expect(heat(1, 1)).toBe('#7a1010')
  expect(scene(400_000).includes('#7a1010')).toBe(true)
  expect(strip(400_000).includes('#7a1010')).toBe(true)
  expect(strip(350_000).includes('#d62828')).toBe(true)
})

test('blocks warm from cool blue to red', () => {
  expect(heat(0)).toBe('#378add')
  expect(heat(1)).toBe('#d62828')
})

test('the scene pulses only from 350k', () => {
  expect(scene(349_999).includes('class="full"')).toBe(false)
  expect(scene(350_000).includes('class="full"')).toBe(true)
  expect(scene(175_000).split('fill="url(#r').length - 1).toBe(36)
  expect(scene(175_050).includes('width="10" height="10" fill="url(#r36)"')).toBe(true)
})

test('the work row names what is running', () => {
  expect(workLabel(false, 0)).toBe(null)
  expect(workLabel(true, 0)).toBe('Working: Claude is replying')
  expect(workLabel(false, 1)).toBe('Working: 1 agent running')
  expect(workLabel(true, 3)).toBe('Working: Claude is replying, 3 agents running')
  expect(workLabel(false, 0, ['shell'])).toBe('Working: 1 command running')
  expect(workLabel(false, 1, ['shell', 'shell', 'workflow', 'subagent'])).toBe(
    'Working: 1 agent running, 2 commands running, 1 workflow running',
  )
  expect(workLabel(false, 0, ['subagent'])).toBe(null)
  expect(workLabel(false, 0, ['remote'])).toBe('Working: 1 background task running')
})

test('an estimate is read from a reply, never from a report of finished work', () => {
  expect(parseEstimate('On it. Estimate 25 min; I will push it when it passes.')).toBe(25)
  expect(parseEstimate('Estimate: 15 minutes.')).toBe(15)
  expect(parseEstimate('Built (estimate 15 min, actual 2): the row counts down.')).toBe(null)
  expect(parseEstimate('Estimate: 10 minutes')).toBe(10)
  expect(parseEstimate('On it.\n\nEstimate: 25 min.')).toBe(25)
  expect(parseEstimate('**Estimate:** about 5 minutes')).toBe(5)
  expect(parseEstimate('Built (estimate 5 min, actual 3).')).toBe(null)
  expect(parseEstimate('Live on uat. Estimate 35, actual 42.')).toBe(null)
  expect(parseEstimate('Estimate: 0 minutes')).toBe(null)
})

test('the countdown counts down, then counts the overrun', () => {
  expect(etaLabel(10, 0, 0)).toEqual({ text: '10:00 left of 10 min', isOver: false, isEnded: false })
  expect(etaLabel(10, 0, 200_000)).toEqual({ text: '6:40 left of 10 min', isOver: false, isEnded: false })
  expect(etaLabel(10, 0, 600_000)).toEqual({ text: '0:00 left of 10 min', isOver: false, isEnded: false })
  expect(etaLabel(10, 0, 792_000)).toEqual({ text: '3:12 over the 10 min estimate', isOver: true, isEnded: false })
})

test('a task notification names the tasks that ended', () => {
  const done = '<task-notification>\n<task-id>b4q69mqkt</task-id>\n<status>completed</status>\n</task-notification>'
  const going = '<task-notification>\n<task-id>abc</task-id>\n<status>running</status>\n</task-notification>'

  expect(endedTasks(done)).toEqual(['b4q69mqkt'])
  expect(endedTasks(going)).toEqual([])
  expect(endedTasks(done + going + done.replace('b4q69mqkt', 'zzz').replace('completed', 'failed'))).toEqual(['b4q69mqkt', 'zzz'])
  expect(endedTasks('no notification here')).toEqual([])
})

test('held background tasks count until they go stale', () => {
  const held = [
    { id: 'a', kind: 'shell', at: 0 },
    { id: 'b', kind: 'workflow', at: 1000 },
  ]

  expect(liveKinds(held, 2000)).toEqual(['shell', 'workflow'])
  expect(liveKinds(held, 12 * 60 * 60 * 1000 + 500)).toEqual(['workflow'])
})

test('time asleep or closed is not counted', () => {
  expect(pausedFor(0, 999_999)).toBe(0)
  expect(pausedFor(100_000, 101_000)).toBe(0)
  expect(pausedFor(100_000, 119_000)).toBe(0)
  expect(pausedFor(100_000, 100_000 + 37_000_000)).toBe(36_999_000)
})

test('the row says idle with nothing running', async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /Idle/ }))?.text).toBe('Idle: nothing running')
  await ui.unmount()
})

// Switches

test('every feature is on by default but the compaction count, and a setting or FEATURES turns one off', () => {
  const all = features({})

  expect(all.compactionCount).toBe(false)
  expect(Object.entries(all).filter(([, isOn]) => !isOn).map(([name]) => name)).toEqual(['compactionCount'])
  expect(features({ cacheTimer: false }).cacheTimer).toBe(false)
  expect(features({ cacheTimer: false }).prNumber).toBe(true)
  expect(hasRow(features(ALL_OFF))).toBe(false)
})

test('agentList and backgroundTasks need workStatus; estimateNote needs countdown or notifications', () => {
  expect(features({ workStatus: false }).agentList).toBe(false)
  expect(features({ workStatus: false }).backgroundTasks).toBe(false)
  expect(features({ countdown: false }).estimateNote).toBe(true)
  expect(features({ countdown: false, notifications: false }).estimateNote).toBe(false)
})

test('backdrop on: the blocks are drawn', async $ => {
  const ui = await $.ui.mount(BACKDROP)

  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  await ui.unmount()
})

// The test engine has no $.theme, so a call to $.theme.set would fail the start hook before it
// registers /handoff: the command being there shows the theme was never set.
test('backdrop off: no theme is set and no blocks are drawn', { options: { backdrop: false } }, async ($, on) => {
  const { seen } = world(on)
  on('ui.render', ($$, e) => {
    const { Box } = $$.ui.resolve(e)

    return <Box />
  })
  await start($)
  const ui = await $.ui.mount(BACKDROP)

  expect(seen.commands).toEqual(['handoff'])
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  await ui.unmount()
})

test('dots off: the row draws no strip', { options: { dots: false } }, async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /of 350k/ })).toBeDefined()
  await ui.unmount()
})

test('contextFigure off: no figure on the row', { options: { contextFigure: false } }, async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /of 350k/ })).toBeUndefined()
  await ui.unmount()
})

test('workStatus off: no Working or Idle words', { options: { workStatus: false } }, async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Idle/ })).toBeUndefined()
  await ui.unmount()
})

test('every row feature off: the mod draws no row', { options: ALL_OFF }, async ($, on) => {
  on('ui.render', ($$, e) => {
    const { Text } = $$.ui.resolve(e)

    return <Text>engine</Text>
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'engine' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Idle|of 350k/ })).toBeUndefined()
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  await ui.unmount()
})

test('backgroundTasks off: a background command is not counted', { options: { backgroundTasks: false } }, async ($, on) => {
  on('tool.call', () => ({ result: { backgroundTaskId: 'b1' } }) as never)
  await $.tool.call({ tool: 'Bash', command: 'sleep 100', run_in_background: true } as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Idle/ })).toBeDefined()
  await ui.unmount()
})

test('backgroundTasks on: a background command reads as work', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: { backgroundTaskId: 'b1' } }) as never)
  await $.tool.call({ tool: 'Bash', command: 'sleep 100', run_in_background: true } as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 command running' })).toBeDefined()
  await ui.unmount()
})

test('countdown on: a stated estimate counts down on the row', async ($, on) => {
  const w = world(on)
  await step($, w, 'Estimate: 10 minutes')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: /left of 10 min/ })).toBeDefined()
  await ui.unmount()
})

test('countdown off: no countdown on the row', { options: { countdown: false } }, async ($, on) => {
  const w = world(on)
  await step($, w, 'Estimate: 10 minutes')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /left of/ })).toBeUndefined()
  await ui.unmount()
})

test('estimateNote on: the note rides on a prompt', async ($, on) => {
  const { seen } = world(on)
  await $.prompt.submit({ text: 'fix it' } as never)

  expect(seen.contexts[0]?.some(note => note.includes('Estimate: N minutes'))).toBe(true)
})

test('estimateNote off: nothing is added to a prompt', { options: { estimateNote: false } }, async ($, on) => {
  const { seen } = world(on)
  await $.prompt.submit({ text: 'fix it' } as never)

  expect(seen.contexts).toEqual([[]])
})

test('handoffWarning off: no status line, plain figure, no pulse', { options: { handoffWarning: false } }, async ($, on) => {
  const { seen } = world(on)
  await measure($, 360_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(seen.statuses).toBe(0)
  expect(await ui.find({ type: 'Text', text: '360k of 350k' })).toBeDefined()
  expect(scene(360_000, false).includes('class="full"')).toBe(false)
  await ui.unmount()
})

test('handoffWarning on: the status line and the warning figure', async ($, on) => {
  const { seen } = world(on)
  await measure($, 360_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(seen.statuses).toBe(1)
  expect(await ui.find({ type: 'Text', text: '360k: write the handoff' })).toBeDefined()
  await ui.unmount()
})

test('redPastLimit off: nothing deepens past 350k', () => {
  expect(overrun(400_000, false)).toBe(0)
  expect(strip(400_000, false).includes('#7a1010')).toBe(false)
  expect(scene(400_000, true, false).includes('#7a1010')).toBe(false)
})

// 335k nudge

test('the 335k nudge is due once only', () => {
  expect(nudgeDue(334_999, false)).toBe(false)
  expect(nudgeDue(335_000, false)).toBe(true)
  expect(nudgeDue(700_000, true)).toBe(false)
})

test('handoffNudge on: one notice at 335k and the /handoff command', { options: { backdrop: false } }, async ($, on) => {
  const { seen, clock } = world(on)
  await start($)
  await measure($, 336_000)
  await measure($, 340_000)
  await measure($, 370_000)

  expect(seen.toasts).toEqual(['335k: run /handoff, then open a new session'])
  expect(seen.commands).toEqual(['handoff'])

  const ran = await $.command.run({ command: 'handoff' } as never)
  await clock.settle()
  expect(ran.text).toBe('Asking Claude to update the handoff.')
  expect(seen.contexts.length).toBe(1)
})

test('handoffNudge off: no notice and no command', { options: { handoffNudge: false, backdrop: false } }, async ($, on) => {
  const { seen } = world(on)
  await start($)
  await measure($, 340_000)

  expect(seen.toasts).toEqual([])
  expect(seen.commands).toEqual([])
})

// Cache timer

test('the cache line reads warm, counts down to cold, then cold', () => {
  const last = { at: 0, ttlMinutes: 5 }

  expect(cacheLabel(true, last, 999_999)).toEqual({ text: 'Cache warm', isWarning: false })
  expect(cacheLabel(false, last, 0)).toEqual({ text: 'Cache cold in 5:00', isWarning: false })
  expect(cacheLabel(false, last, 62_000)).toEqual({ text: 'Cache cold in 3:58', isWarning: false })
  expect(cacheLabel(false, last, 250_000)).toEqual({ text: 'Cache cold in 0:50', isWarning: true })
  expect(cacheLabel(false, last, 300_000)).toEqual({ text: 'Cache cold', isWarning: false })
  expect(cacheLabel(false, null, 0)).toBe(null)
  expect(cacheLabel(true, null, 0)).toEqual({ text: 'Cache warm', isWarning: false })
})

test('the cache lifetime comes from the reply, else the constant', () => {
  expect(cacheTtl({ cache_creation_input_tokens: 10, ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 0 })).toBe(60)
  expect(cacheTtl({ cache_creation_input_tokens: 10, ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 10 })).toBe(5)
  expect(cacheTtl({ cache_read_input_tokens: 10 })).toBe(60)
  expect(cacheTtl({ cache_read_input_tokens: 10 }, 5)).toBe(5)
  expect(cacheTtl({ cache_creation_input_tokens: 0, cache_read_input_tokens: 0 })).toBe(null)
})

test('cacheTimer off: no cache line after a request', { options: { cacheTimer: false } }, async ($, on) => {
  const w = world(on)
  await step($, w, '', undefined, { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, model: 'm' })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Cache/ })).toBeUndefined()
  await ui.unmount()
})

test('cacheTimer on: a cache line after a request', async ($, on) => {
  const w = world(on)
  await step($, w, '', undefined, { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, model: 'm' })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Cache cold/ })).toBeDefined()
  await ui.unmount()
})

// Compaction count

test('the compaction count reads in plain words and hides at zero', () => {
  expect(compactionLabel(0)).toBe(null)
  expect(compactionLabel(1)).toBe('Compacted 1 time')
  expect(compactionLabel(3)).toBe('Compacted 3 times')
})

test('a compaction is read from the context shrinking, not from ordinary movement', () => {
  expect(isCompaction(380_000, 40_000)).toBe(true)
  expect(isCompaction(380_000, 300_000)).toBe(false)
  expect(isCompaction(20_000, 2_000)).toBe(false)
})

test('compactionCount is off by default: a compaction is not shown', async ($, on) => {
  world(on)
  await measure($, 200_000)
  await measure($, 30_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Compacted/ })).toBeUndefined()
  await ui.unmount()
})

// PR number

test('the PR number reads as PR and the number, and hides where there is none', () => {
  expect(prLabel(118)).toBe('PR #118')
  expect(prLabel(null)).toBe(null)
  expect(prLabel(0)).toBe(null)
})

test('the gh answer is read as a number, anything else is no PR', () => {
  expect(parsePr('118\n')).toBe(118)
  expect(parsePr('')).toBe(null)
  expect(parsePr('no pull requests found')).toBe(null)
})

test('compactionCount off: nothing is counted', { options: { compactionCount: false } }, async ($, on) => {
  world(on)
  await measure($, 200_000)
  await measure($, 30_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Compacted/ })).toBeUndefined()
  await ui.unmount()
})

// Waiting on you

test('the waiting line names what is open and for how long', () => {
  expect(waitingLabel('question', 0, 6 * 60_000 + 5_000)).toBe('Waiting on you: a question is open, 6 min')
  expect(waitingLabel('permission', 0, 20_000)).toBe('Waiting on you: a permission is open, 1 min')
})

test('a wait ends by its own call or its own loop, and two waits stay apart', () => {
  const question = { kind: 'question', since: 0, id: 'q1', loop: null } as const
  const permission = { kind: 'permission', since: 0, id: 'p1', loop: 'a1' } as const

  expect(isEnded(question, { id: 'p1' })).toBe(false)
  expect(isEnded(permission, { id: 'p1' })).toBe(true)
  expect(isEnded(question, { loop: null })).toBe(true)
  expect(isEnded(permission, { loop: null })).toBe(false)
  expect(isEnded(permission, {})).toBe(true)
})

test('only an ask a person answers counts as waiting', () => {
  expect(isPersonAsked('ask', 'person', undefined, null)).toBe(true)
  expect(isPersonAsked('ask', 'person', undefined, 'default')).toBe(true)
  expect(isPersonAsked('ask', 'person', undefined, 'auto')).toBe(false)
  expect(isPersonAsked('ask', 'person', 'cc-plugin-sec-default', 'auto')).toBe(true)
  expect(isPersonAsked('ask', 'host', undefined, 'default')).toBe(false)
  expect(isPersonAsked('allow', 'person', undefined, 'default')).toBe(false)
})

test('waitingOnYou on: the row turns amber while a question is open', async ($, on) => {
  world(on)
  let text: string | undefined

  on('tool.call', async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    text = (await ui.find({ type: 'Text', text: /Waiting on you/ }))?.text
    await ui.unmount()

    return { result: { answers: {} } } as never
  })
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)

  expect(text).toBe('Waiting on you: a question is open, 1 min')
})

test('waitingOnYou off: the row does not change while a question is open', { options: { waitingOnYou: false, notifications: false } }, async ($, on) => {
  world(on)
  let text: string | undefined = 'unset'

  on('tool.call', async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    text = (await ui.find({ type: 'Text', text: /Waiting on you/ }))?.text
    await ui.unmount()

    return { result: { answers: {} } } as never
  })
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)

  expect(text).toBeUndefined()
})

// Notifications

test('the notification text, with the estimate when one ran', () => {
  expect(doneText('repo', null, 0)).toBe('repo: done')
  expect(doneText('repo', { minutes: 25, startedAt: 0 }, 22 * 60_000)).toBe('repo: done, estimate 25, actual 22')
  expect(waitingText('repo')).toBe('repo: waiting on you')
})

test('work under 30 seconds raises no notification', () => {
  expect(worthNotifying(null, 100_000)).toBe(false)
  expect(worthNotifying(0, 29_999)).toBe(false)
  expect(worthNotifying(0, 30_000)).toBe(true)
})

test('notifications on: a long turn ends with "done", a short one with nothing', async ($, on) => {
  const { seen, clock } = world(on)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await clock.advance(10_000)
  await $.turn.complete(done('t1'))
  expect(seen.notes).toEqual([])

  await $.turn.start({ text: 'go', turnId: 't2' })
  await clock.advance(45_000)
  await $.turn.complete(done('t2'))
  expect(seen.notes).toEqual(['repo: done'])
})

test('notifications off: no notification at all', { options: { notifications: false } }, async ($, on) => {
  const { seen, clock } = world(on)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await clock.advance(45_000)
  await $.turn.complete(done('t1'))
  expect(seen.notes).toEqual([])
})

// Agent list

test('each agent counts down from its own estimate, or says how long it has run', () => {
  expect(agentLabel({ minutes: 12, at: 0 }, 0, 138_000)).toEqual({ text: '9:42 left of 12 min', isOver: false })
  expect(agentLabel({ minutes: 15, at: 0 }, 0, 1_085_000)).toEqual({ text: '3:05 over the 15 min estimate', isOver: true })
  expect(agentLabel(undefined, 0, 252_000)).toEqual({ text: 'running 4:12, no estimate given', isOver: false })
})

test('agentList on: each agent is asked for an estimate', async ($, on) => {
  world(on, [], false)
  let prompt = ''

  on('agent.spawn', (_, e) => {
    prompt = e.prompt

    return { model: 'm', agentId: 'a1' }
  })
  await $.agent.spawn({ prompt: 'do it', description: 'job', subagentType: 'general-purpose' } as never)

  expect(prompt.includes('Estimate: N minutes')).toBe(true)
})

test('agentList off: agents get their prompt as written', { options: { agentList: false } }, async ($, on) => {
  world(on, [], false)
  let prompt = ''

  on('agent.spawn', (_, e) => {
    prompt = e.prompt

    return { model: 'm', agentId: 'a1' }
  })
  await $.agent.spawn({ prompt: 'do it', description: 'job', subagentType: 'general-purpose' } as never)

  expect(prompt).toBe('do it')
})

test('agentList on: "N agents running" opens a list of the agents', async ($, on) => {
  const w = world(on, [{ id: 'a1', description: 'Review the diff', status: 'running', startTime: 1_000_000 }])
  await $.turn.start({ text: 'go', turnId: 't1', agentId: 'a1' })
  await step($, w, 'Estimate: 12 minutes', 'a1')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'Review the diff' })).toBeUndefined()
  await ui.press({ key: 'agents' })
  expect(await ui.find({ type: 'Text', text: 'Review the diff' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /left of 12 min/ })).toBeDefined()
  await ui.unmount()
})

test('agentList off: the agent count is plain text with no list', { options: { agentList: false } }, async ($, on) => {
  world(on, [{ id: 'a1', description: 'Review the diff', status: 'running', startTime: 1_000_000 }])
  await $.turn.start({ text: 'go', turnId: 't1', agentId: 'a1' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('sleepFix off: a gap in the ticks is counted as time', () => {
  expect(features({ sleepFix: false }).sleepFix).toBe(false)
  expect(pausedFor(100_000, 100_000 + 37_000_000, false)).toBe(0)
})

test('a countdown far past its estimate is dropped as stale', () => {
  const hour = { minutes: 60, startedAt: 0 }

  expect(isStale(hour, 60 * 60_000 + 4 * 3_600_000)).toBe(false)
  expect(isStale(hour, 60 * 60_000 + 4 * 3_600_000 + 1000)).toBe(true)
  expect(isStale(hour, 688 * 60_000 + 60 * 60_000)).toBe(true)

  const long = { minutes: 120, startedAt: 0 }

  expect(isStale(long, 120 * 60_000 + 5 * 3_600_000)).toBe(false)
  expect(isStale(long, 120 * 60_000 + 6 * 3_600_000 + 1000)).toBe(true)
})

test('the cache line sits on its own line with an icon, and joins the head line when rows run short', async ($, on) => {
  const w = world(on)
  await step($, w, '', undefined, { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, model: 'm' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Cache cold in/ })).toBeDefined()
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(2)
  await ui.unmount()

  const short = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, maxRows: 2 } })

  expect(await short.find({ type: 'Text', text: /Cache cold in/ })).toBeDefined()
  await short.unmount()

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })

  expect(await terminal.find({ type: 'Text', text: /Cache cold in/ })).toBeDefined()
  await terminal.unmount()
})

test('the row counts its own lines', () => {
  expect(rowsOf(true, true, 0)).toBe(3)
  expect(rowsOf(true, true, 2)).toBe(5)
  expect(rowsOf(false, false, 0)).toBe(1)
})

test('a working session reads Cache warm on its own line, before any request has answered', async ($, on) => {
  world(on)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: 'Cache warm' })).toBeDefined()
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(2)
  await ui.unmount()
})

// An estimate covers its own turn

test('an ended estimate shows what it took, never an overrun', () => {
  expect(etaLabel(1, 0, 40 * 60_000, 50_000)).toEqual({ text: 'estimate 1 min, took 0:50', isOver: false, isEnded: true })
  expect(stopEta({ minutes: 1, startedAt: 0 }, 50_000)).toEqual({ minutes: 1, startedAt: 0, endedAt: 50_000 })
  expect(stopEta({ minutes: 1, startedAt: 0, endedAt: 50_000 }, 90_000).endedAt).toBe(50_000)
  expect(doneText('repo', { minutes: 1, startedAt: 0, endedAt: 60_000 }, 40 * 60_000)).toBe('repo: done, estimate 1, actual 1')
  expect(workLabel(false, 1, [], true)).toBe('Working in background: 1 agent running')
})

const RUNNING_AGENT = [{ id: 'a1', description: 'Build it', status: 'running', startTime: 1_000_000 }]

test('the turn ends with an agent still running: the row reads as background and keeps the latest estimate', { options: { agentList: false } }, async ($, on) => {
  const w = world(on, RUNNING_AGENT)

  await $.turn.start({ text: 'how long until this is done', turnId: 't1' })
  await step($, w, 'About a minute.\nEstimate: 1 minute')
  await w.clock.advance(20_000)
  await $.turn.complete(done('t1'))
  await w.clock.advance(31 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 agent running' })).toBeDefined()
  // The band never disagrees with the reply: the latest estimate stated is the one shown.
  expect(await ui.find({ type: 'Text', text: '· 30:20 over the 1 min estimate' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^for / })).toBeUndefined()
  await ui.unmount()
})

test('a later turn with no estimate does not inherit one from work that has ended', { options: { agentList: false } }, async ($, on) => {
  const w = world(on)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, w, 'Estimate: 1 minute')
  await $.turn.complete(done('t1'))
  await $.turn.start({ text: 'and the other thing?', turnId: 't2' })
  await step($, w, 'It is in the handoff.')
  await w.clock.advance(5 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: /min/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /in background/ })).toBeUndefined()
  await ui.unmount()
})

test('a later turn with a new estimate counts down from the new one', async ($, on) => {
  const w = world(on, RUNNING_AGENT)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, w, 'Estimate: 1 minute')
  await $.turn.complete(done('t1'))
  await $.turn.start({ text: 'next', turnId: 't2' })
  await step($, w, 'Estimate: 10 minutes')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: /left of 10 min/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1 min/ })).toBeUndefined()
  await ui.unmount()
})

test("an agent's own background command is not held by the main row", async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: { backgroundTaskId: 'b1' } }) as never)
  await $.tool.call({ tool: 'Bash', command: 'sleep 100', run_in_background: true, agentId: 'a1' } as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Idle/ })).toBeDefined()
  await ui.unmount()
})

// Hooks that run past cc-plugin-sec-default (2 December 2026): no classic.* hook is relied on.

test('the module hooks no classic event, which a plugin above passes on past it', () => {
  const source = String(register)

  expect(source.includes("'classic.")).toBe(false)
  expect(source.includes('"classic.')).toBe(false)
  expect(source.includes('session.compact')).toBe(false)
})

test('the estimate forms Deven uses: a start is read, a finished report is not', () => {
  expect(parseEstimate('NIGHTLY ALERT: none.\n\nEstimate: 25 minutes')).toBe(25)
  expect(parseEstimate('Estimate: 60 minutes')).toBe(60)
  expect(parseEstimate('Fixed, on :5177. estimate 20 min, actual 14 min')).toBeNull()
  expect(parseEstimate('Live. estimate 20, actual 14')).toBeNull()
})

test('an estimate stays live while the work its turn started runs', () => {
  expect(isEtaLive({ minutes: 25, startedAt: 0 }, true, [])).toBe(true)
  expect(isEtaLive({ minutes: 25, startedAt: 0 }, false, ['a1'])).toBe(false)
  expect(isEtaLive({ minutes: 25, startedAt: 0, covers: ['a1'] }, false, ['a1', 'b9'])).toBe(true)
  // Only the work its own turn started keeps it counting, not an older command still running.
  expect(isEtaLive({ minutes: 25, startedAt: 0, covers: ['a1'] }, false, ['b9'])).toBe(false)
  expect(isEtaLive({ minutes: 25, startedAt: 0, endedAt: 5, covers: ['a1'] }, false, ['a1'])).toBe(false)
})

test('a later person turn with no estimate drops one whose work has ended', { options: { agentList: false } }, async ($, on) => {
  const w = world(on)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, w, 'Estimate: 25 minutes')
  await $.agent.spawn({ prompt: 'go', description: 'Go', background: true } as never)
  // Past the grace a just-started agent has to appear in the engine's list.
  await w.clock.advance(31_000)
  await $.turn.complete(done('t1'))
  await $.prompt.submit({ text: 'something else' } as never)
  await $.turn.start({ text: 'something else', turnId: 't2' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: /25 min/ })).toBeUndefined()
  await ui.unmount()
})

test('the turn that starts an agent keeps its estimate counting while the agent works', { options: { agentList: false } }, async ($, on) => {
  const w = world(on, RUNNING_AGENT)

  await $.turn.start({ text: 'fix both bugs', turnId: 't1' })
  await step($, w, 'Estimate: 25 minutes')
  await $.agent.spawn({ prompt: 'fix it', description: 'Fix it', background: true } as never)
  await w.clock.advance(15_000)
  await $.turn.complete(done('t1'))
  await w.clock.advance(5 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /left of 25 min/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 agent running' })).toBeDefined()
  await ui.unmount()

  // The agent's end notice starts a main turn; it keeps the estimate.
  await $.prompt.submit({ text: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>', origin: { kind: 'task-notification' } } as never)
  await $.turn.start({ text: '', turnId: 't2' })
  const again = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await again.find({ type: 'Text', text: /left of 25 min/ })).toBeDefined()
  await again.unmount()
})

test('a permission shows only after the grace, and not at all for a short ask', () => {
  const ask = { kind: 'permission', since: 0, id: 'p1', loop: null } as const

  expect(shownWait([ask], ASK_GRACE - 1)).toBeNull()
  expect(shownWait([ask], ASK_GRACE)).toEqual(ask)
  expect(shownWait([{ ...ask, kind: 'question' }], 0)?.kind).toBe('question')
})

// The test kit raises tool.check with no person to ask, so the start of a permission wait is checked
// through its rules here and in the app.
test("an agent's start ends only its parent loop's permission waits, never a question", () => {
  const ask = { kind: 'permission', since: 0, id: 'p1', loop: null } as const
  const question = { kind: 'question', since: 0, id: 'q1', loop: null } as const
  const inAgent = { kind: 'permission', since: 0, id: 'p2', loop: 'a1' } as const

  const agentAsk = { ...ask, id: 'p3', tool: 'Agent' }
  const bashAsk = { ...ask, id: 'p4', tool: 'Bash' }
  const spawned = { loop: null, kind: 'permission', tools: ['Agent', 'Task'] } as const

  expect(isEnded(ask, { loop: null, kind: 'permission' })).toBe(true)
  expect(isEnded(question, { loop: null, kind: 'permission' })).toBe(false)
  expect(isEnded(inAgent, { loop: null, kind: 'permission' })).toBe(false)
  expect(isEnded(agentAsk, spawned)).toBe(true)
  expect(isEnded(bashAsk, spawned)).toBe(false)
})

test('an ask while the mode is still unknown counts, and auto mode leaves the engine asks to the classifier', () => {
  expect(isPersonAsked('ask', 'person', undefined, null)).toBe(true)
  expect(isPersonAsked('ask', 'person', undefined, 'auto')).toBe(false)
  expect(isPersonAsked('ask', undefined, undefined, null)).toBe(false)
})

test('a held command drops when its notification arrives', async ($, on) => {
  world(on)
  on('tool.call', () => ({ result: { backgroundTaskId: 'b1' } }) as never)
  await $.tool.call({ tool: 'Bash', command: 'sleep 100', run_in_background: true } as never)
  await $.prompt.submit({
    text: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>',
    origin: { kind: 'task-notification' },
  } as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Idle/ })).toBeDefined()
  await ui.unmount()
})

// The row's countdown is the latest estimate the main session stated (3 December 2026, third report: the row
// read "3:31 over the 10 min estimate" while the reply said 60 minutes, then 80).

test('running work with no estimate reads in plain words; a stated one counts down, then over', () => {
  const stated = { minutes: 200, at: 0 }

  expect(statedText(stated, (200 * 60 - 750) * 1000).text).toBe('12:30 left of 200 min')
  expect(statedText(stated, (200 * 60 + 192) * 1000)).toEqual({ text: '3:12 over the 200 min estimate', isOver: true })
  expect(workText({ id: 'a1', kind: 'agent', startedAt: 60_000 }, 60_000 + 2470 * 1000).text).toBe('running 41:10, no estimate given')
})

test('with no estimate stated, the row speaks for the work that has run longest', () => {
  const late = { id: 'l', kind: 'agent', startedAt: 5 }
  const early = { id: 'e', kind: 'shell', startedAt: -10 }

  expect(pickWork([late, early])?.id).toBe('e')
  expect(pickWork([])).toBeNull()
})

test('agents follow the engine list: ended ones drop, a just-started one waits, unseen ones join', () => {
  const mine = { id: 'a1', kind: 'agent', startedAt: 0 }
  const shell = { id: 'b1', kind: 'shell', startedAt: 0 }

  // Not listed yet, inside the grace: kept.
  expect(syncedWork([mine, shell], [], 10_000)).toEqual([mine, shell])
  // Not listed past the grace, or listed as ended: dropped; commands are left alone.
  expect(syncedWork([mine, shell], [], 31_000)).toEqual([shell])
  expect(syncedWork([mine], [{ id: 'a1', status: 'completed', startTime: 0 }], 1000)).toEqual([])
  // A running agent the mod did not see start joins with its start; an agent's own child does not.
  const joined = syncedWork([], [{ id: 'a2', status: 'running', startTime: 5 }, { id: 'c1', status: 'running', startTime: 5, parentId: 'a2' }], 9)
  expect(joined).toEqual([{ id: 'a2', kind: 'agent', startedAt: 5 }])
  expect(syncedWork([], [{ id: 'a2', status: 'running', startTime: 5 }], 9, () => 2)).toEqual([{ id: 'a2', kind: 'agent', startedAt: 2 }])
})

test('the estimate is read only from the reply itself: never a quote, a report, or the mod\'s own notes', () => {
  expect(parseEstimates('Estimate: 10 minutes\n\nEstimate: 60 minutes')).toEqual([10, 60])
  expect(parseEstimate('Estimate: 10 minutes\n\nEstimate: 60 minutes')).toBe(60)
  expect(parseEstimates('The band read "Estimate: 10 minutes" from the brief.')).toEqual([])
  expect(parseEstimates('The row showed `Estimate: 10 minutes`.')).toEqual([])
  // An agent's figure relayed inside a sentence is not the main session's estimate.
  expect(parseEstimates('Agent a1 reports Estimate: 10 minutes for its part.')).toEqual([])
  expect(parseEstimates('The build agent said: Estimate: 120 minutes')).toEqual([])
  expect(parseEstimates('- Estimate: 15 minutes\n## **Estimate:** 20 minutes')).toEqual([15, 20])
  expect(parseEstimates('> Estimate: 10 minutes')).toEqual([])
  expect(parseEstimates('Estimate: 10 minutes. Actual: 3 minutes.')).toEqual([])
  expect(parseEstimates('Done: estimate 10 min, took 7:12.')).toEqual([])
  expect(parseEstimates('Estimate 10, actual 3. Handoff updated.')).toEqual([])
  expect(parseEstimates('About 60 minutes for the build from when it started. Getting it live on uat after that adds about 20 minutes.')).toEqual([])
  // The notes the mod adds to prompts and agent briefs name the form, never a figure.
  expect(parseEstimates(ESTIMATE_RULE)).toEqual([])
  expect(parseEstimates(AGENT_ESTIMATE_RULE)).toEqual([])
  // They ask for the line to be restated, as the total left, when a time question is answered.
  expect(ESTIMATE_RULE.includes('how long something will take')).toBe(true)
  expect(ESTIMATE_RULE.includes('total minutes still left')).toBe(true)
})

// One main step streamed as the engine streams it: the text, then a tool call, with the tool run (here, the
// agent started) as soon as its chunk leaves the chain and before the step ends.
async function streamedStep($: Engine, w: World, text: string, onTool: () => Promise<void>): Promise<void> {
  w.reply.answer = text
  w.reply.usage = null
  w.reply.chunks = [
    { kind: 'text', index: 0, text: text.slice(0, 10) },
    { kind: 'text', index: 0, text: text.slice(10) },
    { kind: 'tool', index: 1, id: 'toolu_1', name: 'Agent' },
  ]

  for await (const chunk of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) {
    if ((chunk as { kind: string }).kind === 'tool') {
      await onTool()
    }
  }
}

// The exact shape of the session in Deven's screenshot (d48f442c, 3 December 2026): an earlier small piece
// of work said "Estimate: 10 minutes" and finished; then one reply said "Estimate: 60 minutes" and started a
// build agent in the same step; the agent's own text said 10 minutes too; a later question about time got
// "About 60 minutes ... adds about 20 minutes". The row must say 60, from when that line was written, never 10.
test('the screenshot session: the row shows the main estimate of 60, never the earlier or the agent\'s 10', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  // 09:54: a small piece of work, "Estimate: 10 minutes", done with nothing left running.
  await $.prompt.submit({ text: 'you dont have a way to track actions' } as never)
  await $.turn.start({ text: 'you dont have a way to track actions', turnId: 't1' })
  await step($, w, 'Estimate: 10 minutes')
  await w.clock.advance(90_000)
  await step($, w, 'Every action row now has a Track mark.\nEstimate 10, actual 3. Handoff updated.')
  await $.turn.complete(done('t1'))

  // 09:56: the go-ahead. One reply: "Estimate: 60 minutes", then the Agent call, run while the step streams.
  await w.clock.advance(60_000)
  await $.prompt.submit({ text: 'go with the assumptions yes' } as never)
  await $.turn.start({ text: 'go with the assumptions yes', turnId: 't2' })
  const writtenAt = 1_150_000
  await streamedStep($, w, 'Estimate: 60 minutes', async () => {
    await w.clock.advance(11_000)
    list.push({ id: 'a1', description: 'Build Analytics Track feature', status: 'running', startTime: writtenAt + 11_000 })
    await $.agent.spawn({ prompt: 'build', description: 'Build Analytics Track feature', background: true } as never)
  })

  // The agent's own reply states its own figure; a 10 there must not reach the row.
  await $.turn.start({ text: 'build', turnId: 'x1', agentId: 'a1' })
  await step($, w, 'Estimate: 10 minutes', 'a1')
  await step($, w, 'Estimate: 120 minutes', 'a1')
  await step($, w, 'The worktree is ready; the Track mark is built.', 'a1')
  await step($, w, 'The build has started on feat/analytics-track; it is not live yet.')
  await $.turn.complete(done('t2'))

  // 10:10: 13:30 after the line, the person asks; the hook note rides on the prompt, not on the reply.
  await w.clock.advance(13 * 60_000 + 30_000 - 11_000)
  await $.prompt.submit({ text: 'what is the estimate time to complete' } as never)
  expect(w.seen.contexts.at(-1)).toContain(ESTIMATE_RULE)
  await $.turn.start({ text: 'what is the estimate time to complete', turnId: 't3' })
  await step($, w, 'About 60 minutes for the build from when it started. Getting it live on uat after that adds about 20 minutes.')
  await $.turn.complete(done('t3'))

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 agent running' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '· 46:30 left of 60 min' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /10 min/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /120 min/ })).toBeUndefined()
  await ui.unmount()

  // The answer to a time question restates the total left, as the note asks: the row follows it at once.
  await $.prompt.submit({ text: 'and with uat?' } as never)
  await $.turn.start({ text: 'and with uat?', turnId: 't4' })
  await step($, w, 'About 47 minutes for the build, then 20 to get it live on uat.\n\nEstimate: 67 minutes')
  const answering = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
  expect(await answering.find({ type: 'Text', text: '· 67:00 left of 67 min' })).toBeDefined()
  await answering.unmount()
  await $.turn.complete(done('t4'))
  await w.clock.advance(7 * 60_000)

  // The agent's end notice relays its text, "Estimate: 10 minutes" among it: a prompt, not the main reply.
  await $.prompt.submit({ text: '<task-notification>\n<task-id>a9</task-id>\n<status>running</status>\n<result>Estimate: 10 minutes</result>\n</task-notification>', origin: { kind: 'task-notification' } } as never)
  await $.turn.start({ text: '', turnId: 't5' })
  await step($, w, 'Still building.')
  await $.turn.complete(done('t5'))
  const later = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await later.find({ type: 'Text', text: '· 60:00 left of 67 min' })).toBeDefined()
  await later.unmount()
})

test('an estimate streamed before a tool call counts from when it was written, not from the end of the reply', async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'build', turnId: 't1' })
  await streamedStep($, w, 'Estimate: 30 minutes', async () => {
    list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
    await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
    // The rest of a long reply streams on after the call.
    await w.clock.advance(40_000)
  })
  await $.turn.complete(done('t1'))
  await w.clock.advance(20_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: '· 29:00 left of 30 min' })).toBeDefined()
  await ui.unmount()
})

test('text blocks streamed one after another are read as separate lines', async ($, on) => {
  const w = world(on, RUNNING_AGENT)

  await $.turn.start({ text: 'go', turnId: 't1' })
  w.reply.answer = 'Estimate: 25 minutesDone.'
  w.reply.chunks = [
    { kind: 'text', index: 0, text: 'Estimate: 25 minutes' },
    { kind: 'text', index: 2, text: 'Done.' },
  ]

  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) {
    // read to the end
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
  expect(await ui.find({ type: 'Text', text: '· 25:00 left of 25 min' })).toBeDefined()
  await ui.unmount()
})

test('the row follows the latest main estimate across later turns, and turns with none leave it', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'build the forms', turnId: 't1' })
  await step($, w, 'Estimate: 200 minutes')
  list.push({ id: 'a1', description: 'Build forms', status: 'running', startTime: 1_000_000 })
  await $.agent.spawn({ prompt: 'build', description: 'Build forms', background: true } as never)
  await $.turn.complete(done('t1'))
  await w.clock.advance(10 * 60_000)

  // A later turn restates the total left.
  await $.turn.start({ text: 'which forms?', turnId: 't2' })
  await step($, w, 'New forms first.\n\nEstimate: 190 minutes')
  await $.turn.complete(done('t2'))

  // The person's answer and a hook re-prompt: short turns with no estimate.
  await $.turn.start({ text: 'New forms only for now', turnId: 't3' })
  await step($, w, 'Got it.')
  await $.turn.complete(done('t3'))
  await $.turn.start({ text: 'Stop hook feedback: carry on', turnId: 't4' })
  await step($, w, 'Carrying on.')
  await $.turn.complete(done('t4'))

  for (const chunk of [3600, 3600, 190 * 60 - 750 - 7200]) await w.clock.advance(chunk * 1000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 agent running' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '· 12:30 left of 190 min' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /200 min/ })).toBeUndefined()
  await ui.unmount()

  await w.clock.advance((750 + 192) * 1000)
  const later = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await later.find({ type: 'Text', text: '· 3:12 over the 190 min estimate' })).toBeDefined()
  await later.unmount()
})

test('a background command keeps the estimate across later turns', async ($, on) => {
  const w = world(on)
  on('tool.call', () => ({ result: { backgroundTaskId: 'b1' } }) as never)

  await $.turn.start({ text: 'run the suite', turnId: 't1' })
  await step($, w, 'Estimate: 30 minutes')
  await $.tool.call({ tool: 'Bash', command: 'npm test', run_in_background: true } as never)
  await $.turn.complete(done('t1'))
  await $.turn.start({ text: 'thanks', turnId: 't2' })
  await step($, w, 'Will report when it ends.')
  await $.turn.complete(done('t2'))
  await w.clock.advance(10 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 command running' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '· 20:00 left of 30 min' })).toBeDefined()
  await ui.unmount()
})

test('an agent started with no estimate ever given says how long it has run, in words', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'look into it', turnId: 't1' })
  await step($, w, 'Looking.')
  list.push({ id: 'a1', description: 'Look', status: 'running', startTime: 1_000_000 })
  await $.agent.spawn({ prompt: 'look', description: 'Look', background: true } as never)
  await $.turn.complete(done('t1'))
  await $.turn.start({ text: 'and?', turnId: 't2' })
  await step($, w, 'Still running.')
  await $.turn.complete(done('t2'))
  await w.clock.advance(2470 * 1000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: '· running 41:10, no estimate given' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^for / })).toBeUndefined()
  await ui.unmount()
})

// The cause of the third report: an estimate from finished work was carried to new work as a fallback.
test('an estimate from work that has finished is never carried to new work', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'small fix', turnId: 't1' })
  await step($, w, 'Estimate: 10 minutes')
  await $.turn.complete(done('t1'))
  await w.clock.advance(2 * 60_000)
  await $.turn.start({ text: 'go ahead', turnId: 't2' })
  await step($, w, 'Starting the agent.')
  list.push({ id: 'a1', description: 'Do it', status: 'running', startTime: 1_120_000 })
  await $.agent.spawn({ prompt: 'do it', description: 'Do it', background: true } as never)
  await $.turn.complete(done('t2'))
  await w.clock.advance(10 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: '· running 10:00, no estimate given' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /10 min/ })).toBeUndefined()
  await ui.unmount()
})

test('while work runs, a turn with no estimate keeps the latest one', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = [
    { id: 'old', description: 'Older', status: 'running', startTime: 900_000 },
  ]
  const w = world(on, list, false)

  await $.turn.start({ text: 'plan it', turnId: 't1' })
  await step($, w, 'Estimate: 30 minutes')
  await $.turn.complete(done('t1'))
  await w.clock.advance(60_000)
  await $.turn.start({ text: 'go ahead', turnId: 't2' })
  await w.clock.advance(5_000)
  list.push({ id: 'a9', description: 'Foreground', status: 'running', startTime: 1_065_000 })
  await $.turn.start({ text: '', turnId: 'x', agentId: 'a9' })
  await w.clock.advance(60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: '· 27:55 left of 30 min' })).toBeDefined()
  await ui.unmount()
})

test('an agent that goes idle and is woken again keeps the estimate while work runs', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)
  on('tool.call', () => ({ result: { backgroundTaskId: 'b1' } }) as never)

  // A command keeps the session working while the agent sits idle.
  await $.turn.start({ text: 'run the tests', turnId: 't0' })
  await $.tool.call({ tool: 'Bash', command: 'npm test', run_in_background: true } as never)
  await $.turn.complete(done('t0'))
  await $.turn.start({ text: 'build', turnId: 't1' })
  await step($, w, 'Estimate: 60 minutes')
  list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
  await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
  await $.turn.complete(done('t1'))
  list[0]!.status = 'idle'
  await $.turn.start({ text: 'wait', turnId: 't2' })
  await $.turn.complete(done('t2'))
  list[0]!.status = 'running'
  await $.turn.start({ text: 'carry on', turnId: 't3' })
  await $.turn.complete(done('t3'))
  await w.clock.advance(10 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: '· 50:00 left of 60 min' })).toBeDefined()
  await ui.unmount()
})

test('an agent resumed after the session settled keeps its first start; no old estimate comes back', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'build', turnId: 't1' })
  await step($, w, 'Estimate: 60 minutes')
  list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
  await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
  await $.turn.complete(done('t1'))
  // It goes idle and nothing else runs: the session settles.
  list[0]!.status = 'idle'
  await $.turn.start({ text: 'quick one', turnId: 't2' })
  await step($, w, 'Estimate: 5 minutes')
  await $.turn.complete(done('t2'))
  // Woken again by a later turn with no estimate of its own.
  await w.clock.advance(5 * 60_000)
  await $.turn.start({ text: 'carry on with the build', turnId: 't3' })
  list[0]!.status = 'running'
  await $.agent.spawn({ prompt: 'carry on', description: 'Build', background: true, resume: { agentId: 'a1' } } as never)
  await $.turn.complete(done('t3'))
  await w.clock.advance(5 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: '· running 10:00, no estimate given' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /min/ })).toBeUndefined()
  await ui.unmount()
})

test('the done notification keeps the estimate after later turns while its agent ran', async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'build', turnId: 't1' })
  await step($, w, 'Estimate: 20 minutes')
  list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
  await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
  await $.turn.complete(done('t1'))
  await $.turn.start({ text: 'ok', turnId: 't2' })
  await $.turn.complete(done('t2'))
  await w.clock.advance(18 * 60_000)
  list[0]!.status = 'completed'
  await $.prompt.submit({ text: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>', origin: { kind: 'task-notification' } } as never)
  await $.turn.start({ text: '', turnId: 't3' })
  await $.turn.complete(done('t3'))

  expect(w.seen.notes.at(-1)).toBe('repo: done, estimate 20, actual 18')
})

// The race behind the third report, reproduced: the Agent call runs while the step that wrote "Estimate: 60
// minutes" is still streaming, at the same time as the step ends. The old code gave the agent the earlier
// turn's 10 as a fallback and its end-of-step fix-up missed it: the row read exactly
// "Working in background: 1 agent running · 3:31 over the 10 min estimate".
test('an agent started in the same streamed step as its estimate, at the same time as the step ends, shows that estimate', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'small', turnId: 't1' })
  await step($, w, 'Estimate: 10 minutes')
  await $.turn.complete(done('t1'))
  await w.clock.advance(60_000)
  await $.turn.start({ text: 'go', turnId: 't2' })
  w.reply.answer = 'Estimate: 60 minutes'
  w.reply.chunks = [{ kind: 'text', index: 0, text: 'Estimate: 60 minutes' }, { kind: 'tool', index: 1, id: 'toolu_1', name: 'Agent' }]
  let spawning: Promise<unknown> | null = null

  for await (const chunk of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) {
    if ((chunk as { kind: string }).kind === 'tool') {
      list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_060_000 })
      spawning = $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
    }
  }

  await spawning
  await $.turn.complete(done('t2'))
  await w.clock.advance(13 * 60_000 + 31_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: 'Working in background: 1 agent running' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '· 46:29 left of 60 min' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /10 min/ })).toBeUndefined()
  await ui.unmount()
})

test('a session start with nothing running drops the earlier estimate; one with an agent running keeps it', async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await step($, w, 'Estimate: 10 minutes')
  await start($)
  const idle = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
  expect(await idle.find({ type: 'Text', text: /10 min/ })).toBeUndefined()
  await idle.unmount()

  await step($, w, 'Estimate: 40 minutes')
  list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
  await start($)
  const busy = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
  expect(await busy.find({ type: 'Text', text: /left of 40 min/ })).toBeDefined()
  await busy.unmount()
})

test('a main turn that ends before its new agent is listed keeps the estimate the agent runs under', { options: { agentList: false } }, async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'build', turnId: 't1' })
  await step($, w, 'Estimate: 30 minutes')
  // Started, but not in the engine's list until a moment after the turn ends.
  await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
  await $.turn.complete(done('t1'))
  list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
  await $.turn.start({ text: '', turnId: 'x', agentId: 'a1' })
  await w.clock.advance(60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: '· 29:00 left of 30 min' })).toBeDefined()
  await ui.unmount()
})

test('a figure restated in a later turn is the one the done notification reports', async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = []
  const w = world(on, list)

  await $.turn.start({ text: 'build', turnId: 't1' })
  await step($, w, 'Estimate: 60 minutes')
  list.push({ id: 'a1', description: 'Build', status: 'running', startTime: 1_000_000 })
  await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
  await $.turn.complete(done('t1'))
  await w.clock.advance(10 * 60_000)
  await $.turn.start({ text: 'how long?', turnId: 't2' })
  await step($, w, 'Estimate: 67 minutes')
  await $.turn.complete(done('t2'))
  await $.turn.start({ text: 'ok', turnId: 't3' })
  await $.turn.complete(done('t3'))
  await w.clock.advance(40 * 60_000)
  list[0]!.status = 'completed'
  await $.prompt.submit({ text: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>', origin: { kind: 'task-notification' } } as never)
  await $.turn.start({ text: '', turnId: 't4' })
  await $.turn.complete(done('t4'))

  expect(w.seen.notes.at(-1)).toBe('repo: done, estimate 67, actual 40')
})

test('an agent that never shows in the list does not hold the estimate once its grace is over', { options: { agentList: false } }, async ($, on) => {
  const w = world(on)

  await $.turn.start({ text: 'build', turnId: 't1' })
  await step($, w, 'Estimate: 30 minutes')
  await $.agent.spawn({ prompt: 'build', description: 'Build', background: true } as never)
  await $.turn.complete(done('t1'))
  await w.clock.advance(40_000)
  await $.turn.start({ text: 'next thing', turnId: 't2' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })

  expect(await ui.find({ type: 'Text', text: /30 min/ })).toBeUndefined()
  await ui.unmount()
})

test('a step closed early closes the stream beneath it', async ($, on) => {
  const w = world(on)
  w.reply.answer = 'Estimate: 5 minutes'
  w.reply.chunks = [{ kind: 'text', index: 0, text: 'Estimate: 5 minutes' }, { kind: 'tool', index: 1, id: 'toolu_1', name: 'Bash' }]

  for await (const chunk of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) {
    expect((chunk as { kind: string }).kind).toBe('text')
    break
  }

  expect(w.reply.isClosed).toBe(true)
})

// The row's countdown is the figure with the most time left, and an agent long past its own figure is not
// counted (8 December 2026: the row read "3 agents running · 59:38 left of 60 min" while one agent had
// 62:15 left of 90 min and another was "1522:58 over the 60 min estimate").

test('the countdown is the figure that ends last, main estimate and agent estimates alike', () => {
  const main = { minutes: 60, at: 10_000 }
  const longAgent = { minutes: 90, at: 0 }
  const shortAgent = { minutes: 30, at: 20_000 }

  expect(longestEta([main, longAgent, shortAgent])).toBe(longAgent)
  // The main session's total wins when it ends last, whatever order the figures come in.
  expect(longestEta([shortAgent, { minutes: 120, at: 0 }, longAgent])).toEqual({ minutes: 120, at: 0 })
  // Written later but shorter: the earlier, longer one still ends last.
  expect(longestEta([{ minutes: 10, at: 600_000 }, { minutes: 60, at: 0 }])).toEqual({ minutes: 60, at: 0 })
  expect(longestEta([null, undefined, shortAgent])).toBe(shortAgent)
  expect(longestEta([])).toBeNull()
})

test('an agent far past its own estimate, or running 12 hours with none, is stale', () => {
  const hour = 3_600_000

  // 1522:58 over a 60 minute estimate: stale.
  expect(isAgentStale({ minutes: 60, at: 0 }, 0, hour + 91_378_000)).toBe(true)
  // Over, but within the 4 hour allowance: still counted.
  expect(isAgentStale({ minutes: 60, at: 0 }, 0, hour + 3 * hour)).toBe(false)
  // No estimate: counted for 12 hours.
  expect(isAgentStale(undefined, 0, 11 * hour)).toBe(false)
  expect(isAgentStale(undefined, 0, 12 * hour)).toBe(true)

  const list = [
    { id: 'old', status: 'running', startTime: 0 },
    { id: 'new', status: 'running', startTime: 0 },
    { id: 'ended', status: 'completed', startTime: 0 },
  ]
  const stated = { old: { minutes: 60, at: 0 }, new: { minutes: 90, at: 25 * hour }, ended: { minutes: 1, at: 0 } }

  expect(staleAgents(list, stated, 26 * hour)).toEqual(['old'])
})

test('the screenshot of 8 December: two live agents, the longest countdown, the dead agent dropped', async ($, on) => {
  const list: { id: string; description: string; status: string; startTime: number }[] = [
    { id: 'c1', description: 'CO margin not shown', status: 'running', startTime: 1_000_000 },
  ]
  const w = world(on, list)

  // Hours earlier: an agent said 60 minutes and the engine still lists it as running. (The screenshot's was
  // 1522 minutes over; past 4 hours over is enough, and keeps the ticked test quick.)
  await $.turn.start({ text: 'fix', turnId: 'x1', agentId: 'c1' })
  await step($, w, 'Estimate: 60 minutes', 'c1')
  // In steps the one-second tick can keep up with.
  for (let left = 17_000_000; left > 0; left -= 3_600_000) await w.clock.advance(Math.min(left, 3_600_000))

  list.push({ id: 'a2', description: '403222 Sales Order COs in ACV', status: 'running', startTime: 1_000_000 + 17_000_000 })
  await $.turn.start({ text: 'acv', turnId: 'x2', agentId: 'a2' })
  await step($, w, 'Estimate: 90 minutes', 'a2')
  await w.clock.advance(424_000)

  list.push({ id: 'a3', description: 'A360 parity: Sales Order COs', status: 'running', startTime: 1_000_000 + 17_424_000 })
  await $.turn.start({ text: 'parity', turnId: 'x3', agentId: 'a3' })
  await step($, w, 'Estimate: 75 minutes', 'a3')
  await w.clock.advance(1_219_000)

  // The main session's latest line, 60 minutes: shorter than the ACV agent's time left.
  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, w, 'Estimate: 60 minutes')
  await $.turn.complete(done('t1'))
  await w.clock.advance(22_000)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', text: /^2 agents running/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '· 62:15 left of 90 min' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /59:38/ })).toBeUndefined()

  await ui.press({ key: 'agents' })
  expect(await ui.find({ type: 'Text', text: '403222 Sales Order COs in ACV' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '54:19 left of 75 min' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'CO margin not shown' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /over the 60 min estimate/ })).toBeUndefined()
  await ui.unmount()
})

test('an agent that goes stale while nothing else happens drops out and the row settles', async ($, on) => {
  const list = [{ id: 'd1', description: 'Dead agent', status: 'running', startTime: 1_000_000 }]
  const w = world(on, list)

  await start($)
  await $.turn.start({ text: 'job', turnId: 'x1', agentId: 'd1' })
  await step($, w, 'Estimate: 60 minutes', 'd1')
  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, w, 'Started the agent.')
  await $.turn.complete(done('t1'))

  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await before.find({ type: 'Button', text: /^1 agent running/ })).toBeDefined()
  await before.unmount()

  // Over 4 hours past its 60 minutes, with no event at all: the minute look drops it.
  for (let left = 5 * 3_600_000 + 120_000; left > 0; left -= 3_600_000) await w.clock.advance(Math.min(left, 3_600_000))
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await after.find({ type: 'Text', text: 'Idle: nothing running' })).toBeDefined()
  await after.unmount()
})

test('the main estimate is the countdown when it has more time left than any agent', async ($, on) => {
  const list = [{ id: 'a1', description: 'Review', status: 'running', startTime: 1_000_000 }]
  const w = world(on, list)

  await $.turn.start({ text: 'review', turnId: 'x1', agentId: 'a1' })
  await step($, w, 'Estimate: 30 minutes', 'a1')
  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, w, 'Estimate: 90 minutes')
  await $.turn.complete(done('t1'))
  await w.clock.advance(60_000)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '· 89:00 left of 90 min' })).toBeDefined()
  await ui.unmount()
})
