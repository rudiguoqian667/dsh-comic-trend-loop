import fs from 'node:fs/promises'
import path from 'node:path'
import { fetchJson, httpRequest, parseCommandTemplate, runProcess, sleep, splitCommandLine, textOf } from './utils.js'
import { ensureDir } from './state.js'

function comfyBase(config) {
  return String(config.drawing.comfyuiBaseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '')
}

function substitutePlaceholders(value, vars) {
  if (typeof value === 'string') {
    // 整个字符串恰好是一个占位符时保留原始类型（数字），否则 ComfyUI 会把 WIDTH/HEIGHT 当作字符串报错
    const exact = value.match(/^__(PROMPT|NEGATIVE|WIDTH|HEIGHT|SEED|PREFIX|STEP|INDEX)__$/)
    if (exact) return vars[exact[1]] ?? ''
    return value.replace(/__(PROMPT|NEGATIVE|WIDTH|HEIGHT|SEED|PREFIX|STEP|INDEX)__/g, (_, key) => String(vars[key] ?? ''))
  }
  if (Array.isArray(value)) return value.map(item => substitutePlaceholders(item, vars))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitutePlaceholders(item, vars)]))
  }
  return value
}

async function resolveCheckpoint(ctx, config, signal) {
  if (config.drawing.checkpoint) return config.drawing.checkpoint
  try {
    const info = await fetchJson(`${comfyBase(config)}/object_info/CheckpointLoaderSimple`, {
      timeoutMs: config.http.timeoutMs, proxyUrl: config.http.proxyUrl, signal
    })
    const list = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0]
    if (Array.isArray(list) && list.length) return list[0]
  } catch (err) {
    ctx.logger?.warn(`comic-loop ComfyUI checkpoint lookup failed: ${err.message}`)
  }
  throw new Error('ComfyUI 未配置 checkpoint：请设置 drawing.checkpoint 或确保 ComfyUI 已加载模型')
}

export function buildComfyWorkflow(checkpoint, config, panel, index, total) {
  const drawing = config.drawing
  const prefix = `comic_loop/panel_${String(index + 1).padStart(2, '0')}_${Date.now()}`
  const vars = {
    PROMPT: `${drawing.positivePrefix}, ${panel.prompt}`,
    NEGATIVE: drawing.negativePrompt,
    WIDTH: drawing.width,
    HEIGHT: drawing.height,
    SEED: Number(drawing.seed) >= 0 ? Number(drawing.seed) + index : Math.floor(Math.random() * 2 ** 31),
    PREFIX: prefix,
    STEP: index + 1,
    INDEX: index
  }
  if (drawing.workflowTemplate) {
    return substitutePlaceholders(structuredClone(drawing.workflowTemplate), vars)
  }
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: vars.PROMPT, clip: ['1', 1] } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: vars.NEGATIVE, clip: ['1', 1] } },
    '4': { class_type: 'EmptyLatentImage', inputs: { width: drawing.width, height: drawing.height, batch_size: 1 } },
    '5': {
      class_type: 'KSampler',
      inputs: {
        seed: vars.SEED,
        steps: drawing.steps,
        cfg: drawing.cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['1', 0],
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['4', 0]
      }
    },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { filename_prefix: prefix, images: ['6', 0] } }
  }
}

async function renderComfyPanel(ctx, config, panel, index, total, outputFile, signal) {
  const checkpoint = await resolveCheckpoint(ctx, config, signal)
  const workflow = buildComfyWorkflow(checkpoint, config, panel, index, total)
  const requestOptions = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: 'dsh-comic-trend-loop' }),
    timeoutMs: config.http.timeoutMs,
    proxyUrl: config.http.proxyUrl,
    signal
  }
  const queued = await fetchJson(`${comfyBase(config)}/prompt`, requestOptions)
  const promptId = queued.prompt_id
  if (!promptId) throw new Error('ComfyUI 未返回 prompt_id')

  const deadline = Date.now() + Number(config.drawing.pollTimeoutMs || 300000)
  let image = null
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Aborted')
    const history = await fetchJson(`${comfyBase(config)}/history/${promptId}`, {
      timeoutMs: config.http.timeoutMs, proxyUrl: config.http.proxyUrl, signal
    })
    const entry = history?.[promptId]
    if (entry?.status?.status_str === 'error') {
      throw new Error(`ComfyUI 生成失败：${JSON.stringify(entry.status.messages || []).slice(0, 500)}`)
    }
    const outputs = Object.values(entry?.outputs || {})
    for (const output of outputs) {
      if (Array.isArray(output?.images) && output.images.length) {
        image = output.images[0]
        break
      }
    }
    if (image) break
    await sleep(config.drawing.pollIntervalMs || 1500)
  }
  if (!image) throw new Error(`ComfyUI 生成超时：prompt_id=${promptId}`)

  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder || '',
    type: image.type || 'output'
  })
  const response = await httpRequest(`${comfyBase(config)}/view?${query}`, {
    timeoutMs: config.http.timeoutMs, proxyUrl: config.http.proxyUrl, signal
  })
  if (!response.ok) throw new Error(`ComfyUI 下载图片失败：HTTP ${response.status}`)
  await fs.writeFile(outputFile, Buffer.from(await response.arrayBuffer()))
  return outputFile
}

