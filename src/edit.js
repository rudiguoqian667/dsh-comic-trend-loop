import fs from 'node:fs/promises'
import path from 'node:path'
import { parseCommandTemplate, runProcess, splitCommandLine, textOf } from './utils.js'
import { ensureDir } from './state.js'
import { buildVoiceTrack, muxBaseVideo } from './audio.js'

function srtTimestamp(seconds) {
  const total = Math.max(0, Math.floor(seconds * 1000))
  const ms = total % 1000
  const s = Math.floor(total / 1000) % 60
  const m = Math.floor(total / 60000) % 60
  const h = Math.floor(total / 3600000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

export function buildSrt(script, panelSeconds) {
  return script.panels.map((panel, index) => {
    const text = [panel.narration, panel.dialogue].filter(Boolean).join('\n')
    return `${index + 1}\n${srtTimestamp(index * panelSeconds)} --> ${srtTimestamp((index + 1) * panelSeconds)}\n${text}\n`
  }).join('\n')
}

function escapeSubtitlePath(file) {
  return file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

async function editWithFfmpeg(config, panels, script, outputFile, workDir) {
  const editing = config.editing
  const seconds = Math.max(1, Number(editing.panelSeconds || 3))
  const width = Number(editing.width || 1080)
  const height = Number(editing.height || 1920)
  const fps = Number(editing.fps || 30)
  const concatFile = path.join(workDir, 'concat.txt')
  const srtFile = path.join(workDir, 'subtitles.srt')
  const lines = []
  for (const panel of panels) {
    lines.push(`file '${panel.path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    lines.push(`duration ${seconds}`)
  }
  lines.push(`file '${panels[panels.length - 1].path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
  await fs.writeFile(concatFile, lines.join('\n') + '\n', 'utf8')
  await fs.writeFile(srtFile, buildSrt(script, seconds), 'utf8')

  const args = ['-y', '-f', 'concat', '-safe', '0', '-i', concatFile]
  if (editing.bgmPath) args.push('-stream_loop', '-1', '-i', editing.bgmPath)
  let filter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p`
  if (editing.subtitleEnabled !== false && panels.some(p => p.narration || p.dialogue)) {
    let subtitleFilter = `subtitles='${escapeSubtitlePath(srtFile)}'`
    if (editing.fontPath) subtitleFilter += `:force_style='FontName=${path.basename(editing.fontPath, path.extname(editing.fontPath))}'`
    filter += `,${subtitleFilter}`
  }
  args.push('-vf', filter, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p')
  if (editing.bgmPath) args.push('-c:a', 'aac', '-b:a', '128k', '-shortest')
  else args.push('-an')
  args.push('-movflags', '+faststart', outputFile)
  await runProcess(editing.ffmpegPath || 'ffmpeg', args)
  return { videoPath: outputFile, concatFile, srtFile }
}

async function editViaDshTool(ctx, config, panels, script, outputFile, workDir, signal) {
  const name = config.editing.dshToolName
  if (!name) throw new Error('editing.dshToolName 未配置')
  const all = typeof ctx.tools?.getAll === 'function' ? await ctx.tools.getAll() : []
  const list = Array.isArray(all) ? all : Object.values(all || {})
  const tool = list.find(t => t.name === name) || list.find(t => /(video|edit|clip|ffmpeg)/i.test(t.name || ''))
  if (!tool) throw new Error(`未找到 DSH 剪辑工具「${name}」`)
  const result = await ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id: `edit-${Date.now()}`,
      name: tool.name,
      arguments: JSON.stringify({
        panels: panels.map(p => p.path),
        captions: script.panels.map(p => [p.narration, p.dialogue].filter(Boolean).join(' ')),
        output: outputFile,
        width: config.editing.width,
        height: config.editing.height,
        fps: config.editing.fps
      })
    }],
    signal
  })
  const text = textOf(result?.outputs?.[0]?.output ?? result)
  const match = text.match(/[A-Za-z]:\\[^\s"'<>|]+\.(?:mp4|mov|mkv)/i)
  if (match) return { videoPath: match[0], srtFile: '', concatFile: '' }
  await fs.access(outputFile)
  return { videoPath: outputFile, srtFile: '', concatFile: '' }
}

async function editViaCommand(config, panels, script, outputFile, workDir) {
  const template = config.editing.commandTemplate
  if (!template) throw new Error('editing.commandTemplate 未配置')
  const seconds = Number(config.editing.panelSeconds || 3)
  const srtFile = path.join(workDir, 'subtitles.srt')
  await fs.writeFile(srtFile, buildSrt(script, seconds), 'utf8')
  const command = parseCommandTemplate(template, {
    panels: panels.map(p => p.path).join(' '),
    panel0: panels[0]?.path || '',
    output: outputFile,
    srt: srtFile,
    workdir: workDir,
    width: config.editing.width,
    height: config.editing.height,
    fps: config.editing.fps,
    seconds
  })
  const parts = splitCommandLine(command)
  if (!parts.length) throw new Error('commandTemplate 为空')
  if (parts[0].toLowerCase().endsWith('.bat') || parts[0].toLowerCase().endsWith('.cmd')) {
    await runProcess('cmd.exe', ['/c', command])
  } else {
    await runProcess(parts[0], parts.slice(1))
  }
  await fs.access(outputFile)
  return { videoPath: outputFile, srtFile, concatFile: '' }
}

export async function produceVideo(ctx, config, panels, script, outputDir, signal, options = {}) {
  await ensureDir(outputDir)
  const outputFile = path.join(outputDir, 'comic_short.mp4')
  let result
  if (options.baseVideo) {
    // 连续 AI 视频模式：视频段已由 videoGen.js 生成并拼接，这里负责配音/口型/字幕/混音
    const srtFile = path.join(outputDir, 'subtitles.srt')
    await fs.writeFile(srtFile, buildSrt(script, Number(options.panelSeconds || config.editing?.panelSeconds || 3)), 'utf8')
    const voiceFile = await buildVoiceTrack(ctx, config, script, outputDir, signal)
    result = await muxBaseVideo(ctx, config, options.baseVideo, script, srtFile, voiceFile, outputFile, signal)
  } else {
    const provider = config.editing.provider
    result = provider === 'ffmpeg'
      ? await editWithFfmpeg(config, panels, script, outputFile, outputDir)
      : provider === 'dsh_tool'
        ? await editViaDshTool(ctx, config, panels, script, outputFile, outputDir, signal)
        : provider === 'command'
          ? await editViaCommand(config, panels, script, outputFile, outputDir)
          : (() => { throw new Error(`未知剪辑 provider：${provider}`) })()
    if ((config.audio?.ttsProvider || 'none') !== 'none') {
      const voiceFile = await buildVoiceTrack(ctx, config, script, outputDir, signal)
      if (voiceFile) {
        const mixed = path.join(outputDir, 'comic_with_voice.mp4')
        await muxBaseVideo(ctx, config, result.videoPath, script, result.srtFile, voiceFile, mixed, signal)
        result = { ...result, videoPath: mixed, voiceFile }
      }
    }
  }
  ctx.logger?.info(`comic-loop video ready: ${result.videoPath}`)
  return result
}
