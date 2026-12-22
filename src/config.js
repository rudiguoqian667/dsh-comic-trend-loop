import os from 'node:os'
import path from 'node:path'

export const defaults = {
  dataDir: '',
  timezone: 'Asia/Shanghai',
  schedule: {
    enabled: true,
    time: '09:00',
    startupDelayMs: 30000,
    pollIntervalMs: 60000,
    retryIntervalMs: 1800000
  },
  allowAutoPublish: false,
  publishMode: 'draft',
  requireReview: true,
  http: {
    timeoutMs: 15000,
    proxyUrl: ''
  },
  sources: {
    accountFeed: {
      enabled: true,
      mode: 'account',
      maxItems: 30,
      platforms: ['bilibili', 'douyin', 'youtube', 'xiaohongshu'],
      toolName: '',
      commandTemplate: '',
      feedUrl: '',
      cookie: '',
      youtubeChannelIds: [],
      videoCommandTemplate: ''
    },
    web: {
      enabled: true,
      mode: 'dsh',
      queries: [
        '游戏 热点 新作 2026',
        '漫画 新番 二创 热点',
        'trending indie game comic fan art'
      ],
      maxResults: 12
    },
    bilibili: {
      enabled: true,
      mode: 'api',
      popularUrl: 'https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1',
      rankingUrl: 'https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all',
      cookie: '',
      maxResults: 15
    },
    youtube: {
      enabled: true,
      mode: 'api',
      apiKey: '',
      accessToken: '',
      regionCode: 'CN',
      channelIds: [],
      maxResults: 10
    },
    douyin: {
      enabled: true,
      mode: 'web',
      hotUrl: '',
      cookie: '',
      maxResults: 10
    },
    xiaohongshu: {
      enabled: true,
      mode: 'web',
      hotUrl: '',
      cookie: '',
      maxResults: 10
    }
  },
  topics: {
    keywords: ['游戏', '漫画', '二创', '新番', '同人', '独立游戏', 'Steam', '动漫', '原神', '崩坏', '赛博朋克', '游戏实况', '游戏攻略', '二创剪辑', '手书', '同人图', '角色二创', '新游', 'gaming', 'comic', 'anime', 'fan art', 'gameplay', 'fanmade'],
    exclude: ['广告', '招聘', '带货', '彩票', 'promo code'],
    minScore: 2,
    dedupDays: 7,
    maxTopicsPerDay: 1
  },
  llm: {
    provider: 'ollama',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5:7b',
    timeoutMs: 120000,
    temperature: 0.8
  },
  drawing: {
    provider: 'comfyui',
    comfyuiBaseUrl: 'http://127.0.0.1:8188',
    checkpoint: '',
    workflowTemplate: '',
    positivePrefix: 'masterpiece, best quality, comic panel, dynamic composition, no text, no watermark',
    negativePrompt: 'lowres, bad anatomy, text, watermark, signature, blurry, jpeg artifacts',
    width: 1024,
    height: 1024,
    steps: 28,
    cfg: 7,
    seed: -1,
    panels: 6,
    dshToolName: '',
    commandTemplate: '',
    pollIntervalMs: 1500,
    pollTimeoutMs: 300000
  },
  // 连续 AI 视频（Wan2.2 TI2V-5B 等图生视频模型）。
  // enabled=false 时仍按原来的「漫画静帧 + ffmpeg 拼图」模式运行，完全向后兼容。
  video: {
    enabled: false,
    mode: 'i2v',                 // i2v: 每格首帧生视频 | flf2v: 首尾帧工作流 | command: 外部视频脚本
    provider: 'comfyui',         // comfyui | command
    comfyuiBaseUrl: 'http://127.0.0.1:8188',
    workflowTemplate: '',        // ComfyUI API JSON 字符串/对象；留空使用内置 Wan2.2 TI2V-5B 预设
    promptPrefix: 'anime, cinematic camera motion, smooth natural animation, consistent character design',
    negativePrompt: 'static, motionless, still frame, flickering, blurry, low quality, extra limbs, deformed hands, text, watermark',
    motionPromptSuffix: '',
    width: 832,                  // 5060 Ti 16G 推荐 832×480；显存更大可用 1280×704
    height: 480,
    frames: 81,                  // 必须是 4n+1：49≈2秒 / 81≈3.4秒 / 121≈5秒（24fps）
    fps: 24,
    steps: 20,
    cfg: 5,
    shift: 8,
    seed: -1,
    pollIntervalMs: 3000,
    pollTimeoutMs: 900000,       // 单段最长等待 15 分钟
    stitchMode: 'ffmpeg_concat', // ffmpeg_concat: 无损拼接各段 | none: 只取最后一段
    commandTemplate: ''          // provider=command 时的外部脚本，见 docs/MIGRATION.md
  },
  // 配音 / 口型 / 混音（可选；与连续视频或静帧漫画都可搭配）
  audio: {
    ttsProvider: 'none',         // none | command | dsh_tool
    ttsCommandTemplate: '',      // {text} {speaker} {output} {scriptFile} {index}
    ttsToolName: '',
    speaker: '',
    lipsyncProvider: 'none',     // none | command | dsh_tool
    lipsyncCommandTemplate: '',  // {video} {audio} {output} {workDir}
    lipsyncToolName: '',
    volume: 1.0
  },
  editing: {
    provider: 'ffmpeg',
    ffmpegPath: 'ffmpeg',
    dshToolName: '',
    commandTemplate: '',
    width: 1080,
    height: 1920,
    fps: 30,
    panelSeconds: 3,
    bgmPath: '',
    fontPath: '',
    subtitleEnabled: true
  },
  publishing: {
    platforms: ['youtube', 'bilibili', 'douyin', 'xiaohongshu'],
    youtube: {
      apiKey: '',
      privacyStatus: 'private',
      categoryId: '24'
    },
    bilibili: { mode: 'manual', cookie: '', uploadCommand: '' },
    douyin: { mode: 'manual', cookie: '', uploadCommand: '' },
    xiaohongshu: { mode: 'manual', cookie: '', uploadCommand: '' }
  }
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function deepMerge(base, patch) {
  if (!isPlainObject(patch)) return structuredClone(base)
  const result = structuredClone(base)
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value)
    } else {
      result[key] = structuredClone(value)
    }
  }
  return result
}

