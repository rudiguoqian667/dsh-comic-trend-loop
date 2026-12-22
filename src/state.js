import fs from 'node:fs/promises'
import path from 'node:path'

const MAX_RUNS = 60
const MAX_SEEN = 400

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true })
  return dir
}

export function createState(dataDir, timezone = 'Asia/Shanghai') {
  const stateFile = path.join(dataDir, 'state.json')
  const data = {
    version: 1,
    timezone,
    lastRunDate: '',
    lastRunAt: '',
    lastFailureAt: '',
    running: false,
    runs: [],
    seen: [],
    errors: []
  }
  let dirty = false

  async function load() {
    try {
      const raw = JSON.parse(await fs.readFile(stateFile, 'utf8'))
      if (raw && typeof raw === 'object') {
        Object.assign(data, {
          lastRunDate: raw.lastRunDate || '',
          lastRunAt: raw.lastRunAt || '',
          lastFailureAt: raw.lastFailureAt || '',
          runs: Array.isArray(raw.runs) ? raw.runs.slice(0, MAX_RUNS) : [],
          seen: Array.isArray(raw.seen) ? raw.seen.slice(0, MAX_SEEN) : [],
          errors: Array.isArray(raw.errors) ? raw.errors.slice(0, 20) : []
        })
      }
    } catch (err) {
      if (err.code !== 'ENOENT') data.errors.push(`state load: ${err.message}`)
    }
  }

  async function save() {
    await ensureDir(dataDir)
    await fs.writeFile(stateFile, JSON.stringify({
      version: data.version,
      lastRunDate: data.lastRunDate,
      lastRunAt: data.lastRunAt,
      lastFailureAt: data.lastFailureAt,
      runs: data.runs.slice(0, MAX_RUNS),
      seen: data.seen.slice(0, MAX_SEEN),
      errors: data.errors.slice(0, 20)
    }, null, 2), 'utf8')
    dirty = false
  }

  async function recordRun(run) {
    data.runs.unshift({
      id: run.id,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      trigger: run.trigger,
      status: run.status,
      topic: run.topic?.title || '',
      stages: run.stages,
      artifacts: run.artifacts,
      error: run.error || ''
    })
    data.runs = data.runs.slice(0, MAX_RUNS)
    data.lastRunAt = run.finishedAt || run.startedAt
    await save()
  }

  async function markSeen(keys, day) {
    const stamp = new Set(data.seen.filter(item => item.day === day).map(item => item.key))
    for (const key of keys) {
      if (!stamp.has(key)) {
        data.seen.unshift({ key, day })
        stamp.add(key)
      }
    }
    data.seen = data.seen.slice(0, MAX_SEEN)
    await save()
  }

  function isSeen(key) {
    return data.seen.some(item => item.key === key)
  }

  function snapshot() {
    return {
      version: data.version,
      lastRunDate: data.lastRunDate,
      lastRunAt: data.lastRunAt,
      lastFailureAt: data.lastFailureAt,
      running: data.running,
      recentRuns: data.runs.slice(0, 10),
      errors: data.errors.slice(0, 5),
      dirty
    }
  }

  return { data, load, save, recordRun, markSeen, isSeen, snapshot }
}
