export type WindowKey = 'fiveHour' | 'weekly'

export type LimitWindow = {
  percent: number
  resetsAt?: number
}

export type Limits = Partial<Record<WindowKey, LimitWindow>>

export type TurnDelta = Record<WindowKey, number | null>

export type TurnRecord = {
  turnId: string
  promptKey: string
  tokens: number
  delta?: TurnDelta
}

export type Snapshot = {
  limits: Limits
}

declare module 'claude-code' {
  interface PluginState {
    'msg-usage': {
      turns: Shaped<TurnRecord[]>
      snapshot: Shaped<Snapshot | null>
    }
  }
}
