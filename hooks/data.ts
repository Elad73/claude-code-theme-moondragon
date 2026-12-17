// Pure helpers: formatting, parsing and drawing math. Nothing here touches `$`,
// so the tests exercise it directly.
import type { GitSnap, SessionCard, TaskItem, TestRun, UsageSnap } from '../types'

export const PORTRAITS = ['amethyst', 'ember', 'goldhorn', 'midnight', 'silver'] as const

/** A stable portrait per project: the same folder always gets the same dragon. */
export function portraitFor(key: string): string {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return PORTRAITS[h % PORTRAITS.length] ?? 'amethyst'
}

export function tokens(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
  if (n >= 1000) return `${Math.round(n / 1000)}K`
  return String(Math.round(n))
}

export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 36) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export function clock(ms: number): string {
  try {
    return new Date(ms).toLocaleString(undefined, {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    const d = new Date(ms)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
}

const WINDOW_NAMES: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: 'Weekly',
  spend_limit: 'Spend limit',
}

export function windowName(kind: string): string {
  if (WINDOW_NAMES[kind] !== undefined) return WINDOW_NAMES[kind]
  return kind.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase())
}

/** The windows to show first: the 5-hour and weekly ones, in that order. */
export function primaryWindows(snap: UsageSnap | null) {
  const list = snap?.rateLimits ?? []
  return {
    fiveHour: list.find(w => w.kind === 'five_hour'),
    weekly: list.find(w => w.kind === 'seven_day'),
    others: list.filter(w => w.kind !== 'five_hour' && w.kind !== 'seven_day'),
  }
}

export type ContextView = {
  isKnown: boolean
  percent: number
  used?: number
  window: number
  remaining?: number
  threshold?: number
  untilCompact?: number
  /** Where the threshold sits on the ring, 0 to 1 of the window. */
  thresholdAt?: number
  level: 'calm' | 'near' | 'over'
}

export function contextView(snap: UsageSnap | null): ContextView {
  const window = snap?.window ?? 0
  const used = snap?.tokens
  const isKnown = used !== undefined && window > 0
  const percent = isKnown ? Math.max(0, Math.min(100, (used / window) * 100)) : 0
  const threshold = snap?.isAutoCompactEnabled === false ? undefined : snap?.threshold
  const view: ContextView = {
    isKnown,
    percent,
    used,
    window,
    remaining: isKnown ? Math.max(0, window - used) : undefined,
    threshold,
    level: 'calm',
  }
  if (threshold !== undefined && window > 0) {
    view.thresholdAt = Math.max(0, Math.min(1, threshold / window))
    if (used !== undefined) {
      view.untilCompact = Math.max(0, threshold - used)
      view.level = used >= threshold ? 'over' : used >= threshold * 0.9 ? 'near' : 'calm'
    }
  } else if (isKnown && percent >= 90) {
    view.level = 'near'
  }
  return view
}

/** git status --porcelain=v2 --branch, plus git diff --numstat. */
export function parseGit(status: string, numstat: string, at: number): GitSnap {
  const snap: GitSnap = {
    isRepo: true,
    added: 0,
    modified: 0,
    deleted: 0,
    untracked: 0,
    linesAdded: 0,
    linesRemoved: 0,
    at,
  }
  for (const line of status.split(/\r?\n/)) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14).trim()
      snap.branch = head === '(detached)' ? 'detached HEAD' : head
    } else if (line.startsWith('# branch.upstream ')) {
      snap.hasUpstream = true
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line)
      if (m) {
        snap.ahead = Number(m[1])
        snap.behind = Number(m[2])
      }
    } else if (line.startsWith('? ')) {
      snap.untracked++
    } else if (line.startsWith('1 ') || line.startsWith('2 ') || line.startsWith('u ')) {
      const xy = line.slice(2, 4)
      if (xy.includes('D')) snap.deleted++
      else if (xy.includes('A')) snap.added++
      else snap.modified++
    }
  }
  for (const line of numstat.split(/\r?\n/)) {
    const m = /^(\d+|-)\t(\d+|-)\t/.exec(line)
    if (!m) continue
    if (m[1] !== '-') snap.linesAdded += Number(m[1])
    if (m[2] !== '-') snap.linesRemoved += Number(m[2])
  }
  return snap
}

