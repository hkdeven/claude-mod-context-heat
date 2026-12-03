// endedAt: when the work the estimate covers ended; the clock stops there.
// covers: the ids of the agents and background commands the estimate's own turn started; it runs on until
// they end.
// turn: the main turn the estimate was stated in; only launches in that turn are covered.
export type HeatEta = { minutes: number; startedAt: number; endedAt?: number; covers?: string[]; turn?: string }
export type HeatTask = { id: string; kind: string; at: number }
export type HeatAgent = { id: string; description: string; startedAt: number }
export type HeatAgentEta = { minutes: number; at: number }
// One agent or background command the main loop started, with the estimate it keeps for its whole life.
// startedAt: when it started; the elapsed time counts from here. turn: the main turn that started it.
// minutes: the estimate it keeps (its turn's, else the last one stated before it), null where none was ever
// given. from: when that estimate's clock started. isFallback: the minutes came from an earlier turn.
export type HeatWork = {
  id: string
  kind: string
  startedAt: number
  turn?: string
  minutes: number | null
  from: number | null
  isFallback?: boolean
}
// tool: the tool the call asks about; absent on waits saved by an earlier version.
export type HeatWait = { kind: 'question' | 'permission'; since: number; id: string; loop: string | null; tool?: string }
export type HeatCache = { at: number; ttlMinutes: number }

declare module 'claude-code' {
  interface PluginState {
    'context-heat': {
      tokens: number
      agents: number
      eta: HeatEta | null
      clock: number
      tasks: HeatTask[]
      crew: HeatAgent[]
      agentEtas: Record<string, HeatAgentEta>
      listOpen: boolean
      waits: HeatWait[]
      cache: HeatCache | null
      compactions: number
      pullRequest: number | null
      nudged: boolean
      busySince: number | null
      work: HeatWork[]
      lastEstimate: number | null
      title: string
    }
  }
}
