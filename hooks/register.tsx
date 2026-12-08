import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, Register, TurnUsage } from 'claude-code'

import type { Limits, LimitWindow, Snapshot, TurnDelta, TurnRecord, WindowKey } from '../types'

const KEY_EDGE = 200
const MAX_TURNS = 300
const BAR_CELLS = 10
const WARNING_PERCENT = 70
const CRITICAL_PERCENT = 90
const SAME_WINDOW_MS = 2 * 60 * 1000
const CARD_COLUMNS = 22

const turns = atom({ plugin: 'msg-usage', key: 'turns' } as const, [], { shape: 'turns-2' })
const snapshot = atom({ plugin: 'msg-usage', key: 'snapshot' } as const, null, {
  shape: 'snapshot-3',
})

const WINDOWS: readonly { key: WindowKey; kind: string; label: string }[] = [
  { key: 'fiveHour', kind: 'five_hour', label: '5h' },
  { key: 'weekly', kind: 'seven_day', label: '7d' },
]

const USER_ORIGINS = new Set(['composer', 'bridge', 'sdk'])

const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim()

const promptKey = (text: string): string => {
  const prompt = normalize(text)
  if (prompt.length <= KEY_EDGE * 2) return prompt
  return `${prompt.length}:${prompt.slice(0, KEY_EDGE)}:${prompt.slice(-KEY_EDGE)}`
}

const round1 = (n: number): number => Math.round(n * 10) / 10

const totalTokens = (usage: TurnUsage): number =>
  usage.input_tokens +
  usage.output_tokens +
  usage.cache_read_input_tokens +
  usage.cache_creation_input_tokens

const readLimits = async ($: EngineInterface): Promise<Limits> => {
  const usage = await $.session.usage()
  const limits: Limits = {}
  for (const window of WINDOWS) {
    const reading = usage.rateLimits.find(limit => limit.kind === window.kind)
    if (!reading) continue
    const resetsAt = reading.resetsAt ? Date.parse(reading.resetsAt) : Number.NaN
    limits[window.key] = Number.isNaN(resetsAt)
      ? { percent: reading.percentUsed }
      : { percent: reading.percentUsed, resetsAt }
  }
  return limits
}

const hasLimits = (limits: Limits): boolean => WINDOWS.some(window => limits[window.key] !== undefined)

const saveSnapshot = async ($: EngineInterface, limits: Limits): Promise<void> => {
  const fresh: Snapshot = { limits }
  await update($, snapshot, () => fresh)
}

const age = (window: LimitWindow | undefined, now: number): LimitWindow | undefined => {
  if (!window) return undefined
  return window.resetsAt !== undefined && window.resetsAt <= now ? { percent: 0 } : window
}

const windowDelta = (before: LimitWindow | undefined, after: LimitWindow | undefined, now: number): number | null => {
  const previous = age(before, now)
  if (!previous || !after) return null
  const isSameWindow =
    previous.resetsAt !== undefined &&
    after.resetsAt !== undefined &&
    Math.abs(previous.resetsAt - after.resetsAt) < SAME_WINDOW_MS
  if (isSameWindow) return round1(Math.max(0, after.percent - previous.percent))
  if (previous.percent === 0) return round1(after.percent)
  return null
}

const turnDelta = (before: Limits | undefined, after: Limits, now: number): TurnDelta => ({
  fiveHour: windowDelta(before?.fiveHour, after.fiveHour, now),
  weekly: windowDelta(before?.weekly, after.weekly, now),
})

const findTurn = (list: readonly TurnRecord[], text: string): TurnRecord | undefined => {
  const key = promptKey(text)
  if (key.length === 0) return undefined
  const matches = list.filter(turn => turn.promptKey === key)
  return matches.length === 1 ? matches[0] : undefined
}

