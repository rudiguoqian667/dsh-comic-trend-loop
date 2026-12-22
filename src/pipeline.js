import fs from 'node:fs/promises'
import path from 'node:path'
import { collectTopics, rankTopics } from './sources.js'
import { generateComicScript } from './llm.js'
import { renderPanels } from './draw.js'
import { generateVideoClips } from './videoGen.js'
import { produceVideo } from './edit.js'
import { publishVideo } from './publish.js'
import { dateKey } from './utils.js'
import { ensureDir } from './state.js'

export async function runPipeline(ctx, config, state, options = {}) {
  const trigger = options.trigger || 'manual'
  const day = dateKey(new Date(), config.timezone)
  const startedAt = new Date().toISOString()
  const id = `${day.replace(/-/g, '')}_${Date.now().toString(36)}`
  const runDir = path.join(config.dataDir, 'runs', day, id)
  const stages = {}
  const artifacts = {}
  const run = { id, day, trigger, startedAt, finishedAt: '', status: 'running', topic: null, stages, artifacts, error: '' }

  if (state.data.running) {
    throw new Error('已有一次漫画热点循环正在执行，请等待结束')
  }
  state.data.running = true
  await ensureDir(runDir)
  const controller = new AbortController()
  const onAbort = () => controller.abort(options.signal?.reason)
  if (options.signal) {
    if (options.signal.aborted) onAbort()
    else options.signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    ctx.logger?.info(`comic-loop [${id}] started (trigger=${trigger})`)

    let topic = options.topic || null
    if (topic) {
      stages.collected = 1
      stages.ranked = 1
      if (topic.fromUrl) run.sourceUrl = topic.url
    } else {
      ctx.logger?.info(`comic-loop [${id}] scanning ${config.sources.accountFeed?.mode === 'hot' ? 'hot' : 'account'} topics...`)
      const items = await collectTopics(ctx, config, controller.signal)
      stages.collected = items.length
      const topics = rankTopics(items, config, state, day)
      stages.ranked = topics.length
      if (!topics.length) {
        run.status = 'no_topic'
        ctx.logger?.info(`comic-loop [${id}] no new matching topic after scanning ${items.length} items`)
        artifacts.scanFile = path.join(runDir, 'scan.json')
        await fs.writeFile(artifacts.scanFile, JSON.stringify({ day, items: items.slice(0, 100) }, null, 2), 'utf8')
        return finish()
      }
      topic = topics[0]
    }
    run.topic = topic
    ctx.logger?.info(`comic-loop [${id}] selected: [${topic.platform}] ${topic.title} (score ${topic.score ?? 'url'})`)

    ctx.logger?.info(`comic-loop [${id}] generating script with Ollama ${config.llm.model}...`)
    const script = await generateComicScript(ctx, config, topic, controller.signal)
    stages.script = script.panels.length
    artifacts.scriptFile = path.join(runDir, 'script.json')
    await fs.writeFile(artifacts.scriptFile, JSON.stringify({ topic, script }, null, 2), 'utf8')

    ctx.logger?.info(`comic-loop [${id}] drawing ${script.panels.length} panels via ${config.drawing.provider}...`)
    const panelDir = path.join(runDir, 'panels')
    const panels = await renderPanels(ctx, config, script, panelDir, controller.signal)
    stages.panels = panels.length
    artifacts.panels = panels.map(panel => panel.path)

    let baseVideo = ''
    let panelSeconds = undefined
    if (config.video?.enabled) {
      ctx.logger?.info(`comic-loop [${id}] generating continuous video clips via ${config.video.provider} (${config.video.mode})...`)
      const clipsResult = await generateVideoClips(ctx, config, panels, script, path.join(runDir, 'clips'), controller.signal)
      stages.clips = clipsResult.clips.length
      artifacts.clips = clipsResult.clips.map(clip => clip.path)
      baseVideo = clipsResult.stitchedPath
      const duration = clipsResult.clips.reduce((sum, clip) => sum + Number(clip.duration || 0), 0)
      if (duration > 0 && clipsResult.clips.length) panelSeconds = duration / clipsResult.clips.length
    }

    ctx.logger?.info(`comic-loop [${id}] editing video via ${config.editing.provider}...`)
    const video = await produceVideo(ctx, config, panels, script, path.join(runDir, 'video'), controller.signal, { baseVideo, panelSeconds })
    stages.video = video.videoPath
    artifacts.video = video.videoPath
    artifacts.subtitles = video.srtFile
    artifacts.voice = video.voiceFile || ''

    ctx.logger?.info(`comic-loop [${id}] writing copy and publishing (mode=${config.allowAutoPublish ? config.publishMode : 'draft'})...`)
    const publishDir = path.join(runDir, 'publish')
    const drafts = await publishVideo(ctx, config, publishDir, script, video, topic, controller.signal)
    stages.publish = drafts.publishResults
    artifacts.copyFile = path.join(publishDir, 'copy.json')
    artifacts.copyMarkdown = path.join(publishDir, 'copy.md')
    artifacts.manifest = path.join(runDir, 'manifest.json')

    await fs.writeFile(artifacts.manifest, JSON.stringify({
      id, day, trigger, topic, title: script.title,
      panels: artifacts.panels, clips: artifacts.clips || [],
      video: artifacts.video, voice: artifacts.voice,
      subtitles: artifacts.subtitles, copy: artifacts.copyFile,
      publishResults: drafts.publishResults, manualQueue: drafts.manualQueue
    }, null, 2), 'utf8')

    if (!topic.fromUrl) await state.markSeen([topic.key], day)
    state.data.lastRunDate = day
    run.status = 'completed'
    return finish()

    async function finish() {
      run.finishedAt = new Date().toISOString()
      state.data.running = false
      artifacts.runFile = path.join(runDir, 'run.json')
      await fs.writeFile(artifacts.runFile, JSON.stringify(run, null, 2), 'utf8')
      await state.recordRun(run)
      ctx.logger?.info(`comic-loop [${id}] finished: ${run.status}`)
      return { ...run, topicTitle: run.topic?.title || '' }
    }
  } catch (err) {
    run.status = 'failed'
    run.error = err.message
    run.finishedAt = new Date().toISOString()
    state.data.running = false
    state.data.lastFailureAt = run.finishedAt
    state.data.errors.unshift(`${run.finishedAt}: ${err.message}`)
    state.data.errors = state.data.errors.slice(0, 20)
    artifacts.runFile = path.join(runDir, 'run.json')
    try {
      await fs.writeFile(artifacts.runFile, JSON.stringify(run, null, 2), 'utf8')
      await state.recordRun(run)
    } catch (saveErr) {
      ctx.logger?.error(`comic-loop failed to save run state: ${saveErr.message}`)
    }
    ctx.logger?.error(`comic-loop [${id}] failed: ${err.stack || err.message}`)
    throw err
  } finally {
    if (options.signal) options.signal.removeEventListener('abort', onAbort)
  }
}
