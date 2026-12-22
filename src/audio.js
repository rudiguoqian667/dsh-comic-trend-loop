import fs from 'node:fs/promises'
import path from 'node:path'
import { parseCommandTemplate, runProcess, splitCommandLine, textOf } from './utils.js'
import { ensureDir } from './state.js'

function escapeSubtitlePath(file) {
  return file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

function findMediaPath(value, extensions) {
  const text = textOf(value)
  const re = new RegExp(`[A-Za-z]:\\\\[^\\s"'<>|]+\\.(?:${extensions})`, 'i')
  const match = text.match(re)
  return match ? match[0] : null
}

async function runTemplate(commandTemplate, variables, signal) {
  const command = parseCommandTemplate(commandTemplate, variables)
  const parts = splitCommandLine(command)
  if (!parts.length) throw new Error('音频命令模板为空')
  if (parts[0].toLowerCase().endsWith('.bat') || parts[0].toLowerCase().endsWith('.cmd')) {
    await runProcess('cmd.exe', ['/c', command], { signal })
  } else {
    await runProcess(parts[0], parts.slice(1), { signal })
  }
}

async function executeDshTool(ctx, toolName, args, signal) {
  if (!toolName) throw new Error('未配置 DSH 工具名')
  const all = typeof ctx.tools?.getAll === 'function' ? await ctx.tools.getAll() : []
  const list = Array.isArray(all) ? all : Object.values(all || {})
  const tool = list.find(t => t.name === toolName)
  if (!tool) throw new Error(`未找到 DSH 工具「${toolName}」`)
  const result = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: `comic-loop-${Date.now()}`, name: tool.name, arguments: JSON.stringify(args) }],
    signal
  })
  return result?.outputs?.[0]?.output ?? result
}

export async function buildVoiceTrack(ctx, config, script, outputDir, signal) {
  const audio = config.audio || {}
  const ttsProvider = audio.ttsProvider || 'none'
  if (ttsProvider === 'none') return null
  await ensureDir(outputDir)

  const lines = script.panels
    .map((panel, index) => ({
      index: index + 1,
      text: [panel.narration, panel.dialogue].filter(Boolean).join('。').trim(),
      speaker: audio.speaker || ''
    }))
    .filter(line => line.text)
  if (!lines.length) return null

  const scriptFile = path.join(outputDir, 'voice_script.json')
  await fs.writeFile(scriptFile, JSON.stringify(lines, null, 2), 'utf8')
  const clips = []
  for (const line of lines) {
    const output = path.join(outputDir, `voice_${String(line.index).padStart(2, '0')}.wav`)
    if (ttsProvider === 'command') {
      if (!audio.ttsCommandTemplate) throw new Error('audio.ttsCommandTemplate 未配置')
      await runTemplate(audio.ttsCommandTemplate, {
        text: line.text,
        speaker: line.speaker,
        output,
        scriptFile,
        index: line.index
      }, signal)
    } else if (ttsProvider === 'dsh_tool') {
      const result = await executeDshTool(ctx, audio.ttsToolName, {
        text: line.text, speaker: line.speaker, output
      }, signal)
      const found = findMediaPath(result, 'wav|mp3|m4a|flac|ogg')
      if (found && path.resolve(found) !== path.resolve(output)) await fs.copyFile(found, output)
    } else {
      throw new Error(`未知配音 provider：${ttsProvider}`)
    }
    await fs.access(output)
    clips.push(output)
  }

  const voiceFile = path.join(outputDir, 'voice.wav')
  if (clips.length === 1) {
    await fs.copyFile(clips[0], voiceFile)
  } else {
    const concatFile = path.join(outputDir, 'voice_concat.txt')
    await fs.writeFile(concatFile, clips.map(f => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n', 'utf8')
    const ffmpeg = config.editing?.ffmpegPath || 'ffmpeg'
    await runProcess(ffmpeg, [
      '-y', '-f', 'concat', '-safe', '0', '-i', concatFile,
      '-af', 'aresample=24000', '-c:a', 'pcm_s16le', voiceFile
    ], { signal })
  }
  ctx.logger?.info(`comic-loop voice track ready: ${voiceFile}`)
  return voiceFile
}

export async function applyLipSync(ctx, config, videoPath, audioPath, outputDir, signal) {
  const audio = config.audio || {}
  const provider = audio.lipsyncProvider || 'none'
  if (provider === 'none' || !audioPath) return videoPath
  const output = path.join(outputDir, 'lipsync.mp4')
  if (provider === 'command') {
    if (!audio.lipsyncCommandTemplate) throw new Error('audio.lipsyncCommandTemplate 未配置')
    await runTemplate(audio.lipsyncCommandTemplate, {
      video: videoPath, audio: audioPath, output, workDir: outputDir
    }, signal)
  } else if (provider === 'dsh_tool') {
    const result = await executeDshTool(ctx, audio.lipsyncToolName, {
      video: videoPath, audio: audioPath, output
    }, signal)
    const found = findMediaPath(result, 'mp4|mov|mkv')
    if (found && path.resolve(found) !== path.resolve(output)) await fs.copyFile(found, output)
  } else {
    throw new Error(`未知口型 provider：${provider}`)
  }
  await fs.access(output)
  return output
}

export async function muxBaseVideo(ctx, config, baseVideo, script, srtFile, voiceFile, outputFile, signal) {
  const audio = config.audio || {}
  const editing = config.editing || {}
  const ffmpeg = editing.ffmpegPath || 'ffmpeg'
  const workDir = path.dirname(outputFile)
  const syncedVideo = await applyLipSync(ctx, config, baseVideo, voiceFile, workDir, signal)

  const args = ['-y', '-i', syncedVideo]
  const bgm = audio.bgmPath || editing.bgmPath || ''
  if (voiceFile) args.push('-i', voiceFile)
  if (bgm) args.push('-stream_loop', '-1', '-i', bgm)

  const width = Number(editing.width || 1080)
  const height = Number(editing.height || 1920)
  const fps = Number(editing.fps || 30)
  let filter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p`
  if (editing.subtitleEnabled !== false && srtFile) {
    filter += `,subtitles='${escapeSubtitlePath(srtFile)}'`
    if (editing.fontPath) {
      filter += `:force_style='FontName=${path.basename(editing.fontPath, path.extname(editing.fontPath))}'`
    }
  }
  args.push('-vf', filter)

  if (voiceFile || bgm) {
    const voiceVol = Math.max(0, Number(audio.volume ?? 1))
    const inputs = []
    if (voiceFile) inputs.push(`[1:a]volume=${voiceVol}[voice]`)
    if (bgm) inputs.push(`[${voiceFile ? 2 : 1}:a]volume=0.25[bgm]`)
    const labels = voiceFile ? (bgm ? '[voice][bgm]' : '[voice]') : '[bgm]'
    args.push('-filter_complex', `${inputs.join(';')};${labels}amix=inputs=${inputs.length}:duration=longest:normalize=0[aout]`)
    args.push('-map', '0:v:0', '-map', '[aout]', '-c:a', 'aac', '-b:a', '128k', '-shortest')
  } else {
    args.push('-an')
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outputFile)
  await runProcess(ffmpeg, args, { signal })
  return { videoPath: outputFile, srtFile, voiceFile }
}
