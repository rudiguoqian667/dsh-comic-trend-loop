import fs from 'node:fs/promises'
import path from 'node:path'
import { fetchJson, httpRequest, runProcess, parseCommandTemplate, sanitizeFilename, textOf } from './utils.js'
import { normalizeFeedItems } from './sources.js'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

export function detectPlatform(url) {
  const value = String(url || '').toLowerCase()
  if (/bilibili\.com|b23\.tv/i.test(value)) return 'bilibili'
  if (/douyin\.com|iesdouyin\.com/i.test(value)) return 'douyin'
  if (/youtube\.com|youtu\.be/i.test(value)) return 'youtube'
  if (/xiaohongshu\.com|xhslink\.com/i.test(value)) return 'xiaohongshu'
  return 'web'
}

export function extractVideoId(url) {
  const value = String(url || '').trim()
  const platform = detectPlatform(value)
  let bvid = ''
  let videoId = ''
  let noteId = ''
  let awemeId = ''
  const bv = value.match(/(BV[0-9A-Za-z]{10})/i)
  if (bv) bvid = bv[1]
  const av = value.match(/\/av(\d+)/i)
  if (!bvid && av) bvid = `av${av[1]}`
  const yt = value.match(/(?:[?&]v=|\/shorts\/|\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  if (yt) videoId = yt[1]
  const note = value.match(/(?:explore\/|discovery\/item\/)([0-9a-f]{16,32})/i)
  if (note) noteId = note[1]
  const aweme = value.match(/(?:video\/|modal_id=|item_ids=)(\d{8,25})/)
  if (aweme) awemeId = aweme[1]
  return { platform, bvid, videoId, noteId, awemeId, id: bvid || videoId || noteId || awemeId || value }
}

function httpOptions(config, extra = {}) {
  return {
    timeoutMs: config.http.timeoutMs,
    proxyUrl: config.http.proxyUrl,
    headers: { 'User-Agent': UA, ...(extra.headers || {}) },
    ...extra
  }
}

function metaContent(html, pattern) {
  const match = String(html || '').match(pattern)
  if (!match) return ''
  return String(match[1] || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\\u002F/g, '/')
    .trim()
}

async function fetchHtmlMeta(url, config, signal, headers = {}) {
  try {
    const response = await httpRequest(url, httpOptions(config, { headers, signal }))
    if (!response.ok) return {}
    const html = await response.text()
    return {
      title: metaContent(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        || metaContent(html, /<meta[^>]+name=["']title["'][^>]+content=["']([^"']+)["']/i)
        || metaContent(html, /<title[^>]*>([^<]+)<\/title>/i),
      description: metaContent(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
        || metaContent(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i),
      coverUrl: metaContent(html, /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    }
  } catch (err) {
    return {}
  }
}

async function runVideoCommand(ctx, config, af, url, platform, signal) {
  const vars = {
    url,
    platform,
    cookie: af.cookie || '',
    output: '',
    maxItems: '1'
  }
  let outputFile = ''
  if (af.videoCommandTemplate.includes('{output}')) {
    outputFile = path.join(config.dataDir, `video-info-${Date.now()}-${sanitizeFilename(platform, 12)}.json`)
    vars.output = outputFile
  }
  const command = parseCommandTemplate(af.videoCommandTemplate, vars)
  const { stdout } = await runProcess(command, [], { cwd: config.dataDir, shell: true })
  let text = stdout
  if (outputFile) {
    try { text = await fs.readFile(outputFile, 'utf8') }
    finally { await fs.rm(outputFile, { force: true }).catch(() => {}) }
  }
  const parsed = text.trim().startsWith('{') || text.trim().startsWith('[')
    ? JSON.parse(text)
    : textOf(text)
  const list = normalizeFeedItems(parsed, platform)
  return list[0] || (typeof parsed === 'object' ? parsed : null)
}

async function fetchBilibiliSubtitle(url, bvid, cid, config, headers, signal) {
  try {
    const player = await fetchJson(`https://api.bilibili.com/x/player/v2?bvid=${encodeURIComponent(bvid)}&cid=${cid}`, httpOptions(config, { headers, signal }))
    const subtitles = player?.data?.subtitle?.subtitles || []
    const chosen = subtitles.find(s => /zh/i.test(s.lan || '')) || subtitles[0]
    if (!chosen?.subtitle_url) return ''
    const subUrl = chosen.subtitle_url.startsWith('http')
      ? chosen.subtitle_url
      : `https:${chosen.subtitle_url}`
    const data = await fetchJson(subUrl, httpOptions(config, { headers, signal }))
    return String((data.body || []).map(line => line.content || '').join('\n')).slice(0, 6000)
  } catch {
    return ''
  }
}

async function fetchBilibiliVideo(config, id, signal) {
  const af = config.sources.accountFeed || {}
  const cookie = af.cookie || config.sources.bilibili?.cookie || ''
  const headers = { Referer: 'https://www.bilibili.com', Origin: 'https://www.bilibili.com' }
  if (cookie) headers.Cookie = cookie
  const params = /^av\d+/i.test(id) ? `aid=${id.slice(2)}` : `bvid=${encodeURIComponent(id)}`
  const data = await fetchJson(`https://api.bilibili.com/x/web-interface/view?${params}`, httpOptions(config, { headers, signal }))
  const info = data?.data
  if (!info?.title) return {}
  const canonicalId = info.bvid || id
  const transcript = info.cid
    ? await fetchBilibiliSubtitle(`https://www.bilibili.com/video/${canonicalId}`, canonicalId, info.cid, config, headers, signal)
    : ''
  return {
    platform: 'bilibili',
    id: canonicalId,
    title: info.title,
    url: `https://www.bilibili.com/video/${canonicalId}`,
    description: info.desc || '',
    author: info.owner?.name || '',
    coverUrl: info.pic || '',
    transcript,
    heat: Number(info.stat?.view || 0) || 0,
    publishedAt: info.pubdate ? new Date(info.pubdate * 1000).toISOString() : ''
  }
}

async function fetchYoutubeVideo(ctx, config, videoId, url, signal) {
  const yt = config.sources.youtube || {}
  let title = ''
  let description = ''
  let author = ''
  let coverUrl = ''
  let heat = 0
  let publishedAt = ''
  if (yt.apiKey) {
    try {
      const params = new URLSearchParams({ part: 'snippet,statistics', id: videoId, key: yt.apiKey })
      const data = await fetchJson(`https://www.googleapis.com/youtube/v3/videos?${params}`, httpOptions(config, { signal }))
      const row = data.items?.[0]
      if (row) {
        title = row.snippet?.title || ''
        description = row.snippet?.description || ''
        author = row.snippet?.channelTitle || ''
        coverUrl = row.snippet?.thumbnails?.maxres?.url || row.snippet?.thumbnails?.high?.url || ''
        heat = Number(row.statistics?.viewCount || 0) || 0
        publishedAt = row.snippet?.publishedAt || ''
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop YouTube API video lookup failed: ${err.message}`)
    }
  }
  if (!title) {
    try {
      const params = new URLSearchParams({ url, format: 'json' })
      const data = await fetchJson(`https://www.youtube.com/oembed?${params}`, httpOptions(config, { signal }))
      title = data.title || ''
      author = data.author_name || ''
      coverUrl = data.thumbnail_url || ''
    } catch (err) {
      ctx.logger?.warn(`comic-loop YouTube oEmbed failed: ${err.message}`)
    }
  }
  if (!title) {
    const meta = await fetchHtmlMeta(url, config, signal)
    title = meta.title || ''
    description = description || meta.description || ''
    coverUrl = coverUrl || meta.coverUrl || ''
  }
  return { platform: 'youtube', id: videoId, title, url: `https://www.youtube.com/watch?v=${videoId}`, description, author, coverUrl, heat, publishedAt, transcript: '' }
}

export async function resolveVideoUrl(ctx, config, rawUrl, notes = '', signal) {
  const url = String(rawUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('请输入完整的视频链接（以 http:// 或 https:// 开头）')
  }
  const af = config.sources.accountFeed || {}
  const ids = extractVideoId(url)
  const platform = ids.platform
  let info = null

  if (af.videoCommandTemplate) {
    try {
      info = await runVideoCommand(ctx, config, af, url, platform, signal)
    } catch (err) {
      ctx.logger?.warn(`comic-loop videoCommandTemplate failed: ${err.message}`)
    }
  }

  if (!info?.title && platform === 'bilibili' && ids.bvid) {
    try { info = { ...info, ...await fetchBilibiliVideo(config, ids.bvid, signal) } }
    catch (err) { ctx.logger?.warn(`comic-loop Bilibili video lookup failed: ${err.message}`) }
  }
  if (!info?.title && platform === 'youtube' && ids.videoId) {
    info = { ...info, ...await fetchYoutubeVideo(ctx, config, ids.videoId, url, signal) }
  }

  if (!info?.title) {
    const cookie = af.cookie || config.sources[platform]?.cookie || ''
    const headers = cookie ? { Cookie: cookie, Referer: url } : {}
    const meta = await fetchHtmlMeta(url, config, signal, headers)
    info = { ...info, ...meta }
  }

  if (!info?.title) {
    throw new Error('无法解析该视频链接的信息。建议在「漫画热点循环 → 指定视频创作」中配置 videoCommandTemplate（用已登录浏览器抓取视频标题/文案/字幕），或填写对应平台 Cookie。')
  }

  const noteText = String(notes || '').trim()
  const description = [info.description || '', noteText ? `用户补充创作要求：${noteText}` : ''].filter(Boolean).join('\n\n')
  return {
    platform: info.platform || platform,
    id: String(info.id || ids.id),
    title: String(info.title).slice(0, 300),
    url: info.url || url,
    description: String(description).slice(0, 4000),
    transcript: String(info.transcript || '').slice(0, 6000),
    author: String(info.author || ''),
    coverUrl: String(info.coverUrl || info.pic || ''),
    heat: Number(info.heat || 0) || 0,
    publishedAt: String(info.publishedAt || ''),
    matchedKeywords: [],
    key: `url:${url}`,
    fromUrl: true,
    notes: noteText
  }
}