export function resolveConfig(raw = {}) {
  const config = deepMerge(defaults, raw)
  if (!config.dataDir) {
    config.dataDir = path.join(os.homedir(), '.dsh-comic-trend-loop')
  }
  return config
}

export function publicConfig(config) {
  return {
    dataDir: config.dataDir,
    timezone: config.timezone,
    schedule: config.schedule,
    allowAutoPublish: config.allowAutoPublish,
    publishMode: config.publishMode,
    requireReview: config.requireReview,
    sources: Object.fromEntries(Object.entries(config.sources).map(([key, source]) => [
      key,
      {
        enabled: source.enabled,
        mode: source.mode,
        configured: Boolean(source.apiKey || source.cookie || source.hotUrl || source.mode === 'api')
      }
    ])),
    accountFeed: {
      enabled: config.sources.accountFeed.enabled,
      mode: config.sources.accountFeed.mode,
      maxItems: config.sources.accountFeed.maxItems,
      platforms: config.sources.accountFeed.platforms,
      toolName: config.sources.accountFeed.toolName || '',
      commandTemplate: config.sources.accountFeed.commandTemplate || '',
      feedUrl: config.sources.accountFeed.feedUrl || '',
      cookieConfigured: Boolean(config.sources.accountFeed.cookie || config.sources.bilibili.cookie || config.sources.douyin.cookie || config.sources.xiaohongshu.cookie),
      youtubeChannelIds: config.sources.accountFeed.youtubeChannelIds || [],
      videoCommandTemplate: config.sources.accountFeed.videoCommandTemplate || ''
    },
    topics: { keywords: config.topics.keywords },
    llm: { provider: config.llm.provider, ollamaBaseUrl: config.llm.ollamaBaseUrl, model: config.llm.model },
    drawing: {
      provider: config.drawing.provider,
      comfyuiBaseUrl: config.drawing.comfyuiBaseUrl,
      checkpoint: config.drawing.checkpoint || '',
      dshToolName: config.drawing.dshToolName,
      commandTemplate: config.drawing.commandTemplate || '',
      workflowTemplate: config.drawing.workflowTemplate || '',
      panels: config.drawing.panels
    },
    video: {
      enabled: Boolean(config.video.enabled),
      mode: config.video.mode,
      provider: config.video.provider,
      comfyuiBaseUrl: config.video.comfyuiBaseUrl,
      width: config.video.width,
      height: config.video.height,
      frames: config.video.frames,
      fps: config.video.fps,
      steps: config.video.steps,
      cfg: config.video.cfg,
      stitchMode: config.video.stitchMode,
      workflowTemplate: typeof config.video.workflowTemplate === 'object'
        ? config.video.workflowTemplate
        : (config.video.workflowTemplate || ''),
      commandTemplate: config.video.commandTemplate || ''
    },
    audio: {
      ttsProvider: config.audio.ttsProvider,
      ttsToolName: config.audio.ttsToolName || '',
      ttsCommandTemplate: config.audio.ttsCommandTemplate || '',
      speaker: config.audio.speaker || '',
      lipsyncProvider: config.audio.lipsyncProvider,
      lipsyncToolName: config.audio.lipsyncToolName || '',
      lipsyncCommandTemplate: config.audio.lipsyncCommandTemplate || ''
    },
    editing: {
      provider: config.editing.provider,
      ffmpegPath: config.editing.ffmpegPath,
      dshToolName: config.editing.dshToolName,
      commandTemplate: config.editing.commandTemplate || ''
    },
    publishing: {
      platforms: config.publishing.platforms,
      youtubeConfigured: Boolean(config.publishing.youtube.apiKey),
      modes: Object.fromEntries(config.publishing.platforms.map(p => [p, config.publishing[p]?.mode || 'manual']))
    }
  }
}