const formatCount = (n: number): string => {
  if (n < 1000) return String(n)
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1)}M`
}

const formatDelta = (delta: number | null): string =>
  delta === null ? '–' : `+${Number.isInteger(delta) ? delta : delta.toFixed(1)}%`

const formatTurn = (turn: TurnRecord): string | undefined => {
  const parts: string[] = []
  const delta = turn.delta
  if (delta && (delta.fiveHour !== null || delta.weekly !== null)) {
    parts.push(WINDOWS.map(window => `${formatDelta(delta[window.key])} ${window.label}`).join(' · '))
  }
  if (turn.tokens > 0) parts.push(`${formatCount(turn.tokens)} token`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

const toneOf = (percent: number): 'success' | 'warning' | 'error' => {
  if (percent >= CRITICAL_PERCENT) return 'error'
  if (percent >= WARNING_PERCENT) return 'warning'
  return 'success'
}

const meterCard = ({ Box, Text }: ElementTable, limits: Limits, now: number) => (
  <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
    {WINDOWS.map(window => {
      const current = age(limits[window.key], now)
      const percent = current ? Math.min(100, Math.max(0, current.percent)) : undefined
      const filled = percent === undefined ? 0 : Math.round((percent / 100) * BAR_CELLS)
      return (
        <Box flexDirection="row" gap={1}>
          <Text dimColor>{window.label}</Text>
          <Box flexDirection="row">
            <Text color={percent === undefined ? undefined : toneOf(percent)}>{'━'.repeat(filled)}</Text>
            <Text dimColor>{'─'.repeat(BAR_CELLS - filled)}</Text>
          </Box>
          <Text bold>{(percent === undefined ? '–' : `${Math.round(percent)}%`).padStart(4)}</Text>
        </Box>
      )
    })}
  </Box>
)

export const register: Register = on => {
  const baselines = new Map<string, Limits>()

  on('session.start', async ($, e, next) => {
    const limits = await readLimits($)
    if (hasLimits(limits)) await saveSnapshot($, limits)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const limits = await readLimits($)
    baselines.set(e.turnId, limits)
    if (hasLimits(limits)) await saveSnapshot($, limits)
    const key = promptKey(e.text)
    if (key.length > 0) {
      const record: TurnRecord = { turnId: e.turnId, promptKey: key, tokens: 0 }
      await update($, turns, list => [...list, record].slice(-MAX_TURNS))
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const usage = result.usage
    if (usage && e.agentId === undefined) {
      const tokens = totalTokens(usage)
      await update($, turns, list =>
        list.map(turn => (turn.turnId === e.turnId ? { ...turn, tokens: turn.tokens + tokens } : turn)),
      )
      const limits = await readLimits($)
      if (hasLimits(limits)) await saveSnapshot($, limits)
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      const before = baselines.get(e.turnId)
      baselines.delete(e.turnId)
      const after = await readLimits($)
      if (hasLimits(after)) {
        const delta = turnDelta(before, after, await $.clock.now())
        await update($, turns, list => list.map(turn => (turn.turnId === e.turnId ? { ...turn, delta } : turn)))
        await saveSnapshot($, after)
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const body = await next(e)
    if (!USER_ORIGINS.has(e.props.origin.kind)) return body
    const turn = findTurn(await read($, turns), e.props.text)
    const line = turn ? formatTurn(turn) : undefined
    if (!line) return body
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {body}
        <Box flexDirection="row" justifyContent={e.surface === 'terminal' ? 'flex-start' : 'flex-end'} paddingLeft={e.surface === 'terminal' ? 2 : 0}>
          <Text dimColor>{line}</Text>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    if (e.props.floatColumns < CARD_COLUMNS) return next(e)
    const snap = await read($, snapshot)
    const ui = $.ui.resolve(e)
    const { Box } = ui
    return (
      <Box width={0}>
        <Box position="absolute" anchor="above" right={0}>
          {meterCard(ui, snap?.limits ?? {}, await $.clock.now())}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const hasFloatingCard = e.surface === 'desktop' || (e.surface === 'terminal' && e.viewport?.isFullscreen === true)
    if (e.props.hasSurvey || hasFloatingCard) return next(e)
    const snap = await read($, snapshot)
    const ui = $.ui.resolve(e)
    const { Box } = ui
    return (
      <Box flexDirection="row" justifyContent="flex-end">
        {meterCard(ui, snap?.limits ?? {}, await $.clock.now())}
      </Box>
    )
  })
}
