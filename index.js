import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyConfigPatch, resolveConfig, publicConfig, redactConfig, stripSecrets } from './src/config.js'
import { createState, ensureDir } from './src/state.js'
import { dateKey, nextRunDate } from './src/utils.js'
import { runPipeline } from './src/pipeline.js'
import { registerTools } from './src/tools.js'
import { resolveVideoUrl } from './src/video.js'
import { getLoginStatus, saveLogin, clearLogin } from './src/auth.js'

const here = path.dirname(fileURLToPath(import.meta.url))

export const inject = ['tools', 'webServer', 'timer', 'configEditor']

async function loadLocale(ctx, config) {
  const name = config.locale === 'en' ? 'en' : 'zh'
  try {
    return JSON.parse(await fs.readFile(path.join(here, 'locale', `${name}.json`), 'utf8'))
  } catch (err) {
    ctx.logger?.warn(`comic-loop locale ${name} load failed: ${err.message}`)
    return {}
  }
}

function localTimeAfter(tz, time, now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(now)
    const get = type => Number(parts.find(p => p.type === type)?.value || 0)
    const current = get('hour') * 60 + get('minute')
    const [hour, minute] = String(time || '09:00').split(':').map(Number)
    return current >= (hour * 60 + minute)
  } catch {
    return true
  }
}