export const SECRET_KEYS = new Set(['cookie', 'accessToken', 'apiKey'])

export function redactConfig(config) {
  const clone = structuredClone(config)
  const walk = node => {
    if (!node || typeof node !== 'object') return
    for (const key of Object.keys(node)) {
      if (SECRET_KEYS.has(key)) {
        node[`${key}Configured`] = Boolean(node[key])
        node[key] = ''
      } else {
        walk(node[key])
      }
    }
  }
  walk(clone)
  return clone
}

export function stripSecrets(patch) {
  const clone = structuredClone(patch || {})
  const walk = node => {
    if (!node || typeof node !== 'object') return
    for (const key of Object.keys(node)) {
      if (SECRET_KEYS.has(key)) delete node[key]
      else walk(node[key])
    }
  }
  walk(clone)
  return clone
}

export async function applyConfigPatch(ctx, patch) {
  const editor = ctx.get('configEditor', { optional: true })
  const entry = ctx.fiber?.entry
  if (!editor || !entry) return { saved: false, via: 'none', patch }
  await editor.edit(entry, current => {
    const next = structuredClone(current || {})
    const merge = (target, source) => {
      for (const [key, value] of Object.entries(source || {})) {
        if (value && typeof value === 'object' && !Array.isArray(value) && target[key] && typeof target[key] === 'object') {
          merge(target[key], value)
        } else {
          target[key] = value
        }
      }
    }
    merge(next, patch)
    return next
  })
  return { saved: true, via: 'configEditor' }
}
