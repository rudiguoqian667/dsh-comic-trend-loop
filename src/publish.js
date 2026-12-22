import fs from 'node:fs/promises'
import path from 'node:path'
import { fetchJson, httpRequest, parseCommandTemplate, runProcess, splitCommandLine, textOf } from './utils.js'
import { ensureDir } from './state.js'

export function buildPlatformCopy(config, script, topic) {
  const tags = (script.hashtags || []).join(' ')
  const source = topic?.url ? `\n原热点：${topic.url}` : ''
  return {
    bilibili: `${script.title}\n${script.copy?.bilibili || script.synopsis}\n${tags}\n#二创漫画${source}`,
    douyin: `${script.copy?.douyin || script.title} ${tags}`,
    xiaohongshu: `${script.copy?.xiaohongshu || script.title}\n${tags}\n#二创漫画`,
    youtube: `${script.title}\n\n${script.copy?.youtube || script.synopsis}\n\n${tags}\n${source}`
  }
}

export async function writePublishDrafts(ctx, config, runDir, script, video, topic, results = []) {
  await ensureDir(runDir)
  const copy = buildPlatformCopy(config, script, topic)
  const drafts = {
    createdAt: new Date().toISOString(),
    title: script.title,
    sourceTopic: { platform: topic.platform, title: topic.title, url: topic.url, score: topic.score },
    video: video.videoPath,
    subtitles: video.srtFile,
    copy,
    hashtags: script.hashtags,
    panels: script.panels,
    publishResults: results,
    manualQueue: config.publishing.platforms.filter(p => !results.some(r => r.platform === p && r.published))
  }
  await fs.writeFile(path.join(runDir, 'copy.json'), JSON.stringify(drafts, null, 2), 'utf8')
  const markdown = [
    `# ${script.title}`, '',
    `> 热点来源：${topic.platform} · ${topic.title}${topic.url ? ` · ${topic.url}` : ''}`, '',
    '## 分镜脚本',
    ...script.panels.map((panel, index) => `### 第 ${index + 1} 格\n${panel.narration || ''}\n${panel.dialogue || ''}\n\n提示词：${panel.prompt}`),
    '', '## 平台文案',
    ...Object.entries(copy).map(([platform, text]) => `### ${platform}\n${text}\n`)
  ].join('\n')
  await fs.writeFile(path.join(runDir, 'copy.md'), markdown, 'utf8')
  return drafts
}

async function uploadYoutube(ctx, config, video, script, topic, signal) {
  const apiKey = config.publishing.youtube.apiKey
  if (!apiKey) return { platform: 'youtube', published: false, reason: '未配置 publishing.youtube.apiKey' }
  const title = script.title.slice(0, 100)
  const description = buildPlatformCopy(config, script, topic).youtube
  const metadata = {
    snippet: {
      title,
      description,
      tags: (script.hashtags || []).map(tag => tag.replace(/^#/, '')),
      categoryId: String(config.publishing.youtube.categoryId || '24')
    },
    status: { privacyStatus: config.publishing.youtube.privacyStatus || 'private' }
  }
  const boundary = `----dshcomic${Date.now().toString(36)}`
  const videoBytes = await fs.readFile(video.videoPath)
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`),
    videoBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ])
  const data = await fetchJson(`https://www.googleapis.com/upload/youtube/v3/videos?part=snippet,status&uploadType=multipart&key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
    timeoutMs: 600000,
    proxyUrl: config.http.proxyUrl,
    signal
  })
  return { platform: 'youtube', published: true, url: `https://www.youtube.com/watch?v=${data.id}`, id: data.id }
}