const TEST_COMMAND =
  /(^|[\s;&|(])((npm|pnpm|yarn|bun)\s+(run\s+)?(test|build|check|lint|typecheck)\b|npx\s+(vitest|jest|playwright|tsc)\b|pytest\b|py\s+-3\s+-m\s+pytest\b|python[0-9.]*\s+-m\s+(pytest|unittest)\b|vitest\b|jest\b|cargo\s+(test|build)\b|go\s+(test|build)\b|dotnet\s+(test|build)\b|mvn\s+(test|verify)\b|gradle\w*\s+(test|build)\b|tsc\b|claude\s+plugin\s+test\b)/

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command)
}

export function readTestRun(command: string, output: string, isError: boolean, at: number): TestRun {
  const run: TestRun = { command: (command.trim().split(/\r?\n/)[0] ?? '').slice(0, 80), isPassed: !isError, at }
  const tail = output.slice(-4000)
  const passed = /(\d+)\s+(passed|passing|pass\b)/i.exec(tail)
  const failed = /(\d+)\s+(failed|failing|fail\b)/i.exec(tail)
  if (passed) run.passed = Number(passed[1])
  if (failed) run.failed = Number(failed[1])
  if (run.failed !== undefined && run.failed > 0) run.isPassed = false
  return run
}

export function taskCounts(tasks: readonly TaskItem[]) {
  const live = tasks.filter(t => t.status !== 'deleted')
  return {
    total: live.length,
    completed: live.filter(t => t.status === 'completed').length,
    inProgress: live.filter(t => t.status === 'in_progress').length,
    pending: live.filter(t => t.status === 'pending').length,
  }
}

/**
 * Reads the end of a transcript file for the facts a session card needs: its
 * title, folder, branch and last timestamp. Reads only those record types; the
 * conversation's text is never kept.
 */
export function readSessionTail(tail: string): { title?: string; cwd?: string; branch?: string; at?: number } {
  const out: { title?: string; cwd?: string; branch?: string; at?: number } = {}
  const lines = tail.split('\n')
  for (let i = lines.length - 1; i >= 1; i--) {
    const line = lines[i] ?? ''
    if (line.length < 2 || line[0] !== '{') continue
    const isTitle = line.includes('"custom-title"') || line.includes('"agent-name"') || line.includes('"ai-title"')
    const needsMeta = out.cwd === undefined || out.at === undefined
    if (!isTitle && !needsMeta) {
      if (out.title !== undefined) break
      continue
    }
    let row: Record<string, unknown>
    try {
      row = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (out.title === undefined && isTitle) {
      const title = row.customTitle ?? row.agentName ?? row.aiTitle ?? row.title
      if (typeof title === 'string' && title.trim() !== '') out.title = title.trim().slice(0, 60)
    }
    if (out.cwd === undefined && typeof row.cwd === 'string') out.cwd = row.cwd
    if (out.branch === undefined && typeof row.gitBranch === 'string' && row.gitBranch !== '') out.branch = row.gitBranch
    if (out.at === undefined && typeof row.timestamp === 'string') {
      const at = Date.parse(row.timestamp)
      if (Number.isFinite(at)) out.at = at
    }
    if (out.title !== undefined && out.cwd !== undefined && out.at !== undefined) break
  }
  return out
}

export function projectName(cwd: string | undefined, dirName: string): string {
  if (cwd !== undefined) {
    const parts = cwd.split(/[\\/]/).filter(Boolean)
    const last = parts.at(-1) ?? cwd
    if (/^scratch-\d{4}-\d{2}-\d{2}/.test(last)) return 'Scratch session'
    return last
  }
  const parts = dirName.split('-').filter(Boolean)
  return parts.at(-1) ?? dirName
}

export function orderSessions(cards: SessionCard[], limit = 5): SessionCard[] {
  const seen = new Set<string>()
  const out: SessionCard[] = []
  for (const card of [...cards].sort((a, b) => b.lastActive - a.lastActive)) {
    if (seen.has(card.id)) continue
    seen.add(card.id)
    out.push(card)
    if (out.length === limit) break
  }
  return out
}

// ---------- The context ring, drawn as SVG over the traced dragon ----------

const esc = (s: string) => s.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] ?? c)

