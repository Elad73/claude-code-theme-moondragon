import { describe, expect, test } from 'claude-code/testing'

import {
  contextView,
  isTestCommand,
  orderSessions,
  parseGit,
  portraitFor,
  readSessionTail,
  readTestRun,
  ringSvg,
  taskCounts,
} from '../hooks/data'
import { RING_BODY, RING_BOX, SCENE_CALM, SCENE_FULL, SCENE_STILL } from '../hooks/art'

const SURFACES = ['terminal', 'desktop'] as const
const PANE = {
  plugin: 'moondragon',
  component: 'Pane',
  requestId: 'moondragon',
  props: {
    title: 'MoonDragon',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const
const BAND = { plugin: 'moondragon', component: 'AbovePrompt', props: { hasSurvey: false } } as const

const NOW = Date.parse('2029-12-31T10:00:00Z')
const MEASURE = {
  context: { tokens: 128_000, window: 200_000, percent: 64 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 32, resetsAt: '2030-01-01T10:00:00Z' },
    { kind: 'seven_day', percentUsed: 48.5, resetsAt: '2030-01-03T10:00:00Z' },
  ],
  changed: ['context', 'rateLimits'],
} as const

// ---------------------------------------------------------------- context math

describe('context meter', () => {
  test('0%, normal, near and over the threshold', () => {
    const base = { window: 200_000, rateLimits: [], measuredAt: 0, threshold: 160_000, isAutoCompactEnabled: true }
    const zero = contextView({ ...base, tokens: 0 })
    expect(zero.isKnown).toBe(true)
    expect(zero.percent).toBe(0)
    expect(zero.untilCompact).toBe(160_000)
    expect(zero.thresholdAt).toBe(0.8)

    const normal = contextView({ ...base, tokens: 128_000 })
    expect(normal.percent).toBe(64)
    expect(normal.remaining).toBe(72_000)
    expect(normal.level).toBe('calm')

    const near = contextView({ ...base, tokens: 150_000 })
    expect(near.level).toBe('near')
    expect(near.untilCompact).toBe(10_000)

    const over = contextView({ ...base, tokens: 170_000 })
    expect(over.level).toBe('over')
    expect(over.untilCompact).toBe(0)
  })

  test('unknown readings and a missing threshold are never invented', () => {
    const none = contextView(null)
    expect(none.isKnown).toBe(false)
    expect(none.threshold).toBeUndefined()
    const noThreshold = contextView({ window: 200_000, tokens: 50_000, rateLimits: [], measuredAt: 0 })
    expect(noThreshold.threshold).toBeUndefined()
    expect(noThreshold.thresholdAt).toBeUndefined()
    const off = contextView({ window: 200_000, tokens: 50_000, rateLimits: [], measuredAt: 0, threshold: 160_000, isAutoCompactEnabled: false })
    expect(off.threshold).toBeUndefined()
  })

  test('the ring arc and the threshold mark share one scale', () => {
    const v = contextView({ window: 200_000, tokens: 100_000, rateLimits: [], measuredAt: 0, threshold: 100_000, isAutoCompactEnabled: true })
    const svg = ringSvg({ body: RING_BODY, box: RING_BOX, view: v, from: 0, isStill: true })
    const r = RING_BOX.inner - 9
    const c = 2 * Math.PI * r
    // Half full: the dash offset is half the circumference.
    expect(svg).toContain(`stroke-dashoffset="${(c / 2).toFixed(1)}"`)
    // Threshold at 50% sits at the bottom of the ring (angle 90 degrees).
    expect(svg).toContain(`x1="${RING_BOX.cx.toFixed(1)}"`)
    expect(svg).toContain('>50%<')
    expect(svg.length).toBeLessThan(131_072)
    expect(svg).not.toContain('<image')
  })
})

// ---------------------------------------------------------------- scenes

test('every backdrop scene stays inside the engine limits', () => {
  for (const scene of [SCENE_FULL, SCENE_CALM, SCENE_STILL]) {
    expect(scene.length).toBeLessThan(110_000)
    expect(scene).not.toContain('<image')
    expect(scene).not.toContain('href')
    expect(scene).toContain('preserveAspectRatio="xMidYMid slice"')
  }
  expect(SCENE_STILL).not.toContain('animation')
  expect(SCENE_FULL).toContain('@keyframes glide')
})

// ---------------------------------------------------------------- git, tests, tasks

test('git status: dirty, clean and ahead/behind', () => {
  const status = [
    '# branch.oid abc',
    '# branch.head feature/x',
    '# branch.upstream origin/feature/x',
    '# branch.ab +2 -1',
    '1 .M N... 100644 100644 100644 a b src/a.ts',
    '1 A. N... 000000 100644 100644 a b src/new.ts',
    '1 D. N... 100644 000000 000000 a b src/old.ts',
    '? notes.md',
  ].join('\n')
  const snap = parseGit(status, '10\t2\tsrc/a.ts\n5\t0\tsrc/new.ts\n-\t-\timg.png\n', 1)
  expect(snap.branch).toBe('feature/x')
  expect(snap.ahead).toBe(2)
  expect(snap.behind).toBe(1)
  expect([snap.modified, snap.added, snap.deleted, snap.untracked]).toEqual([1, 1, 1, 1])
  expect([snap.linesAdded, snap.linesRemoved]).toEqual([15, 2])

  const clean = parseGit('# branch.oid abc\n# branch.head main\n', '', 1)
  expect(clean.added + clean.modified + clean.deleted + clean.untracked).toBe(0)
  expect(clean.ahead).toBeUndefined()
})

test('test and build runs are recognised and counted', () => {
  expect(isTestCommand('npm test')).toBe(true)
  expect(isTestCommand('cd app && npx vitest run')).toBe(true)
  expect(isTestCommand('py -3 -m pytest -q')).toBe(true)
  expect(isTestCommand('git status')).toBe(false)
  const run = readTestRun('npm test', 'Tests: 2 failed, 40 passed', false, 5)
  expect(run).toEqual({ command: 'npm test', isPassed: false, at: 5, passed: 40, failed: 2 })
})

test('task counts come only from tracked tasks', () => {
  expect(taskCounts([])).toEqual({ total: 0, completed: 0, inProgress: 0, pending: 0 })
  const c = taskCounts([
    { id: '1', subject: 'a', status: 'completed' },
    { id: '2', subject: 'b', status: 'in_progress' },
    { id: '3', subject: 'c', status: 'pending' },
    { id: '4', subject: 'd', status: 'deleted' },
  ])
  expect(c).toEqual({ total: 3, completed: 1, inProgress: 1, pending: 1 })
})

// ---------------------------------------------------------------- sessions

test('a transcript tail yields its title, folder and branch only', () => {
  const tail = [
    'partial line cut by the read',
    JSON.stringify({ type: 'user', cwd: 'C:\\Projects\\garden-app', gitBranch: 'main', timestamp: '2026-12-16T10:00:00Z', message: { content: 'secret words' } }),
    JSON.stringify({ type: 'custom-title', customTitle: 'Fix the login page', sessionId: 's1' }),
  ].join('\n')
  const facts = readSessionTail(tail)
  expect(facts).toEqual({ title: 'Fix the login page', cwd: 'C:\\Projects\\garden-app', branch: 'main', at: Date.parse('2026-12-16T10:00:00Z') })
  expect(JSON.stringify(facts)).not.toContain('secret')
})

test('sessions are ordered, deduplicated and cut to five; fewer is fine', () => {
  const card = (id: string, t: number) => ({ id, title: id, project: 'p', lastActive: t, isCurrent: false, portrait: 'ember' })
  const list = orderSessions([card('a', 1), card('b', 5), card('a', 9), card('c', 3), card('d', 4), card('e', 2), card('f', 7)])
  expect(list.map(s => s.id)).toEqual(['a', 'f', 'b', 'd', 'c'])
  expect(orderSessions([card('x', 1)]).length).toBe(1)
  // Stable portraits per project.
  expect(portraitFor('C:\\Projects\\garden-app')).toBe(portraitFor('C:\\Projects\\garden-app'))
})

// ---------------------------------------------------------------- drawing

test('the band shows live context and plan usage on every surface', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))
  await $.session.measure(MEASURE)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Context 64%/ }))?.text).toContain('128K/200K')
    expect(await ui.find({ type: 'Text', text: /5-hour 32%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Weekly 49%/ })).toBeDefined()
    await ui.unmount()
  }
})