async function uploadViaCommand(ctx, config, platform, video, script, topic) {
  const settings = config.publishing[platform] || {}
  const template = settings.uploadCommand
  if (!template) return { platform, published: false, reason: `未配置 publishing.${platform}.uploadCommand` }
  const copy = buildPlatformCopy(config, script, topic)[platform] || ''
  const command = parseCommandTemplate(template, {
    video: video.videoPath,
    title: script.title,
    copy,
    tags: (script.hashtags || []).join(' '),
    platform,
    cover: settings.coverPath || ''
  })
  const parts = splitCommandLine(command)
  if (!parts.length) return { platform, published: false, reason: 'uploadCommand 为空' }
  if (parts[0].toLowerCase().endsWith('.bat') || parts[0].toLowerCase().endsWith('.cmd')) {
    await runProcess('cmd.exe', ['/c', command])
  } else {
    await runProcess(parts[0], parts.slice(1))
  }
  return { platform, published: true, mode: 'command' }
}

async function uploadViaDshTool(ctx, config, platform, video, script, topic, signal) {
  const settings = config.publishing[platform] || {}
  const name = settings.dshToolName
  if (!name) return { platform, published: false, reason: `未配置 publishing.${platform}.dshToolName` }
  const all = typeof ctx.tools?.getAll === 'function' ? await ctx.tools.getAll() : []
  const list = Array.isArray(all) ? all : Object.values(all || {})
  const tool = list.find(t => t.name === name)
  if (!tool) return { platform, published: false, reason: `未找到 DSH 发布工具「${name}」` }
  const result = await ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id: `publish-${platform}-${Date.now()}`,
      name: tool.name,
      arguments: JSON.stringify({
        platform,
        video: video.videoPath,
        title: script.title,
        copy: buildPlatformCopy(config, script, topic)[platform] || '',
        hashtags: script.hashtags
      })
    }],
    signal
  })
  return { platform, published: true, mode: 'dsh_tool', response: textOf(result?.outputs?.[0]?.output ?? result).slice(0, 500) }
}

async function uploadViaApi(ctx, config, platform, video, script, topic, signal) {
  const settings = config.publishing[platform] || {}
  if (!settings.uploadUrl) return { platform, published: false, reason: `未配置 publishing.${platform}.uploadUrl` }
  const copy = buildPlatformCopy(config, script, topic)[platform] || ''
  const form = new FormData()
  form.append('video', new Blob([await fs.readFile(video.videoPath)], { type: 'video/mp4' }), path.basename(video.videoPath))
  form.append('title', script.title)
  form.append('description', copy)
  form.append('platform', platform)
  for (const [key, value] of Object.entries(settings.extraFields || {})) {
    form.append(key, String(value))
  }
  const headers = { ...(settings.uploadHeaders || {}) }
  const response = await httpRequest(settings.uploadUrl, {
    method: settings.uploadMethod || 'POST',
    headers,
    body: form,
    timeoutMs: 600000,
    proxyUrl: config.http.proxyUrl,
    signal
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`)
  return { platform, published: true, mode: 'api', response: text.slice(0, 500) }
}

export async function publishVideo(ctx, config, runDir, script, video, topic, signal) {
  const results = []
  if (!config.allowAutoPublish || config.publishMode === 'draft') {
    ctx.logger?.info('comic-loop publish gated: drafts only (allowAutoPublish=false or publishMode=draft)')
  } else {
    for (const platform of config.publishing.platforms || []) {
      try {
        const settings = config.publishing[platform] || {}
        const mode = settings.mode || 'manual'
        let result
        if (platform === 'youtube' && mode === 'api') {
          result = await uploadYoutube(ctx, config, video, script, topic, signal)
        } else if (mode === 'command') {
          result = await uploadViaCommand(ctx, config, platform, video, script, topic)
        } else if (mode === 'dsh_tool') {
          result = await uploadViaDshTool(ctx, config, platform, video, script, topic, signal)
        } else if (mode === 'api') {
          result = await uploadViaApi(ctx, config, platform, video, script, topic, signal)
        } else {
          result = { platform, published: false, reason: 'manual 模式：已生成文案与视频，等待人工上传' }
        }
        results.push(result)
      } catch (err) {
        ctx.logger?.warn(`comic-loop publish ${platform} failed: ${err.message}`)
        results.push({ platform, published: false, error: err.message })
      }
    }
  }
  return writePublishDrafts(ctx, config, runDir, script, video, topic, results)
}
