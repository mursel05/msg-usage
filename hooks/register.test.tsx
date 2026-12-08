import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionRateLimit, SessionUsage } from 'claude-code'

const PROMPT = 'Explain how the plan limits work for this account.'
const NOW = Date.parse('2098-12-31T21:46:00Z')
const FIVE_HOUR_RESET = '2099-01-01T00:00:00Z'
const WEEKLY_RESET = '2099-01-05T00:00:00Z'

const STEP_USAGE = {
  input_tokens: 1234,
  output_tokens: 567,
  cache_read_input_tokens: 40_000,
  cache_creation_input_tokens: 2000,
  model: 'claude-opus-5-5',
}

const BAND_PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 6,
  bodyColumns: 120,
  scroll: { offset: 0, bodyRows: 6 },
  view: {},
} as const

const besideProps = (floatColumns: number) => ({
  maxColumns: 20,
  floatRows: 8,
  floatColumns,
  isWorking: false,
  view: {},
})

const fiveHour = (percentUsed: number, resetsAt = FIVE_HOUR_RESET): SessionRateLimit => ({
  kind: 'five_hour',
  percentUsed,
  resetsAt,
})

const weekly = (percentUsed: number): SessionRateLimit => ({ kind: 'seven_day', percentUsed, resetsAt: WEEKLY_RESET })

const usageWith = (rateLimits: SessionRateLimit[]): SessionUsage => ({
  startedAt: 0,
  context: { window: 200_000, tokens: 50_000, percent: 25 },
  rateLimits,
  cost: { usd: 1.234 },
})

const engine = (on: On, initial: SessionRateLimit[]) => {
  let limits = initial
  on('clock.now', () => ({ value: NOW }))
  on('session.usage', () => ({ value: usageWith(limits) }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'Done.',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: STEP_USAGE,
    }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return (next: SessionRateLimit[]) => {
    limits = next
  }
}

const runTurn = async ($: Engine, turnId: string, text: string, afterSteps = () => {}, stepCount = 1) => {
  await $.turn.start({ turnId, text })
  for (let index = 0; index < stepCount; index++) {
    const stream = $.turn.step({ turnId, index, model: 'claude-opus-5-5', messageCount: 1 })
    for await (const chunk of stream) void chunk
    await stream.result
  }
  afterSteps()
  await $.turn.complete({ turnId, answer: 'Done.', durationMs: 1000, isAborted: false, reason: 'answer' })
}

const userLine = async (
  $: Engine,
  surface: 'terminal' | 'desktop' | 'mobile',
  text: string,
  origin: 'composer' | 'task-notification' = 'composer',
) => {
  const message = await $.ui.mount({
    plugin: 'msg-usage',
    surface,
    component: 'UserMessage',
    props: { text, origin: { kind: origin }, isExpanded: false },
  })
  const found = await message.find({ type: 'Text', text: /5h|token/ })
  await message.unmount()
  return found?.text
}

const mountCard = ($: Engine, surface: 'terminal' | 'desktop' | 'mobile', component: 'AbovePrompt' | 'BesidePrompt', floatColumns = 60) =>
  component === 'AbovePrompt'
    ? $.ui.mount({ plugin: 'msg-usage', surface, component, props: BAND_PROPS })
    : $.ui.mount({ plugin: 'msg-usage', surface, component, props: besideProps(floatColumns) })

for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
  test(`a message shows what its reply used, in the extension format, on ${surface}`, async ($, on) => {
    const setLimits = engine(on, [fiveHour(12), weekly(40)])
    await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(13), weekly(40)]), 2)
    expect(await userLine($, surface, PROMPT)).toBe('+1% 5h · +0% 7d · 88k token')
  })
}

test('the meter card floats beside the prompt on desktop and stands above it elsewhere', async ($, on) => {
  const setLimits = engine(on, [fiveHour(57), weekly(26)])
  await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(58), weekly(26)]))

  const beside = await mountCard($, 'desktop', 'BesidePrompt')
  expect((await beside.find({ type: 'Text', text: /^5h$/ }))?.text).toBe('5h')
  expect((await beside.find({ type: 'Text', text: /^7d$/ }))?.text).toBe('7d')
  expect((await beside.find({ type: 'Text', text: /58%/ }))?.text).toBe(' 58%')
  expect((await beside.find({ type: 'Text', text: /26%/ }))?.text).toBe(' 26%')
  expect((await beside.find({ type: 'Text', text: /^━+$/ }))?.text).toBe('━━━━━━')
  expect((await beside.find({ type: 'Text', text: /^━+$/ }))?.props.color).toBe('success')
  await beside.unmount()

  const desktopBand = await mountCard($, 'desktop', 'AbovePrompt')
  expect(await desktopBand.find({ type: 'Text', text: /^5h$/ })).toBeUndefined()
  await desktopBand.unmount()

  for (const surface of ['terminal', 'mobile'] as const) {
    const band = await mountCard($, surface, 'AbovePrompt')
    expect((await band.find({ type: 'Text', text: /58%/ }))?.text).toBe(' 58%')
    expect(await band.find({ type: 'Text', text: /token|kontekst|cost/ })).toBeUndefined()
    await band.unmount()
  }
})