export async function apply(ctx, config = {}) {
  const getConfig = () => resolveConfig(config)
  const initial = getConfig()
  await ensureDir(initial.dataDir)
  const state = createState(initial.dataDir, initial.timezone)
  await state.load()

  ctx.effect(() => registerTools(ctx, getConfig, state))

  const statusPayload = async () => {
    const cfg = getConfig()
    const locale = await loadLocale(ctx, cfg)
    const recent = state.snapshot().recentRuns
    const last = recent[0] || null
    return {
      running: state.data.running,
      lastRunDate: state.data.lastRunDate,
      lastRunAt: state.data.lastRunAt,
      nextRunAt: cfg.schedule.enabled ? nextRunDate(cfg.schedule.time, cfg.timezone).toISOString() : null,
      recentRuns: recent,
      lastRunStatus: last?.status || '',
      lastRunError: last?.error || '',
      config: publicConfig(cfg),
      ui: {
        title: locale.status?.title || 'Comic trend loop',
        idle: locale.status?.idle || 'Idle',
        running: locale.status?.running || 'Running',
        failed: locale.status?.failed || 'Failed',
        next: locale.status?.next || 'Next run',
        last: locale.status?.last || 'Last run',
        runNow: locale.status?.runNow || 'Run now'
      }
    }
  }

  const webServer = ctx.get('webServer', { optional: true })
  if (webServer?.register) {
    const sendJson = (res, body, status = 200, extraHeaders = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders })
      res.end(JSON.stringify(body))
    }
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/status',
      auth: 'required',
      resource: async () => new Response(JSON.stringify(await statusPayload()), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      })
    }))
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/config',
      auth: 'required',
      handler: async (req, res) => {
        try {
          if (req.method === 'GET') {
            return sendJson(res, { ok: true, config: redactConfig(getConfig()) })
          }
          if (req.method !== 'POST') {
            return sendJson(res, { ok: false, error: 'method not allowed' }, 405, { Allow: 'GET, POST' })
          }
          let raw = ''
          for await (const chunk of req) raw += chunk
          const patch = raw ? JSON.parse(raw) : {}
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
            return sendJson(res, { ok: false, error: '配置必须是对象' }, 400)
          }
          const result = await applyConfigPatch(ctx, stripSecrets(patch))
          sendJson(res, { ok: result.saved, via: result.via, config: redactConfig(getConfig()) })
        } catch (err) {
          sendJson(res, { ok: false, error: err.message }, 500)
        }
      }
    }))
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/login-status',
      auth: 'required',
      handler: async (req, res) => {
        try {
          if (req.method !== 'GET') {
            return sendJson(res, { ok: false, error: 'method not allowed' }, 405, { Allow: 'GET' })
          }
          sendJson(res, { ok: true, status: await getLoginStatus(ctx, getConfig()) })
        } catch (err) {
          sendJson(res, { ok: false, error: err.message }, 500)
        }
      }
    }))
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/login',
      auth: 'required',
      handler: async (req, res) => {
        try {
          if (req.method !== 'POST') {
            return sendJson(res, { ok: false, error: 'method not allowed' }, 405, { Allow: 'POST' })
          }
          let raw = ''
          for await (const chunk of req) raw += chunk
          const body = raw ? JSON.parse(raw) : {}
          const result = await saveLogin(ctx, getConfig(), body)
          sendJson(res, { ...result, status: await getLoginStatus(ctx, getConfig()) })
        } catch (err) {
          sendJson(res, { ok: false, error: err.message }, 500)
        }
      }
    }))
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/logout',
      auth: 'required',
      handler: async (req, res) => {
        try {
          if (req.method !== 'POST') {
            return sendJson(res, { ok: false, error: 'method not allowed' }, 405, { Allow: 'POST' })
          }
          let raw = ''
          for await (const chunk of req) raw += chunk
          const body = raw ? JSON.parse(raw) : {}
          const result = await clearLogin(ctx, getConfig(), body)
          sendJson(res, { ...result, status: await getLoginStatus(ctx, getConfig()) })
        } catch (err) {
          sendJson(res, { ok: false, error: err.message }, 500)
        }
      }
    }))
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/run',
      auth: 'required',
      handler: async (req, res) => {
        try {
          if (req.method !== 'POST') {
            return sendJson(res, { ok: false, error: 'method not allowed' }, 405, { Allow: 'POST' })
          }
          let raw = ''
          for await (const chunk of req) raw += chunk
          const body = raw ? JSON.parse(raw) : {}
          const cfg = getConfig()
          const effective = body?.allowPublish ? { ...cfg, allowAutoPublish: true, publishMode: 'auto' } : cfg
          const result = await runPipeline(ctx, effective, state, { trigger: 'web' })
          sendJson(res, { ok: true, result })
        } catch (err) {
          sendJson(res, { ok: false, error: err.message }, 500)
        }
      }
    }))
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/api/comic-loop/from-url',
      auth: 'required',
      handler: async (req, res) => {
        try {
          if (req.method !== 'POST') {
            return sendJson(res, { ok: false, error: 'method not allowed' }, 405, { Allow: 'POST' })
          }
          let raw = ''
          for await (const chunk of req) raw += chunk
          const body = raw ? JSON.parse(raw) : {}
          const cfg = getConfig()
          const topic = await resolveVideoUrl(ctx, cfg, body?.url, body?.notes || '')
          const effective = body?.allowPublish ? { ...cfg, allowAutoPublish: true, publishMode: 'auto' } : cfg
          const result = await runPipeline(ctx, effective, state, { trigger: 'url', topic })
          sendJson(res, { ok: true, result })
        } catch (err) {
          sendJson(res, { ok: false, error: err.message }, 500)
        }
      }
    }))
  }

  // Startup delay gives Ollama / ComfyUI / ffmpeg time to become available.
  const readyAt = Date.now() + Math.max(0, Number(initial.schedule.startupDelayMs ?? 30000))
  const timer = ctx.get('timer', { optional: true })
  if (!timer?.interval) {
    ctx.logger?.warn('comic-loop timer service unavailable; daily schedule disabled')
    return
  }
  ctx.effect(() => timer.interval(() => {
    if (Date.now() < readyAt) return
    const cfg = getConfig()
    if (!cfg.schedule.enabled || state.data.running) return
    const day = dateKey(new Date(), cfg.timezone)
    if (state.data.lastRunDate >= day) return
    const retryInterval = Math.max(60000, Number(cfg.schedule.retryIntervalMs || 1800000))
    if (state.data.lastFailureAt && Date.now() - Date.parse(state.data.lastFailureAt) < retryInterval) return
    if (!localTimeAfter(cfg.timezone, cfg.schedule.time)) return
    runPipeline(ctx, cfg, state, { trigger: 'schedule' }).catch(err => {
      ctx.logger?.error(`comic-loop scheduled run failed: ${err.message}`)
    })
  }, Math.max(10000, Number(initial.schedule.pollIntervalMs || 60000))))
}
