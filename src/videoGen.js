import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchJson, httpRequest, parseCommandTemplate, runProcess, sleep, splitCommandLine } from './utils.js'
import { ensureDir } from './state.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_PRESET = path.resolve(here, '..', 'presets', 'wan22_ti2v_5b_i2v.api.json')

function comfyBase(config) {
  return String(config.video?.comfyuiBaseUrl || config.drawing?.comfyuiBaseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '')
}

function normalizeFrames(value) {
  let frames = Math.max(9, Math.round(Number(value) || 81))
  if (frames % 4 !== 1) frames += (5 - (frames % 4)) % 4  // Wan2.2 要求 4n+1
  return frames
}

// 整个字符串恰好是一个占位符时保留原始类型（数字/布尔），避免 ComfyUI 把 832 当成字符串；
// 嵌在普通文本里的占位符则按字符串替换。
function substitute(value, vars) {
  if (typeof value === 'string') {
    const exact = value.match(/^__([A-Z0-9_]+)__$/)
    if (exact && Object.prototype.hasOwnProperty.call(vars, exact[1])) return vars[exact[1]]
    return value.replace(/__([A-Z0-9_]+)__/g, (_, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `__${key}__`)
  }
  if (Array.isArray(value)) return value.map(item => substitute(item, vars))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== '_comment')
      .map(([key, item]) => [key, substitute(item, vars)]))
  }
  return value
}

async function loadDefaultWorkflow() {
  return JSON.parse(await fs.readFile(DEFAULT_PRESET, 'utf8'))
}

export async function buildVideoWorkflow(config, vars) {
  const template = config.video?.workflowTemplate
  let workflow = null
  if (typeof template === 'string' && template.trim()) {
    try {
      workflow = JSON.parse(template)
    } catch (err) {
      throw new Error(`video.workflowTemplate 不是合法 JSON：${err.message}`)
    }
  } else if (template && typeof template === 'object') {
    workflow = template
  } else {
    workflow = await loadDefaultWorkflow()
  }
  return substitute(workflow, vars)
}

export async function uploadImageToComfy(config, imageFile, signal) {
  const bytes = await fs.readFile(imageFile)
  const boundary = `----comicloop${Date.now().toString(36)}`
  const header = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="image"; filename="${path.basename(imageFile)}"\r\n` +
    `Content-Type: image/png\r\n\r\n`
  )
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`)
  const body = Buffer.concat([header, bytes, footer])
  const response = await httpRequest(`${comfyBase(config)}/upload/image`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body,
    timeoutMs: config.http.timeoutMs,
    proxyUrl: config.http.proxyUrl,
    signal
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`ComfyUI 上传首帧失败：HTTP ${response.status} ${text.slice(0, 200)}`)
  const info = JSON.parse(text)
  if (!info?.name) throw new Error(`ComfyUI 上传首帧未返回文件名：${text.slice(0, 200)}`)
  return info.name
}

function pickOutputFile(entry) {
  const outputs = Object.values(entry?.outputs || {})
  for (const output of outputs) {
    for (const key of ['videos', 'gifs', 'images']) {
      if (Array.isArray(output?.[key]) && output[key].length) {
        return output[key][0]
      }
    }
  }
  return null
}

