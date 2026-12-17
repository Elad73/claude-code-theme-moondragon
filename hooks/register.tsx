// MoonDragon: an animated dragon-sanctuary look for the desktop app's Code tab,
// with a live dashboard pane, a summary band above the prompt and /moondragon.
//
// One module owns everything: the look ($.theme), the backdrop scene, the
// pane, the band and the data. Data is read, never written: the session's own
// usage figures, the agent list, `git status` (local, no fetch) and the tail of
// recent transcript files for their titles.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeSetArgs, ThemeStyle } from 'claude-code'

import type { AgentSnap, GitSnap, Live, Prefs, SessionCard, TaskItem, UsageSnap, View, Work } from '../types'
import { RING_BODY, RING_BOX, SCENE_CALM, SCENE_FULL, SCENE_STILL } from './art'
import {
  ago,
  clock,
  contextView,
  isTestCommand,
  orderSessions,
  parseGit,
  portraitFor,
  primaryWindows,
  projectName,
  readSessionTail,
  readTestRun,
  ringSvg,
  span,
  taskCounts,
  tokens,
  windowName,
} from './data'
import { makeColors } from './make-colors.js'

type $ = EngineInterface

const PLUGIN = 'moondragon'
const PANE = 'moondragon'

export const DEFAULT_PREFS: Prefs = {
  isOn: true,
  motion: 'full',
  dim: 1,
  isCompact: false,
  showBand: true,
  showSessions: true,
  showUsage: true,
  showIndicators: true,
  autoOpen: true,
  autoRefresh: true,
}
const EMPTY_WORK: Work = { toolCalls: 0, turns: 0, tasks: [], compactions: 0 }

const prefs = atom({ plugin: 'moondragon', key: 'prefs' } as const, DEFAULT_PREFS, { shape: 'prefs-1' })
const usage = atom({ plugin: 'moondragon', key: 'usage' } as const, null, { shape: 'usage-1' })
const live = atom({ plugin: 'moondragon', key: 'live' } as const, { status: 'unknown' } as Live, { shape: 'live-1' })
const work = atom({ plugin: 'moondragon', key: 'work' } as const, EMPTY_WORK, { shape: 'work-1' })
const git = atom({ plugin: 'moondragon', key: 'git' } as const, null, { shape: 'git-1' })
const sessions = atom({ plugin: 'moondragon', key: 'sessions' } as const, null, { shape: 'sessions-1' })
const agents = atom({ plugin: 'moondragon', key: 'agents' } as const, [] as AgentSnap[], { shape: 'agents-1' })
const view = atom({ plugin: 'moondragon', key: 'view' } as const, { isSettings: false, open: [] } as View, { shape: 'view-1' })

// ---------------------------------------------------------------- the look

const PALETTE = makeColors({
  label: 'MoonDragon',
  only: 'dark',
  roles: { accent: '#A78BFA', danger: '#FDA4AF', success: '#86EFAC', warning: '#FBBF24', pro: '#C4B5FD' },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#15101F',
        'surface-1': '#1C1529',
        'surface-2': '#251C36',
        'surface-3': '#2B2140',
        'text-primary': '#F5EEFF',
        'text-secondary': '#DCCDEF',
        'text-muted': '#C3B3D7',
      },
    },
    git: { added: '#86EFAC', removed: '#FDA4AF', modified: '#FBBF24', merged: '#A78BFA' },
  },
})

const GLASS = [0.12, 0.3, 0.48, 0.66]

const STYLE: ThemeStyle = {
  Text: { color: '#F5EEFF', lineHeight: 22, fontSize: 15 },
  Heading: { color: '#E9D5FF', fontFamily: ['serif'], fontWeight: 'semibold' },
  UserMessage: {
    backgroundColor: '#2E2343',
    color: '#F5EEFF',
    radius: 14,
    borderColor: '#5B4685',
    borderWidth: 1,
    padding: 12,
    shadow: { x: 0, y: 4, blur: 14, color: '#0006' },
  },
  AssistantMessage: {
    backgroundColor: '#1E172C',
    color: '#F5EEFF',
    radius: 14,
    borderColor: '#3A2A50',
    borderWidth: 1,
    padding: 14,
  },
  ToolUse: { color: '#DCCDEF', backgroundColor: '#1A1426', radius: 10, borderColor: '#3A2A50', borderWidth: 1, paddingX: 8 },
}

function lookFor(p: Prefs): ThemeSetArgs {
  return {
    colors: PALETTE.theme,
    backdrop: {
      scene: `moondragon-${p.motion}`,
      glass: { blur: 10, tint: '#15101F', opacity: GLASS[Math.max(0, Math.min(3, p.dim))] },
    },
    style: STYLE,
  }
}

async function applyLook($: $, p: Prefs): Promise<string | undefined> {
  if (!p.isOn) {
    await $.theme.clear()
    return undefined
  }
  const look = lookFor(p)
  try {
    const set = await $.theme.set(look)
    return set.isDrawn ? undefined : set.reason
  } catch (error) {
    // An older build may refuse `style`: keep the colors and the scene.
    $.ui.log(`${PLUGIN}: look set without message styles (${String(error).slice(0, 160)})`)
    const set = await $.theme.set({ colors: look.colors, backdrop: look.backdrop })
    return set.isDrawn ? undefined : set.reason
  }
}

