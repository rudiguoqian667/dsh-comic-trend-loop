import { spawn } from 'node:child_process'

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function sanitizeFilename(name, max = 60) {
  return String(name || 'topic')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, max) || 'topic'
}

export function dateKey(date = new Date(), timezone = 'Asia/Shanghai') {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

export function nextRunDate(time = '09:00', timezone = 'Asia/Shanghai', from = new Date()) {
  const [hour, minute] = String(time || '09:00').split(':').map(Number)
  const h = Number.isFinite(hour) ? hour : 9
  const m = Number.isFinite(minute) ? minute : 0
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(from)
  const get = type => Number(parts.find(p => p.type === type)?.value || 0)
  const local = new Date(Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')))
  const target = new Date(Date.UTC(get('year'), get('month') - 1, get('day'), h, m, 0))
  if (target.getTime() <= local.getTime()) target.setUTCDate(target.getUTCDate() + 1)
  const offsetMs = local.getTime() - from.getTime()
  return new Date(target.getTime() - offsetMs)
}

export function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  }[ch]))
}

function buildProxyAgent(proxyUrl) {
  if (!proxyUrl) return undefined
  try {
    const { ProxyAgent } = globalThis
    if (ProxyAgent) return new ProxyAgent(proxyUrl)
    const mod = require('undici')
    return new mod.ProxyAgent(proxyUrl)
  } catch {
    return undefined
  }
}

export async function httpRequest(url, options = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = 15000, proxyUrl = '', signal } = options
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`HTTP timeout after ${timeoutMs}ms`)), timeoutMs)
  const onAbort = () => controller.abort(signal?.reason)
  if (signal) {
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
      dispatcher: buildProxyAgent(proxyUrl)
    })
    return response
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

export async function fetchJson(url, options = {}) {
  const response = await httpRequest(url, options)
  const text = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}: ${text.slice(0, 300)}`)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Invalid JSON from ${url}: ${text.slice(0, 200)}`)
  }
}

export function runProcess(command, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env || {}) },
      windowsHide: true,
      shell: Boolean(options.shell)
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', chunk => { stdout += chunk.toString() })
    child.stderr?.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', code => {
      if (code === 0) resolve({ code, stdout, stderr })
      else reject(new Error(`Command failed (${code}): ${command} ${args.join(' ')}\n${stderr.slice(-1500) || stdout.slice(-1500)}`))
    })
  })
}

export function parseCommandTemplate(template, variables) {
  return String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => variables[key] ?? '')
}

export function splitCommandLine(line) {
  const parts = []
  let current = ''
  let quote = null
  for (const ch of String(line || '')) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) { parts.push(current); current = '' }
    } else {
      current += ch
    }
  }
  if (current) parts.push(current)
  return parts
}

export function textOf(response) {
  if (typeof response === 'string') return response
  if (typeof response?.content === 'string') return response.content
  if (Array.isArray(response?.content)) {
    return response.content.map(part => typeof part === 'string' ? part : part?.text || '').join('\n')
  }
  if (Array.isArray(response?.results)) {
    return response.results.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join('\n')
  }
  return JSON.stringify(response ?? '')
}