test('a narrow window leaves the floating card out', async ($, on) => {
  engine(on, [fiveHour(10), weekly(20)])
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const beside = await mountCard($, 'desktop', 'BesidePrompt', 10)
  expect(await beside.find({ type: 'Text', text: /^5h$/ })).toBeUndefined()
  await beside.unmount()
})

test('bars turn amber from 70% and red from 90%', async ($, on) => {
  const setLimits = engine(on, [fiveHour(74), weekly(95)])
  await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(75), weekly(95)]))
  const card = await mountCard($, 'desktop', 'BesidePrompt')
  expect((await card.find({ type: 'Text', text: /^━{8}$/ }))?.props.color).toBe('warning')
  expect((await card.find({ type: 'Text', text: /^━{10}$/ }))?.props.color).toBe('error')
  await card.unmount()
})

test('a window past its reset time shows 0%', async ($, on) => {
  const setLimits = engine(on, [fiveHour(10), weekly(20)])
  await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(64, '2098-12-31T21:00:00Z'), weekly(20)]))
  const card = await mountCard($, 'terminal', 'AbovePrompt')
  expect((await card.find({ type: 'Text', text: /64%/ }))).toBeUndefined()
  expect((await card.find({ type: 'Text', text: /^\s*0%$/ }))?.text).toBe('  0%')
  await card.unmount()
})

test('the first reply of a session shows only tokens when nothing was measured before it', async ($, on) => {
  const setLimits = engine(on, [])
  await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(33), weekly(41)]))
  expect(await userLine($, 'terminal', PROMPT)).toBe('44k token')
})

test('a reply that opens a new 5-hour window is charged the new window’s percentage', async ($, on) => {
  const setLimits = engine(on, [fiveHour(90, '2098-12-31T21:00:00Z'), weekly(41)])
  await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(3, '2099-01-01T02:46:00Z'), weekly(41)]))
  expect(await userLine($, 'desktop', PROMPT)).toBe('+3% 5h · +0% 7d · 44k token')
})

test('a window that cannot be compared shows a dash', async ($, on) => {
  const setLimits = engine(on, [fiveHour(40), weekly(41)])
  await runTurn($, 't1', PROMPT, () => setLimits([fiveHour(2, '2099-01-01T05:00:00Z'), weekly(42)]))
  expect(await userLine($, 'desktop', PROMPT)).toBe('– 5h · +1% 7d · 44k token')
})

test('a prompt sent twice gets no line, since its rows cannot be told apart', async ($, on) => {
  engine(on, [fiveHour(10), weekly(20)])
  await runTurn($, 't1', 'davam et')
  await runTurn($, 't2', 'davam et')
  expect(await userLine($, 'terminal', 'davam et')).toBeUndefined()
})

test('a task notification row gets no line', async ($, on) => {
  engine(on, [fiveHour(10), weekly(20)])
  await runTurn($, 't1', PROMPT)
  expect(await userLine($, 'terminal', PROMPT, 'task-notification')).toBeUndefined()
})

test('without plan data the card shows dashes and messages show only tokens', async ($, on) => {
  engine(on, [])
  await runTurn($, 't1', PROMPT)
  expect(await userLine($, 'desktop', PROMPT)).toBe('44k token')
  const card = await mountCard($, 'desktop', 'BesidePrompt')
  expect((await card.find({ type: 'Text', text: /^\s*–$/ }))?.text).toBe('   –')
  expect(await card.find({ type: 'Text', text: /━/ })).toBeUndefined()
  await card.unmount()
})

test('a message from before the mod loaded is left as the engine draws it', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const message = await $.ui.mount({
    plugin: 'msg-usage',
    surface: 'desktop',
    component: 'UserMessage',
    props: { text: 'An old prompt.', origin: { kind: 'composer' }, isExpanded: false },
  })
  expect(await message.find({ type: 'Text', text: /5h|token/ })).toBeUndefined()
  expect((await message.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await message.unmount()
})