const SCENES: Record<string, string> = {
  'moondragon-full': SCENE_FULL,
  'moondragon-calm': SCENE_CALM,
  'moondragon-still': SCENE_STILL,
}

// ---------------------------------------------------------------- artwork

const ART_FILES = [
  'mark',
  'portrait-amethyst',
  'portrait-ember',
  'portrait-goldhorn',
  'portrait-midnight',
  'portrait-silver',
  'portrait-sleeping-familiar',
  'card-agents',
  'card-tasks',
  'card-git',
  'card-testing',
  'card-session-stats',
  'card-context-health',
] as const
type ArtName = (typeof ART_FILES)[number]
// Base64 PNGs read once from the mod's own assets folder; a reload reads again.
const art: Partial<Record<ArtName, string>> = {}

async function loadArt($: $) {
  await Promise.all(
    ART_FILES.map(async name => {
      if (art[name] !== undefined) return
      try {
        const bytes = await $.fs.read(`${$.plugin.root}/assets/${name}.png`, { as: 'bytes' })
        art[name] = bytes.base64
      } catch {
        // A missing picture draws its words instead.
      }
    }),
  )
}

// ---------------------------------------------------------------- data adapters

let lastBreakdownAt = 0
let lastRingPercent = 0
let gitTimer: { cancel: () => void } | undefined
let sessionsTimer: { cancel: () => void } | undefined
let sessionsAt = 0
let isScanning = false

async function refreshBreakdown($: $, force = false) {
  const now = await $.clock.now()
  if (!force && now - lastBreakdownAt < 120_000) return
  lastBreakdownAt = now
  try {
    // "summary" estimates locally: no token-count requests, no model calls.
    const u = await $.session.usage({ breakdown: 'summary' })
    const b = u.context.breakdown
    await update($, usage, old => ({
      ...(old ?? { rateLimits: [], window: u.context.window, measuredAt: now }),
      tokens: u.context.tokens ?? old?.tokens,
      window: u.context.window,
      percent: u.context.percent ?? old?.percent,
      rateLimits: u.rateLimits.length > 0 ? u.rateLimits.map(w => ({ kind: w.kind, percentUsed: w.percentUsed, resetsAt: w.resetsAt })) : (old?.rateLimits ?? []),
      threshold: b?.autoCompactThreshold,
      isAutoCompactEnabled: b?.isAutoCompactEnabled,
      compactWindow: b?.rawMaxTokens,
      categories: b?.categories
        .filter(c => c.kind === 'used' && c.tokens > 0)
        .map(c => ({ name: c.name, tokens: c.tokens, kind: c.kind })),
      measuredAt: now,
      breakdownAt: now,
    }))
  } catch (error) {
    $.ui.log(`${PLUGIN}: context breakdown unavailable (${String(error).slice(0, 120)})`)
  }
}

async function refreshGit($: $) {
  const now = await $.clock.now()
  const repo = await $.session.repo().catch(() => null)
  if (repo === null) {
    await update($, git, () => ({ isRepo: false, added: 0, modified: 0, deleted: 0, untracked: 0, linesAdded: 0, linesRemoved: 0, at: now }))
    return
  }
  // Read-only, local: no fetch, and no optional index lock.
  const env = { GIT_OPTIONAL_LOCKS: '0' }
  try {
    const status = await $.process.run(['git', 'status', '--porcelain=v2', '--branch'], { cwd: repo.root, env, timeoutMs: 6000 })
    if (status.exitCode !== 0) throw new Error(status.stderr.slice(0, 120))
    let numstat = await $.process.run(['git', 'diff', '--numstat', 'HEAD'], { cwd: repo.root, env, timeoutMs: 6000 })
    if (numstat.exitCode !== 0) numstat = await $.process.run(['git', 'diff', '--numstat'], { cwd: repo.root, env, timeoutMs: 6000 })
    const snap = parseGit(status.stdout, numstat.stdout, now)
    await update($, git, () => snap)
  } catch (error) {
    await update($, git, () => ({
      isRepo: true,
      added: 0,
      modified: 0,
      deleted: 0,
      untracked: 0,
      linesAdded: 0,
      linesRemoved: 0,
      at: now,
      error: String(error).slice(0, 120),
    }))
  }
}

/** Coalesces bursts of edits into one `git status` a few seconds later. */
function scheduleGit($: $) {
  gitTimer?.cancel()
  gitTimer = $.clock.after(3000, () => {
    gitTimer = undefined
    void refreshGit($)
  })
}

async function refreshAgents($: $) {
  try {
    const list = await $.agent.list()
    await update($, agents, () =>
      list.slice(-12).map(a => ({ id: a.id, label: (a.name ?? a.label ?? a.description ?? a.type).slice(0, 48), status: a.status })),
    )
  } catch {
    // No agent list on this host.
  }
}