test('before any reading, nothing is made up', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /Context —/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /5-hour n\/a/ })).toBeDefined()
    await ui.unmount()
    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await pane.find({ type: 'Text', text: /No usage windows reported yet/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /No tracked tasks yet/ })).toBeDefined()
    await pane.unmount()
  }
})

test('the dashboard shows the threshold, tasks and state', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: {
        tokens: 128_000,
        window: 200_000,
        percent: 64,
        breakdown: {
          categories: [{ name: 'Messages', tokens: 90_000, color: 'x', isDeferred: false, kind: 'used' }],
          totalTokens: 128_000,
          maxTokens: 200_000,
          rawMaxTokens: 200_000,
          autocompactSource: 'model',
          percentage: 64,
          gridRows: [],
          model: 'm',
          memoryFiles: [],
          mcpTools: [],
          agents: [],
          autoCompactThreshold: 167_000,
          isAutoCompactEnabled: true,
          apiUsage: null,
        },
      },
      rateLimits: MEASURE.rateLimits,
    },
  }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('tool.call', () => ({ result: {} }))
  await $.session.measure(MEASURE)
  await $.session.state({ status: 'busy' })
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Plan', status: 'completed', activeForm: 'Planning' },
      { content: 'Build', status: 'in_progress', activeForm: 'Building' },
      { content: 'Ship', status: 'pending', activeForm: 'Shipping' },
    ],
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /128K of 200K tokens · 64%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Auto-compact at 167K · 39K to go/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 \/ 3 completed · 1 in progress/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Working/ })).toBeDefined()
    await ui.unmount()
  }
})