function extractImageRefs(value, index, outputFile) {
  const refs = []
  const scan = input => {
    if (!input) return
    if (typeof input === 'string') {
      const base64 = input.match(/data:image\/[a-zA-Z0-9+.-]+;base64,([A-Za-z0-9+/=]+)/)
      if (base64) refs.push({ base64: base64[1] })
      for (const match of input.matchAll(/[A-Za-z]:\\[^\s"'<>|]+\.(?:png|jpe?g|webp)/gi)) {
        refs.push({ path: match[0] })
      }
      for (const match of input.matchAll(/[\w./-]+\.(?:png|jpe?g|webp)/gi)) {
        refs.push({ path: match[0] })
      }
    } else if (Array.isArray(input)) {
      input.forEach(scan)
    } else if (typeof input === 'object') {
      Object.values(input).forEach(scan)
    }
  }
  scan(value)
  const external = refs.find(ref => ref.path && path.resolve(ref.path) !== path.resolve(outputFile))
  return external || refs[0] || null
}

async function renderViaDshTool(ctx, config, panel, index, outputFile, signal) {
  const name = config.drawing.dshToolName
  if (!name) throw new Error('drawing.dshToolName 未配置：请填写已安装的 DSH 绘图工具名')
  const all = typeof ctx.tools?.getAll === 'function' ? await ctx.tools.getAll() : []
  const list = Array.isArray(all) ? all : Object.values(all || {})
  const tool = list.find(t => t.name === name)
    || list.find(t => /(draw|image|comfy|generate)/i.test(t.name || ''))
  if (!tool) throw new Error(`未找到 DSH 绘图工具「${name}」`)
  const result = await ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id: `draw-${Date.now()}-${index}`,
      name: tool.name,
      arguments: JSON.stringify({
        prompt: `${config.drawing.positivePrefix}, ${panel.prompt}`,
        negative_prompt: config.drawing.negativePrompt,
        width: config.drawing.width,
        height: config.drawing.height,
        output: outputFile
      })
    }],
    signal
  })
  const output = result?.outputs?.[0]?.output ?? result
  const ref = extractImageRefs(output ?? textOf(output), index, outputFile)
  if (ref?.base64) {
    await fs.writeFile(outputFile, Buffer.from(ref.base64, 'base64'))
    return outputFile
  }
  if (ref?.path) {
    if (path.resolve(ref.path) !== path.resolve(outputFile)) {
      await fs.copyFile(ref.path, outputFile)
    }
    return outputFile
  }
  try {
    await fs.access(outputFile)
    return outputFile
  } catch {
    throw new Error(`绘图工具 ${tool.name} 未返回可识别的图片路径或 base64：${textOf(output).slice(0, 300)}`)
  }
}

async function renderViaCommand(config, panel, index, total, outputFile) {
  const template = config.drawing.commandTemplate
  if (!template) throw new Error('drawing.commandTemplate 未配置')
  const command = parseCommandTemplate(template, {
    prompt: `${config.drawing.positivePrefix}, ${panel.prompt}`,
    negative: config.drawing.negativePrompt,
    output: outputFile,
    width: config.drawing.width,
    height: config.drawing.height,
    index: index + 1,
    panel: index + 1,
    total
  })
  const parts = splitCommandLine(command)
  if (!parts.length) throw new Error('commandTemplate 为空')
  if (parts[0].toLowerCase().endsWith('.bat') || parts[0].toLowerCase().endsWith('.cmd')) {
    await runProcess('cmd.exe', ['/c', command])
  } else {
    await runProcess(parts[0], parts.slice(1))
  }
  await fs.access(outputFile)
  return outputFile
}

export async function renderPanels(ctx, config, script, outputDir, signal) {
  await ensureDir(outputDir)
  const panels = []
  for (const [index, panel] of script.panels.entries()) {
    const outputFile = path.join(outputDir, `panel_${String(index + 1).padStart(2, '0')}.png`)
    const provider = config.drawing.provider
    if (provider === 'comfyui') {
      await renderComfyPanel(ctx, config, panel, index, script.panels.length, outputFile, signal)
    } else if (provider === 'dsh_tool') {
      await renderViaDshTool(ctx, config, panel, index, outputFile, signal)
    } else if (provider === 'command') {
      await renderViaCommand(config, panel, index, script.panels.length, outputFile)
    } else {
      throw new Error(`未知绘图 provider：${provider}`)
    }
    panels.push({ index: index + 1, path: outputFile, prompt: panel.prompt, narration: panel.narration, dialogue: panel.dialogue })
    ctx.logger?.info(`comic-loop panel ${index + 1}/${script.panels.length} rendered: ${outputFile}`)
  }
  return panels
}