async function scanSessions($: $, force = false) {
  const now = await $.clock.now()
  if (isScanning || (!force && now - sessionsAt < 45_000)) return
  isScanning = true
  sessionsAt = now
  try {
    const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
    if (home === undefined) return
    const root = `${home.replace(/[\\/]$/, '')}/.claude/projects`
    const currentId = await $.session.id()
    const dirs = (await $.fs.list(root)).filter(d => d.kind === 'dir')
    const files: { path: string; id: string; dir: string; size: number; mtime: number }[] = []
    for (const dir of dirs) {
      const entries = await $.fs.list(`${root}/${dir.name}`).catch(() => [])
      for (const f of entries) {
        if (f.kind === 'file' && f.name.endsWith('.jsonl')) {
          files.push({ path: `${root}/${dir.name}/${f.name}`, id: f.name.slice(0, -6), dir: dir.name, size: f.size, mtime: f.mtimeMs })
        }
      }
    }
    files.sort((a, b) => b.mtime - a.mtime)
    const cards: SessionCard[] = []
    for (const f of files.slice(0, 8)) {
      const length = Math.min(f.size, 48_000)
      let facts: ReturnType<typeof readSessionTail> = {}
      try {
        const tail = await $.fs.read(f.path, { offset: f.size - length, length })
        facts = readSessionTail(tail)
      } catch {
        // Unreadable: the card keeps the folder's name.
      }
      const project = projectName(facts.cwd, f.dir)
      cards.push({
        id: f.id,
        title: facts.title ?? project,
        project,
        branch: facts.branch === 'HEAD' ? undefined : facts.branch,
        lastActive: f.mtime,
        isCurrent: f.id === currentId,
        portrait: portraitFor(facts.cwd ?? f.dir),
      })
    }
    await update($, sessions, () => orderSessions(cards, 5))
  } catch (error) {
    $.ui.log(`${PLUGIN}: recent sessions unavailable (${String(error).slice(0, 120)})`)
    await update($, sessions, old => old ?? [])
  } finally {
    isScanning = false
  }
}

async function refreshAll($: $) {
  await Promise.all([refreshBreakdown($, true), refreshGit($), refreshAgents($), scanSessions($, true)])
  const model = await $.session.model().catch(() => undefined)
  await update($, live, old => ({ ...old, model }))
}

function startTimers($: $, p: Prefs) {
  sessionsTimer?.cancel()
  sessionsTimer = undefined
  if (p.isOn && p.autoRefresh) {
    // Light: a directory listing and a few small tail reads, once a minute.
    sessionsTimer = $.clock.every(60_000, () => void scanSessions($))
  }
}

// ---------------------------------------------------------------- drawing

const C = {
  text: '#F5EEFF',
  muted: '#C3B3D7',
  lavender: '#A78BFA',
  lilac: '#E9D5FF',
  violet: '#7C3AED',
  amber: '#FBBF24',
  green: '#86EFAC',
  rose: '#FDA4AF',
  glass: '#251C36',
  line: '#3A2A50',
}

type Label = { text: string; color: string }
const UNKNOWN_STATE: Label = { text: 'State unknown', color: C.muted }
const STATE_LABEL: Record<string, Label | undefined> = {
  busy: { text: 'Working', color: C.green },
  waiting: { text: 'Waiting for you', color: C.amber },
  idle: { text: 'Idle', color: C.lavender },
}

function stateOf(l: Live): Label {
  const s = STATE_LABEL[l.status] ?? UNKNOWN_STATE
  if (l.status === 'waiting' && l.waitingFor !== undefined) return { ...s, text: `Waiting: ${l.waitingFor}` }
  if (l.status === 'idle' && l.lastTurnFailed) return { text: 'Last turn failed', color: C.rose }
  return s
}

function resetText(resetsAt: string | undefined, now: number): string {
  if (resetsAt === undefined) return 'reset time not reported'
  const at = Date.parse(resetsAt)
  if (!Number.isFinite(at)) return 'reset time not reported'
  return at <= now ? 'resetting now' : `resets in ${span(at - now)} · ${clock(at)}`
}

type El = ReturnType<typeof h>

