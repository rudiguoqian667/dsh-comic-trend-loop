import fs from 'node:fs/promises'
import path from 'node:path'
import { collectTopics, rankTopics } from './sources.js'
import { resolveVideoUrl } from './video.js'
import { runPipeline } from './pipeline.js'
import { publishVideo } from './publish.js'
import { applyConfigPatch, publicConfig, resolveConfig } from './config.js'
import { dateKey, nextRunDate } from './utils.js'

function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

function tool(ctx, definition) {
  return ctx.tools.register({
    ...definition,
    output: definition.output || { schema: { type: 'object' }, render: renderJson }
  })
}

export function registerTools(ctx, getConfig, state) {
  const disposers = []

  disposers.push(tool(ctx, {
    name: 'comic_loop_status',
    description: '查看每日漫画热点自动循环的状态、配置摘要、下次运行时间与最近运行结果。',
    parameters: { type: 'object', properties: {} },
    isConcurrencySafe: true,
    async execute() {
      const config = getConfig()
      return {
        running: state.data.running,
        lastRunDate: state.data.lastRunDate,
        lastRunAt: state.data.lastRunAt,
        nextRunAt: config.schedule.enabled ? nextRunDate(config.schedule.time, config.timezone).toISOString() : null,
        config: publicConfig(config),
        recentRuns: state.snapshot().recentRuns,
        errors: state.snapshot().errors
      }
    }
  }))

  disposers.push(tool(ctx, {
    name: 'comic_loop_scan',
    description: '只读扫描自己账号的游戏/二创相关推送（可切换全站热点），返回排序后的候选选题，不绘图不发布。',
    parameters: { type: 'object', properties: {} },
    isConcurrencySafe: false,
    async execute(_args, exec) {
      const config = getConfig()
      const day = dateKey(new Date(), config.timezone)
      const items = await collectTopics(ctx, config, exec?.signal)
      const topics = rankTopics(items, config, state, day)
      return { day, scanned: items.length, candidates: topics }
    }
  }))

  disposers.push(tool(ctx, {
    name: 'comic_loop_run',
    description: '立即执行一次完整循环：读取个人账号推送 → Ollama 写分镜与文案 → 绘图 → 剪辑短视频 → 生成发布文案与草稿（默认不自动发布）。',
    parameters: {
      type: 'object',
      properties: {
        allowPublish: { type: 'boolean', description: '仅本次允许按发布配置尝试发布，默认 false 仅生成草稿' }
      }
    },
    isConcurrencySafe: false,
    async execute(args, exec) {
      const config = getConfig()
      const effective = args?.allowPublish ? { ...config, allowAutoPublish: true, publishMode: 'auto' } : config
      return runPipeline(ctx, effective, state, { trigger: 'tool', signal: exec?.signal })
    }
  }))

  disposers.push(tool(ctx, {
    name: 'comic_loop_from_url',
    description: '根据你指定的单个视频链接进行漫画二创：解析该视频标题/文案/字幕，结合补充说明，走 Ollama 分镜 → 绘图 → 剪辑 → 文案草稿（默认不自动发布）。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'B站、抖音、YouTube、小红书等视频完整链接' },
        notes: { type: 'string', description: '可选：你对该视频的具体二创要求，例如画成吐槽向四格' },
        allowPublish: { type: 'boolean', description: '仅本次允许按发布配置尝试发布，默认 false 仅生成草稿' }
      },
      required: ['url']
    },
    isConcurrencySafe: false,
    async execute(args, exec) {
      const config = getConfig()
      const topic = await resolveVideoUrl(ctx, config, args?.url, args?.notes || '', exec?.signal)
      const effective = args?.allowPublish ? { ...config, allowAutoPublish: true, publishMode: 'auto' } : config
      return runPipeline(ctx, effective, state, { trigger: 'url', topic, signal: exec?.signal })
    }
  }))

  disposers.push(tool(ctx, {
    name: 'comic_loop_configure',
    description: '修改漫画热点循环的插件配置（写入 DSH 配置系统并自动持久化）。支持开关、定时、Ollama/ComfyUI/ffmpeg 地址与已安装插件工具名。',
    parameters: {
      type: 'object',
      properties: {
        patch: {
          type: 'object',
          description: '局部配置对象，例如 {"schedule":{"time":"09:30"},"drawing":{"provider":"dsh_tool","dshToolName":"comfy..."}}'
        }
      },
      required: ['patch']
    },
    async execute(args) {
      const patch = args?.patch
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('patch 必须是一个对象')
      }
      const editor = ctx.get('configEditor', { optional: true })
      const entry = ctx.fiber?.entry
      if (editor && entry) {
        await applyConfigPatch(ctx, patch)
        return { saved: true, via: 'configEditor', config: publicConfig(resolveConfig(getConfig())) }
      }
      return { saved: false, via: 'none', patch, hint: '当前会话未提供 configEditor，请直接编辑 cordis.patch.yml 中的 dsh-comic-trend-loop 配置。' }
    }
  }))

  disposers.push(tool(ctx, {
    name: 'comic_loop_publish_run',
    description: '人工审核后，用指定 runId 的已生成视频与文案发布到平台；仍受各平台 publishMode（manual/command/api/dsh_tool）约束。',
    parameters: {
      type: 'object',
      properties: { runId: { type: 'string', description: 'run.json / manifest.json 所在的运行目录名，例如 20261222_mabc123' } },
      required: ['runId']
    },
    async execute(args, exec) {
      const config = getConfig()
      const day = String(args?.runId || '').slice(0, 8)
      const formattedDay = day.length === 8 ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}` : ''
      const runDir = formattedDay
        ? path.join(config.dataDir, 'runs', formattedDay, args.runId)
        : path.join(config.dataDir, 'runs', args.runId)
      const manifest = JSON.parse(await fs.readFile(path.join(runDir, 'manifest.json'), 'utf8'))
      const scriptData = JSON.parse(await fs.readFile(path.join(runDir, 'script.json'), 'utf8'))
      const video = { videoPath: manifest.video, srtFile: manifest.subtitles || '' }
      const effective = { ...config, allowAutoPublish: true, publishMode: 'auto' }
      return publishVideo(ctx, effective, path.join(runDir, 'publish'), scriptData.script, video, manifest.topic, exec?.signal)
    }
  }))

  return () => disposers.forEach(dispose => dispose?.())
}