async function renderComfyClip(ctx, config, panel, index, vars, outputFile, signal) {
  const workflow = await buildVideoWorkflow(config, { ...vars, IMAGE: await uploadImageToComfy(config, panel.path, signal) })
  const queued = await fetchJson(`${comfyBase(config)}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: 'dsh-comic-trend-loop' }),
    timeoutMs: config.http.timeoutMs,
    proxyUrl: config.http.proxyUrl,
    signal
  })
  const promptId = queued.prompt_id
  if (!promptId) throw new Error('ComfyUI 未返回 prompt_id')
  ctx.logger?.info(`comic-loop video clip ${index + 1} queued: prompt_id=${promptId}`)

  const deadline = Date.now() + Number(config.video.pollTimeoutMs || 900000)
  let media = null
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Aborted')
    try {
      const history = await fetchJson(`${comfyBase(config)}/history/${promptId}`, {
        timeoutMs: config.http.timeoutMs, proxyUrl: config.http.proxyUrl, signal
      })
      const entry = history?.[promptId]
      if (entry?.status?.status_str === 'error') {
        throw new Error(`ComfyUI 视频生成失败：${JSON.stringify(entry.status.messages || []).slice(0, 600)}`)
      }
      media = pickOutputFile(entry)
      if (media) break
    } catch (err) {
      if (/ComfyUI 视频生成失败|Aborted/.test(err.message)) throw err
      ctx.logger?.warn(`comic-loop polling clip ${index + 1}: ${err.message}`)
    }
    await sleep(Number(config.video.pollIntervalMs || 3000))
  }
  if (!media) throw new Error(`ComfyUI 视频生成超时：prompt_id=${promptId}`)

  const query = new URLSearchParams({
    filename: media.filename,
    subfolder: media.subfolder || '',
    type: media.type || 'output'
  })
  const response = await httpRequest(`${comfyBase(config)}/view?${query}`, {
    timeoutMs: config.http.timeoutMs, proxyUrl: config.http.proxyUrl, signal
  })
  if (!response.ok) throw new Error(`ComfyUI 下载视频失败：HTTP ${response.status}`)
  const ext = path.extname(media.filename || '') || '.mp4'
  const target = outputFile.replace(/\.mp4$/i, ext)
  await fs.writeFile(target, Buffer.from(await response.arrayBuffer()))
  return target
}

async function renderCommandClip(config, panel, index, vars, outputFile, signal) {
  const template = config.video.commandTemplate
  if (!template) throw new Error('video.commandTemplate 未配置')
  const duration = Number((Number(vars.FRAMES) / (Number(vars.FPS) || 24)).toFixed(3))
  // 同时提供界面/文档里承诺的小写变量（{prompt} {frames} {duration} …）和大写变量（{PROMPT} {FRAMES} …）
  const command = parseCommandTemplate(template, {
    ...vars,
    image: panel.path,
    output: outputFile,
    index: index + 1,
    panel: index + 1,
    total: vars.TOTAL,
    prompt: vars.PROMPT,
    negative: vars.NEGATIVE,
    width: vars.WIDTH,
    height: vars.HEIGHT,
    frames: vars.FRAMES,
    duration,
    fps: vars.FPS,
    steps: vars.STEPS,
    cfg: vars.CFG,
    shift: vars.SHIFT,
    seed: vars.SEED
  })
  const parts = splitCommandLine(command)
  if (!parts.length) throw new Error('video.commandTemplate 为空')
  if (parts[0].toLowerCase().endsWith('.bat') || parts[0].toLowerCase().endsWith('.cmd')) {
    await runProcess('cmd.exe', ['/c', command], { signal })
  } else {
    await runProcess(parts[0], parts.slice(1), { signal })
  }
  await fs.access(outputFile)
  return outputFile
}

export async function stitchClips(ctx, config, clips, outputDir) {
  if (clips.length === 1) return clips[0].path
  const ffmpeg = config.editing?.ffmpegPath || 'ffmpeg'
  const concatFile = path.join(outputDir, 'clips_concat.txt')
  const stitched = path.join(outputDir, 'stitched.mp4')
  await fs.writeFile(concatFile, clips.map(c => `file '${c.path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n', 'utf8')
  const args = ['-y', '-f', 'concat', '-safe', '0', '-i', concatFile, '-c', 'copy', '-movflags', '+faststart', stitched]
  try {
    await runProcess(ffmpeg, args)
    return stitched
  } catch (err) {
    // 编码参数不一致时退回重编码拼接，保证流程不中断
    ctx.logger?.warn(`comic-loop fast concat failed (${err.message}), re-encoding clips`)
    await runProcess(ffmpeg, [
      '-y', '-f', 'concat', '-safe', '0', '-i', concatFile,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', stitched
    ])
    return stitched
  }
}

export async function generateVideoClips(ctx, config, panels, script, outputDir, signal) {
  await ensureDir(outputDir)
  const video = config.video
  const frames = normalizeFrames(video.frames)
  const clips = []
  for (const [index, panel] of panels.entries()) {
    const outputFile = path.join(outputDir, `clip_${String(index + 1).padStart(2, '0')}.mp4`)
    const prompt = [
      video.promptPrefix || '',
      panel.prompt || panel.narration || '',
      video.motionPromptSuffix || ''
    ].filter(Boolean).join(', ')
    const seed = Number(video.seed) >= 0 ? Number(video.seed) + index : Math.floor(Math.random() * 2 ** 31)
    const vars = {
      PROMPT: prompt,
      NEGATIVE: video.negativePrompt || '',
      WIDTH: Number(video.width) || 832,
      HEIGHT: Number(video.height) || 480,
      FRAMES: frames,
      FPS: Number(video.fps) || 24,
      STEPS: Number(video.steps) || 20,
      CFG: Number(video.cfg) || 5,
      SHIFT: Number(video.shift ?? 8),
      SEED: seed,
      PREFIX: `comic_loop/clip_${String(index + 1).padStart(2, '0')}_${Date.now()}`,
      IMAGE: panel.path,
      LAST_IMAGE: panels[index + 1]?.path || panel.path,
      TOTAL: panels.length
    }
    const clipPath = video.provider === 'command'
      ? await renderCommandClip(config, panel, index, vars, outputFile, signal)
      : await renderComfyClip(ctx, config, panel, index, vars, outputFile, signal)
    clips.push({ index: index + 1, path: clipPath, prompt, duration: frames / (Number(video.fps) || 24) })
    ctx.logger?.info(`comic-loop video clip ${index + 1}/${panels.length} ready: ${clipPath}`)
  }
  const stitchedPath = video.stitchMode === 'none'
    ? clips[clips.length - 1]?.path || ''
    : await stitchClips(ctx, config, clips, outputDir)
  return { clips, stitchedPath, mode: video.mode, provider: video.provider }
}