async function savePrefs($: $, p: Prefs) {
  await update($, prefs, () => p)
  await $.store.set('prefs', p)
  const why = await applyLook($, p)
  if (why !== undefined) $.ui.status(`MoonDragon: ${why}`)
  else $.ui.status(undefined)
  startTimers($, p)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function settingsView($: $, Box: any, Text: any, Button: any, p: Prefs) {
  const set = (patch: Partial<Prefs>) => savePrefs($, { ...p, ...patch })
  const MOTION: Prefs['motion'][] = ['full', 'calm', 'still']
  const DIM = ['Clear', 'Soft', 'Dim', 'Dark']
  const row = (key: string, label: string, value: string, onPress: () => unknown) => (
    <Box key={`row-${key}`} flexDirection="row" gap={1} alignItems="center">
      <Box flexGrow={1}>
        <Text color={C.text}>{label}</Text>
      </Box>
      <Button key={`set-${key}`} label={value} onPress={onPress} />
    </Box>
  )
  const onOff = (b: boolean) => (b ? 'Shown' : 'Hidden')
  return (
    <Box flexDirection="column" gap={1} paddingX={1}>
      <Box flexDirection="row" alignItems="center">
        <Box flexGrow={1}>
          <Text color={C.lilac} size="title" weight="semibold">MoonDragon settings</Text>
        </Box>
        <Button key="md-back" plain label="Done" onPress={() => update($, view, x => ({ ...x, isSettings: false }))} />
      </Box>
      <Text color={C.muted} size="footnote">Saved for every session and project on this computer.</Text>
      {row('motion', 'Backdrop motion', p.motion === 'full' ? 'Full' : p.motion === 'calm' ? 'Calm' : 'Still', () =>
        set({ motion: MOTION[(MOTION.indexOf(p.motion) + 1) % MOTION.length] }),
      )}
      {row('dim', 'Backdrop veil', DIM[p.dim] ?? 'Soft', () => set({ dim: (p.dim + 1) % 4 }))}
      {row('layout', 'Dashboard layout', p.isCompact ? 'Compact' : 'Expanded', () => set({ isCompact: !p.isCompact }))}
      {row('band', 'Summary above the prompt', onOff(p.showBand), () => set({ showBand: !p.showBand }))}
      {row('usage', 'Plan usage', onOff(p.showUsage), () => set({ showUsage: !p.showUsage }))}
      {row('sessions', 'Recent sessions', onOff(p.showSessions), () => set({ showSessions: !p.showSessions }))}
      {row('ind', 'Agents, tasks, Git and more', onOff(p.showIndicators), () => set({ showIndicators: !p.showIndicators }))}
      {row('auto', 'Open as a widget at start', p.autoOpen ? 'Yes' : 'No', () => set({ autoOpen: !p.autoOpen }))}
      {row('refresh', 'Refresh sessions every minute', p.autoRefresh ? 'Yes' : 'No', () => set({ autoRefresh: !p.autoRefresh }))}
      <Box flexDirection="row" gap={1}>
        <Button key="md-off" label="Turn MoonDragon off" onPress={() => savePrefs($, { ...p, isOn: false })} />
        <Button key="md-reset" plain label="Reset to defaults" onPress={() => savePrefs($, { ...DEFAULT_PREFS })} />
      </Box>
    </Box>
  )
}


export const register: Register = on => {
  // ---------------- session start: look, art, commands, first readings
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const stored = (await $.store.get('prefs')) as Partial<Prefs> | undefined
    const p: Prefs = { ...DEFAULT_PREFS, ...(stored ?? {}) }
    await update($, prefs, () => p)

    const unpainted = PALETTE.problems.find(line => line.startsWith("Desktop won't paint"))
    if (unpainted !== undefined) $.ui.log(`${PLUGIN}: ${unpainted}`)

    await $.command.register({
      name: 'moondragon',
      description: 'MoonDragon dashboard. Also: on, off, settings, refresh',
      argumentHint: '[on|off|settings|refresh]',
    })
    await loadArt($)
    const why = await applyLook($, p)
    if (why !== undefined) $.ui.status(`MoonDragon: ${why}`)
    if (p.isOn) {
      void refreshAll($)
      startTimers($, p)
      const surfaces = await $.session.surfaces()
      if (p.autoOpen && surfaces.includes('desktop')) {
        void $.ui.open({ id: PANE, title: 'MoonDragon', placement: 'widget' })
      }
    }
    return result
  })

  // ---------------- commands
  on('command.run', { command: 'moondragon' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    const p = await read($, prefs)
    if (arg === 'off') {
      const next = { ...p, isOn: false }
      await savePrefs($, next)
      await $.ui.close({ id: PANE }).catch(() => undefined)
      return { text: 'MoonDragon is off: the app’s own look is back and its readings have stopped. /moondragon on brings it back.' }
    }
    if (arg === 'on') {
      await savePrefs($, { ...p, isOn: true })
      void refreshAll($)
      await $.ui.open({ id: PANE, title: 'MoonDragon' })
      return { text: 'MoonDragon is on.' }
    }
    if (arg === 'refresh') {
      if (!p.isOn) return { text: 'MoonDragon is off. /moondragon on first.' }
      await refreshAll($)
      return { text: 'MoonDragon refreshed its readings.' }
    }
    if (arg === 'settings') {
      if (!p.isOn) await savePrefs($, { ...p, isOn: true })
      await update($, view, v => ({ ...v, isSettings: true }))
      await $.ui.open({ id: PANE, title: 'MoonDragon' })
      return { text: 'MoonDragon settings are open in its pane.' }
    }
    if (arg !== '') return { text: `Unknown option "${arg}". Use /moondragon, /moondragon on, off, settings or refresh.` }
    if (!p.isOn) await savePrefs($, { ...p, isOn: true })
    await update($, view, v => ({ ...v, isSettings: false }))
    const opened = await $.ui.open({ id: PANE, title: 'MoonDragon' })
    void refreshAll($)
    return { text: opened.isPlaced ? 'MoonDragon dashboard opened.' : `The dashboard could not be placed here: ${'reason' in opened ? String(opened.reason) : 'no surface draws panes'}.` }
  })


  // ---------------- live readings
  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    const now = await $.clock.now()
    await update($, usage, old => ({
      ...(old ?? {}),
      tokens: e.context.tokens,
      window: e.context.window,
      percent: e.context.percent,
      rateLimits: e.rateLimits.map(w => ({ kind: w.kind, percentUsed: w.percentUsed, resetsAt: w.resetsAt })),
      measuredAt: now,
    }))
    if ((await read($, usage))?.threshold === undefined) void refreshBreakdown($)
    return result
  })

  on('session.state', async ($, e, next) => {
    const result = await next(e)
    await update($, live, old => ({ ...old, status: e.status, waitingFor: e.waitingFor }))
    return result
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.trigger !== 'precompute' && e.agentId === undefined && result.skip === undefined) {
      const now = await $.clock.now()
      await update($, work, w => ({
        ...w,
        compactions: w.compactions + 1,
        lastCompactAt: now,
        lastCompactBefore: result.tokensBefore,
        lastCompactAfter: result.tokensAfter,
      }))
      void refreshBreakdown($, true)
    }
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      const failed = 'reason' in e && (e.reason === 'refusal' || e.reason === 'error')
      await update($, work, w => ({ ...w, turns: w.turns + 1 }))
      await update($, live, old => ({ ...old, lastTurnFailed: failed }))
      if ((await read($, prefs)).isOn) {
        scheduleGit($)
        void refreshAgents($)
        void refreshBreakdown($)
        void scanSessions($)
      }
    } else {
      void refreshAgents($)
    }
    return result
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId !== undefined) return ran
    const isOk = ran.deny === undefined && ran.isError !== true
    const now = await $.clock.now()
    const tool = String(e.tool)
    let tasks: TaskItem[] | undefined
    let source: Work['tasksSource']
    let completedNow = false

    if (e.tool === 'TodoWrite' && isOk) {
      tasks = e.todos.map((t, i) => ({ id: String(i), subject: t.content.slice(0, 80), status: t.status }))
      source = 'todo'
    }
    const w = await read($, work)
    if (e.tool === 'TaskCreate' && isOk) {
      const id = (ran.result as { task?: { id?: string } } | undefined)?.task?.id ?? `t${w.tasks.length + 1}`
      tasks = [...(w.tasksSource === 'task' ? w.tasks : []), { id, subject: e.subject.slice(0, 80), status: 'pending' }]
      source = 'task'
    }
    if (e.tool === 'TaskUpdate' && isOk && w.tasksSource === 'task') {
      tasks = w.tasks.map(t => (t.id === e.taskId ? { ...t, status: e.status ?? t.status, subject: e.subject?.slice(0, 80) ?? t.subject } : t))
      source = 'task'
    }
    if (tasks !== undefined) {
      completedNow = taskCounts(tasks).completed > taskCounts(w.tasks).completed
    }
    let lastTest = w.lastTest
    if (e.tool === 'Bash' && ran.deny === undefined && isTestCommand(e.command)) {
      lastTest = readTestRun(e.command, ran.text ?? '', ran.isError === true, now)
    }
    await update($, work, old => ({
      ...old,
      toolCalls: old.toolCalls + 1,
      tasks: tasks ?? old.tasks,
      tasksSource: source ?? old.tasksSource,
      lastTest,
      rippleAt: completedNow ? now : old.rippleAt,
    }))
    if (/^(Edit|Write|NotebookEdit|MultiEdit|Bash)$/.test(tool) && (await read($, prefs)).isOn) scheduleGit($)
    if (tool === 'Agent' || tool === 'Task') void refreshAgents($)
    return ran
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    gitTimer?.cancel()
    sessionsTimer?.cancel()
    return next(e)
  })

  // ---------------- the backdrop scene
  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    const scene = SCENES[e.props.scene]
    if (scene === undefined || e.props.plugin !== PLUGIN || (e.surface !== 'desktop' && e.surface !== 'mobile')) {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)
    return (
      <Svg
        source={scene}
        alt="MoonDragon sanctuary: a moonlit arch over misty amethyst peaks, a dragon gliding across the sky and a small dragon asleep on the ledge"
        isInteractive
      />
    )
  })

  // ---------------- the band above the prompt: the persistent summary
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const p = await read($, prefs)
    if (!p.isOn || !p.showBand || e.props.hasSurvey) return next(e)
    const u = await read($, usage)
    const l = await read($, live)
    const { Box, Text, Button } = $.ui.resolve(e)
    const ctx = contextView(u)
    const { fiveHour, weekly } = primaryWindows(u)
    const st = stateOf(l)
    const ctxColor = ctx.level === 'over' ? C.rose : ctx.level === 'near' ? C.amber : C.lilac
    return (
      <Box flexDirection="row" gap={2} alignItems="center" flexWrap="wrap">
        <Text color={C.lilac} weight="semibold">☾ MoonDragon</Text>
        <Text color={ctxColor} tabular>
          Context {ctx.isKnown ? `${Math.round(ctx.percent)}%` : '—'}
          {ctx.isKnown ? ` (${tokens(ctx.used)}/${tokens(ctx.window)})` : ''}
        </Text>
        <Text color={C.muted} tabular>5-hour {fiveHour ? `${Math.round(fiveHour.percentUsed)}%` : 'n/a'}</Text>
        <Text color={C.muted} tabular>Weekly {weekly ? `${Math.round(weekly.percentUsed)}%` : 'n/a'}</Text>
        {l.model !== undefined && <Text color={C.muted}>{l.model}</Text>}
        <Text color={st.color}>● {st.text}</Text>
        <Button key="md-open" plain label="Dashboard" onPress={() => void $.ui.open({ id: PANE, title: 'MoonDragon' })} />
      </Box>
    )
  })

  // ---------------- the dashboard pane
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Image, Progress } = ui
    const p = await read($, prefs)
    const u = await read($, usage)
    const l = await read($, live)
    const w = await read($, work)
    const g = await read($, git)
    const ss = await read($, sessions)
    const ag = await read($, agents)
    const v = await read($, view)
    const now = await $.clock.now()
    const isWidget = e.props.placement === 'widget'
    const cols = e.props.bodyColumns
    const isNarrow = cols < 44

    if (!p.isOn) {
      return (
        <Box flexDirection="column" gap={1} padding={1}>
          <Text color={C.muted}>MoonDragon is off. The app’s own look is showing.</Text>
          <Button key="md-on" variant="primary" label="Turn MoonDragon on" onPress={() => savePrefs($, { ...p, isOn: true }).then(() => refreshAll($))} />
        </Box>
      )
    }

    const ctx = contextView(u)
    const from = lastRingPercent
    lastRingPercent = ctx.percent
    const ringSource = (small: boolean) =>
      ringSvg({ body: RING_BODY, box: RING_BOX, view: ctx, from, isStill: p.motion === 'still', isSmall: small })
    const hasSvg = e.surface === 'desktop' || e.surface === 'mobile' || e.surface === 'vscode'
    const Svg = e.surface === 'desktop' || e.surface === 'mobile' || e.surface === 'vscode' ? $.ui.resolve(e).Svg : undefined
    const ring = (small: boolean) =>
      hasSvg && Svg !== undefined ? (
        <Svg
          key="md-ring"
          source={ringSource(small)}
          alt={
            ctx.isKnown
              ? `Context ${Math.round(ctx.percent)} percent: ${tokens(ctx.used)} of ${tokens(ctx.window)} tokens`
              : 'Context: no reading yet'
          }
          width={small ? 150 : 210}
          height={small ? 166 : 232}
          isInteractive={p.motion !== 'still'}
        />
      ) : (
        <Text color={C.lilac}>Context {ctx.isKnown ? `${Math.round(ctx.percent)}%` : '—'}</Text>
      )

    const { fiveHour, weekly, others } = primaryWindows(u)
    const bar = (label: string, win: { percentUsed: number; resetsAt?: string } | undefined, k: string) =>
      win === undefined ? (
        <Box key={k} flexDirection="column">
          <Text color={C.text} weight="medium">{label}</Text>
          <Text color={C.muted} size="footnote">Not reported for this account or provider yet.</Text>
        </Box>
      ) : (
        <Box key={k} flexDirection="column">
          <Progress
            label={label}
            value={Math.min(100, win.percentUsed)}
            max={100}
            valueText={`${Math.round(win.percentUsed)}% used · ${Math.max(0, 100 - Math.round(win.percentUsed))}% left`}
            color={win.percentUsed >= 90 ? C.rose : win.percentUsed >= 75 ? C.amber : C.lavender}
          />
          <Text color={C.muted} size="footnote">{resetText(win.resetsAt, now)}</Text>
        </Box>
      )
    const stale = u !== null && now - u.measuredAt > 15 * 60_000 ? `Last reading ${ago(u.measuredAt, now)}` : undefined
    const st = stateOf(l)

    if (isWidget) {
      return (
        <Box flexDirection="column" alignItems="center" gap={0}>
          {ring(true)}
          <Text color={C.muted} tabular size="footnote">
            5h {fiveHour ? `${Math.round(fiveHour.percentUsed)}%` : 'n/a'} · wk {weekly ? `${Math.round(weekly.percentUsed)}%` : 'n/a'}
          </Text>
          <Text color={st.color} size="footnote">● {st.text}</Text>
        </Box>
      )
    }

    const toggle = (id: string) => update($, view, x => ({ ...x, open: x.open.includes(id) ? x.open.filter(o => o !== id) : [...x.open, id] }))
    const isOpen = (id: string) => v.open.includes(id)
    const card = (
      id: string,
      pic: ArtName,
      title: string,
      summary: string,
      body: El | false,
      opens = true,
    ) => (
      <Box key={`card-${id}`} flexDirection="column" borderStyle="round" borderColor={C.line} backgroundColor={C.glass} paddingX={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          {!p.isCompact && art[pic] !== undefined && (
            <Image key={`img-${id}`} source={{ png: art[pic]! }} columns={isNarrow ? 10 : 14} rows={3} alt=" " />
          )}
          <Box flexDirection="column" flexGrow={1}>
            <Text color={C.text} weight="semibold">{title}</Text>
            <Text color={C.muted} size="footnote">{summary}</Text>
          </Box>
          {opens && body !== false && (
            <Button key={`more-${id}`} plain label={isOpen(id) ? 'Less' : 'More'} onPress={() => toggle(id)} />
          )}
        </Box>
        {isOpen(id) && body !== false && <Box flexDirection="column" paddingY={1}>{body}</Box>}
      </Box>
    )

    if (v.isSettings) return settingsView($, Box, Text, Button, p)

    // ----- indicators
    const running = ag.filter(a => a.status === 'running' || a.status === 'pending')
    const waiting = ag.filter(a => a.status === 'waiting')
    const agentSummary =
      ag.length === 0 ? 'No agents in this session' : `${running.length} running · ${waiting.length} waiting · ${ag.length - running.length - waiting.length} done`
    const tc = taskCounts(w.tasks)
    const taskSummary = tc.total === 0 ? 'No tracked tasks yet' : `${tc.completed} / ${tc.total} completed · ${tc.inProgress} in progress`
    const gitSummary =
      g === null
        ? 'Reading…'
        : !g.isRepo
          ? 'Not a Git repository'
          : g.error !== undefined
            ? `Git unavailable: ${g.error}`
            : `${g.branch ?? 'unknown branch'} · ${g.added + g.modified + g.deleted + g.untracked} changed${
                g.ahead !== undefined ? ` · ↑${g.ahead} ↓${g.behind ?? 0}` : g.hasUpstream === false ? ' · no upstream' : ''
              }`
    const testSummary =
      w.lastTest === undefined
        ? 'No test or build run seen this session'
        : `${w.lastTest.isPassed ? 'Passed' : 'Failed'} · ${ago(w.lastTest.at, now)}${
            w.lastTest.passed !== undefined ? ` · ${w.lastTest.passed} passed` : ''
          }${w.lastTest.failed !== undefined ? ` · ${w.lastTest.failed} failed` : ''}`

    return (
      <Box flexDirection="column" gap={1} paddingX={1}>
        {/* header */}
        <Box flexDirection="row" gap={1} alignItems="center">
          {art.mark !== undefined && <Image key="md-mark" source={{ png: art.mark }} columns={4} rows={2} alt=" " />}
          <Box flexDirection="column" flexGrow={1}>
            <Text color={C.lilac} size="title" weight="semibold">MoonDragon</Text>
            <Text color={C.muted} size="footnote">
              {l.model ?? 'model unknown'} · <Text color={st.color}>● {st.text}</Text>
            </Text>
          </Box>
          <Button key="md-refresh" plain label="Refresh" onPress={() => refreshAll($)} />
          <Button key="md-settings" plain label="Settings" onPress={() => update($, view, x => ({ ...x, isSettings: true }))} />
        </Box>

        {/* context */}
        <Box flexDirection={isNarrow ? 'column' : 'row'} gap={2} alignItems="center">
          {ring(false)}
          <Box flexDirection="column" gap={0} flexGrow={1}>
            <Text color={C.text} weight="semibold" size="heading">Context window</Text>
            {ctx.isKnown ? (
              <Text color={C.text} tabular>
                {tokens(ctx.used)} of {tokens(ctx.window)} tokens · {Math.round(ctx.percent)}%
              </Text>
            ) : (
              <Text color={C.muted}>No reading until the first reply of this session.</Text>
            )}
            {ctx.remaining !== undefined && <Text color={C.muted} tabular>{tokens(ctx.remaining)} free</Text>}
            {ctx.threshold !== undefined ? (
              <Text color={ctx.level === 'calm' ? C.muted : C.amber} tabular>
                Auto-compact at {tokens(ctx.threshold)}
                {ctx.untilCompact !== undefined ? ` · ${tokens(ctx.untilCompact)} to go` : ''} (amber mark)
              </Text>
            ) : (
              <Text color={C.muted}>{u?.isAutoCompactEnabled === false ? 'Auto-compact is off' : 'Compaction threshold unavailable'}</Text>
            )}
            {ctx.level !== 'calm' && <Text color={C.amber}>Nearing the compaction threshold. Nothing is compacted for you.</Text>}
            {stale !== undefined && <Text color={C.muted} size="footnote">{stale}</Text>}
          </Box>
        </Box>

        {/* usage limits */}
        {p.showUsage && (
          <Box flexDirection="column" gap={1} borderStyle="round" borderColor={C.line} backgroundColor={C.glass} paddingX={1}>
            <Text color={C.text} weight="semibold" size="heading">Plan usage</Text>
            {u === null || u.rateLimits.length === 0 ? (
              <Text color={C.muted}>
                No usage windows reported yet. They appear after a reply on a subscription; API-key and cloud-provider sessions have none.
              </Text>
            ) : (
              <Box flexDirection="column" gap={1}>
                {bar('5-hour window', fiveHour, 'u5')}
                {bar('Weekly window', weekly, 'u7')}
                {others.length > 0 && (
                  <Button key="md-more-limits" plain label={isOpen('limits') ? 'Hide other windows' : `Other windows (${others.length})`} onPress={() => toggle('limits')} />
                )}
                {isOpen('limits') && others.map((o, i) => bar(windowName(o.kind), o, `uo${i}`))}
              </Box>
            )}
          </Box>
        )}

        {/* recent sessions */}
        {p.showSessions && (
          <Box flexDirection="column" gap={1}>
            <Text color={C.text} weight="semibold" size="heading">Recent sessions</Text>
            {ss === null && <Text color={C.muted}>Reading…</Text>}
            {ss !== null && ss.length === 0 && <Text color={C.muted}>No sessions found on this computer.</Text>}
            {(ss ?? []).map(s => {
              const pic = `portrait-${s.portrait}` as ArtName
              const status: Label = s.isCurrent ? st : { text: `Last active ${ago(s.lastActive, now)}`, color: C.muted }
              return (
                <Box key={`s-${s.id}`} flexDirection="row" gap={1} alignItems="center" borderStyle="round" borderColor={s.isCurrent ? C.lavender : C.line} backgroundColor={C.glass} paddingX={1}>
                  {art[pic] !== undefined && <Image key={`p-${s.id}`} source={{ png: art[pic]! }} columns={5} rows={2} alt=" " />}
                  <Box flexDirection="column" flexGrow={1}>
                    <Text color={C.text} weight="medium" wrap="truncate-end">
                      {s.title}
                      {s.isCurrent ? <Text color={C.lavender}> · this session</Text> : ''}
                    </Text>
                    <Text color={C.muted} size="footnote" wrap="truncate-end">
                      {s.project}
                      {s.branch !== undefined ? ` · ${s.branch}` : ''}
                    </Text>
                    <Text color={status.color} size="footnote">● {status.text}</Text>
                  </Box>
                </Box>
              )
            })}
          </Box>
        )}

        {/* indicators */}
        {p.showIndicators && (
          <Box flexDirection="column" gap={1}>
            {card(
              'agents',
              'card-agents',
              'Agents',
              agentSummary,
              ag.length > 0 && (
                <Box flexDirection="column">
                  {ag.map(a => (
                    <Text key={`a-${a.id}`} color={a.status === 'waiting' ? C.amber : a.status === 'failed' ? C.rose : C.muted}>
                      {a.status} · {a.label}
                    </Text>
                  ))}
                </Box>
              ),
            )}
            {card(
              'tasks',
              'card-tasks',
              'Task progress',
              taskSummary,
              tc.total > 0 && (
                <Box flexDirection="column">
                  <Progress label="Completed" value={tc.completed} max={Math.max(1, tc.total)} valueText={`${tc.completed}/${tc.total}`} color={C.lavender} />
                  {w.tasks
                    .filter(t => t.status !== 'deleted')
                    .slice(0, 12)
                    .map(t => (
                      <Text key={`t-${t.id}`} color={t.status === 'completed' ? C.green : t.status === 'in_progress' ? C.lilac : C.muted}>
                        {t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '◐' : '○'} {t.subject}
                      </Text>
                    ))}
                </Box>
              ),
            )}
            {card(
              'git',
              'card-git',
              'Git status',
              gitSummary,
              g !== null && g.isRepo && g.error === undefined && (
                <Box flexDirection="column">
                  <Text color={C.muted} tabular>
                    {g.added} added · {g.modified} modified · {g.deleted} deleted · {g.untracked} untracked
                  </Text>
                  <Text color={C.muted} tabular>
                    <Text color={C.green}>+{g.linesAdded}</Text> <Text color={C.rose}>−{g.linesRemoved}</Text> lines in the working tree vs HEAD
                  </Text>
                  <Text color={C.muted} size="footnote">Read {ago(g.at, now)}. Ahead/behind is against the last fetch; nothing is fetched.</Text>
                </Box>
              ),
            )}
            {!p.isCompact && (
              <Box flexDirection="column" gap={1}>
                {card(
                  'tests',
                  'card-testing',
                  'Tests and builds',
                  testSummary,
                  w.lastTest !== undefined && (
                    <Text color={C.muted}>
                      {w.lastTest.command} · {clock(w.lastTest.at)}
                    </Text>
                  ),
                )}
                {card(
                  'stats',
                  'card-session-stats',
                  'Session stats',
                  `${w.turns} turns · ${w.toolCalls} tool calls`,
                  false,
                  false,
                )}
                {card(
                  'health',
                  'card-context-health',
                  'Context health',
                  w.compactions === 0
                    ? 'No compaction seen in this session'
                    : `${w.compactions} compaction${w.compactions === 1 ? '' : 's'} · last ${ago(w.lastCompactAt ?? now, now)}`,
                  (u?.categories?.length ?? 0) > 0 && (
                    <Box flexDirection="column">
                      {(u?.categories ?? [])
                        .slice()
                        .sort((a, b) => b.tokens - a.tokens)
                        .slice(0, 8)
                        .map(c => (
                          <Text key={`c-${c.name}`} color={C.muted} tabular>
                            {tokens(c.tokens)} · {c.name}
                          </Text>
                        ))}
                      <Text color={C.muted} size="footnote">
                        Estimated locally {u?.breakdownAt !== undefined ? ago(u.breakdownAt, now) : ''}; no model calls.
                      </Text>
                      {w.lastCompactBefore !== undefined && (
                        <Text color={C.muted} size="footnote">
                          Last compaction: {tokens(w.lastCompactBefore)} → {tokens(w.lastCompactAfter)}
                        </Text>
                      )}
                    </Box>
                  ),
                )}
              </Box>
            )}
          </Box>
        )}
      </Box>
    )
  })

}