export function ringSvg(args: {
  body: string
  box: { width: number; height: number; cx: number; cy: number; inner: number }
  view: ContextView
  from: number
  isStill: boolean
  isSmall?: boolean
}): string {
  const { body, box, view, from, isStill } = args
  const r = box.inner - 9
  const c = 2 * Math.PI * r
  const to = view.isKnown ? view.percent / 100 : 0
  const dashTo = (c * (1 - to)).toFixed(1)
  const dashFrom = (c * (1 - Math.max(0, Math.min(1, from / 100)))).toFixed(1)
  const arc = view.level === 'over' ? '#FDA4AF' : view.level === 'near' ? '#FBBF24' : 'url(#arcg)'
  const end = to * 2 * Math.PI - Math.PI / 2
  const ex = (box.cx + r * Math.cos(end)).toFixed(1)
  const ey = (box.cy + r * Math.sin(end)).toFixed(1)
  let marker = ''
  if (view.thresholdAt !== undefined) {
    const a = view.thresholdAt * 2 * Math.PI - Math.PI / 2
    const x1 = (box.cx + (r - 9) * Math.cos(a)).toFixed(1)
    const y1 = (box.cy + (r - 9) * Math.sin(a)).toFixed(1)
    const x2 = (box.cx + (r + 9) * Math.cos(a)).toFixed(1)
    const y2 = (box.cy + (r + 9) * Math.sin(a)).toFixed(1)
    marker = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#FBBF24" stroke-width="3" stroke-linecap="round"/>`
  }
  const big = view.isKnown ? `${Math.round(view.percent)}%` : '—'
  const sub = view.isKnown ? `${tokens(view.used)} / ${tokens(view.window)}` : 'No reading yet'
  const anim = isStill
    ? ''
    : `.arc{animation:fill .6s ease-out}@keyframes fill{from{stroke-dashoffset:${dashFrom}}to{stroke-dashoffset:${dashTo}}}.glint{animation:glint 4.5s ease-in-out infinite}@keyframes glint{0%,100%{opacity:.35}50%{opacity:.95}}`
  const glint = view.isKnown && to > 0.005 ? `<circle class="glint" cx="${ex}" cy="${ey}" r="5" fill="#F5EEFF" opacity=".6"/>` : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box.width} ${box.height}" width="${box.width}" height="${box.height}">` +
    `<style>text{font-family:system-ui,"Segoe UI",sans-serif}${anim}</style>` +
    `<defs><linearGradient id="arcg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E9D5FF"/><stop offset="1" stop-color="#7C3AED"/></linearGradient>` +
    `<radialGradient id="core"><stop offset="0" stop-color="#251C36" stop-opacity=".95"/><stop offset="1" stop-color="#15101F" stop-opacity=".6"/></radialGradient></defs>` +
    `<circle cx="${box.cx}" cy="${box.cy}" r="${box.inner}" fill="url(#core)"/>` +
    body +
    `<circle cx="${box.cx}" cy="${box.cy}" r="${r}" fill="none" stroke="#3A2A50" stroke-width="7" opacity=".9"/>` +
    `<circle class="arc" cx="${box.cx}" cy="${box.cy}" r="${r}" fill="none" stroke="${arc}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${dashTo}" transform="rotate(-90 ${box.cx} ${box.cy})"/>` +
    marker +
    glint +
    `<text x="${box.cx}" y="${box.cy + 6}" text-anchor="middle" font-size="${args.isSmall ? 34 : 40}" font-weight="600" fill="#F5EEFF">${esc(big)}</text>` +
    `<text x="${box.cx}" y="${box.cy + 28}" text-anchor="middle" font-size="13" fill="#C3B3D7">${esc(sub)}</text>` +
    `<text x="${box.cx}" y="${box.cy + 44}" text-anchor="middle" font-size="11" fill="#C3B3D7">${view.isKnown ? 'tokens in context' : ''}</text>` +
    `</svg>`
  )
}
