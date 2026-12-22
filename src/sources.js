import fs from 'node:fs/promises'
import path from 'node:path'
import { fetchJson, httpRequest, textOf, runProcess, parseCommandTemplate, sanitizeFilename } from './utils.js'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

function httpOptions(config, extra = {}) {
  return {
    timeoutMs: config.http.timeoutMs,
    proxyUrl: config.http.proxyUrl,
    headers: { 'User-Agent': UA, ...(extra.headers || {}) },
    ...extra
  }
}

function decodeXml(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

function tryJson(value) {
  try { return JSON.parse(value) } catch { return null }
}

function parseItemsFromText(text, platformHint = '') {
  const raw = String(text || '').trim()
  if (!raw) return []
  const json = tryJson(raw)
  if (json !== null) return normalizeFeedItems(json, platformHint)
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const jsonLines = lines.map(tryJson).filter(Boolean)
  if (jsonLines.length && jsonLines.length >= lines.length / 2) {
    return normalizeFeedItems(jsonLines.flatMap(line => Array.isArray(line) ? line : [line]), platformHint)
  }
  return normalizeFeedItems(lines.map(line => ({ title: line, platform: platformHint })), platformHint)
}

export function normalizeFeedItems(raw, platformHint = '') {
  let list = raw
  if (typeof raw === 'string') return parseItemsFromText(raw, platformHint)
  if (!Array.isArray(list)) {
    list = raw?.items || raw?.list || raw?.data?.list || raw?.data?.items || raw?.data?.item || raw?.results || raw?.feeds || []
    if (!list.length && raw && (raw.title || raw.description || raw.transcript)) list = [raw]
  }
  if (!Array.isArray(list)) return []
  const out = []
  for (const row of list) {
    if (!row) continue
    if (typeof row === 'string') {
      out.push({ platform: platformHint, id: row, title: row, url: '', description: '', heat: 0, fromAccount: true })
      continue
    }
    const cardJson = typeof row.cardJSON === 'string' ? tryJson(row.cardJSON) : row.cardJSON
    const src = row.origin || row.item || cardJson?.origin || cardJson?.item || cardJson || row
    const title = String(row.title || row.name || row.desc || row.description || row.word || src.title || src.desc || '').slice(0, 300)
    if (!title) continue
    const bvid = row.bvid || src.bvid || row.aid
    const videoId = row.videoId || row.video_id || src.videoId || src.video_id
    let url = row.url || row.link || src.url || src.link || ''
    if (!url && bvid) url = `https://www.bilibili.com/video/${bvid}`
    if (!url && videoId) url = `https://www.youtube.com/watch?v=${videoId}`
    const platform = row.platform || src.platform || platformHint
      || (bvid ? 'bilibili' : videoId ? 'youtube' : /douyin\.com/i.test(url) ? 'douyin' : /xiaohongshu\.com/i.test(url) ? 'xiaohongshu' : 'web')
    const published = row.publishedAt || row.pubdate || src.publishedAt || src.pubdate
    let publishedAt = ''
    if (published) {
      if (typeof published === 'number') publishedAt = new Date(published > 1e11 ? published : published * 1000).toISOString()
      else publishedAt = String(published)
    }
    out.push({
      platform,
      id: String(row.id || row.bvid || row.videoId || row.aweme_id || row.note_id || url || title),
      title,
      url,
      description: String(row.description || row.desc || row.content || src.description || src.desc || src.content || '').slice(0, 2000),
      author: String(row.author || row.owner?.name || row.user?.nickname || row.channelTitle || src.owner?.name || ''),
      heat: Number(row.heat || row.hot || row.score || row.stat?.view || row.statistics?.viewCount || 0) || 0,
      publishedAt,
      transcript: String(row.transcript || src.transcript || '').slice(0, 5000),
      fromAccount: true
    })
  }
  return out
}

function dedupItems(items) {
  const unique = new Map()
  for (const item of items) {
    if (!item.title) continue
    const key = (item.title.trim().toLowerCase().replace(/\s+/g, ' ')) || item.url
    const existing = unique.get(key)
    if (!existing || existing.heat < item.heat) unique.set(key, item)
  }
  return [...unique.values()]
}

export function parseRssItems(xml, platform) {
  const items = []
  const blocks = String(xml || '').match(/<item\b[\s\S]*?<\/item>/gi) || []
  for (const block of blocks) {
    const pick = tag => decodeXml(block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1])
    const title = pick('title')
    if (!title) continue
    items.push({
      platform,
      id: pick('guid') || pick('link') || title,
      title,
      url: pick('link') || '',
      description: pick('description') || '',
      publishedAt: pick('pubDate') || '',
      heat: 0
    })
  }
  return items
}

async function findSearchTool(ctx) {
  const tools = typeof ctx.tools?.getAll === 'function' ? await ctx.tools.getAll() : []
  const list = Array.isArray(tools) ? tools : Object.values(tools || {})
  return list.find(t => /^(dsh_)?web_search$/i.test(t.name || ''))
    || list.find(t => /(web_)?search|tavily|brave/i.test(t.name || ''))
    || null
}

async function findToolByName(ctx, name) {
  const tools = typeof ctx.tools?.getAll === 'function' ? await ctx.tools.getAll() : []
  const list = Array.isArray(tools) ? tools : Object.values(tools || {})
  const needle = String(name || '').trim().toLowerCase()
  if (!needle) return null
  return list.find(t => String(t.name || '').toLowerCase() === needle)
    || list.find(t => String(t.name || '').toLowerCase().includes(needle))
    || null
}

async function runAccountCommand(ctx, config, af, template, signal, extraVars = {}) {
  const vars = {
    platforms: (af.platforms || []).join(','),
    maxItems: String(af.maxItems || 30),
    keywords: (config.topics.keywords || []).slice(0, 10).join(','),
    cookie: af.cookie || '',
    output: '',
    ...extraVars
  }
  let outputFile = ''
  if (template.includes('{output}')) {
    outputFile = path.join(config.dataDir, `account-feed-${Date.now()}-${sanitizeFilename(vars.platforms || 'all', 20)}.json`)
    vars.output = outputFile
  }
  const command = parseCommandTemplate(template, vars)
  const { stdout } = await runProcess(command, [], { cwd: config.dataDir, shell: true })
  let text = stdout
  if (outputFile) {
    try { text = await fs.readFile(outputFile, 'utf8') }
    finally { await fs.rm(outputFile, { force: true }).catch(() => {}) }
  }
  return parseItemsFromText(text)
}

async function collectBilibiliAccount(ctx, config, signal) {
  const af = config.sources.accountFeed || {}
  const cookie = af.cookie || config.sources.bilibili?.cookie || ''
  if (!cookie) return []
  const headers = { Referer: 'https://www.bilibili.com', Origin: 'https://www.bilibili.com', Cookie: cookie }
  const urls = [
    'https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?fresh_type=3&ps=30',
    'https://api.bilibili.com/x/relation/feed?ps=20'
  ]
  const items = []
  for (const url of urls) {
    try {
      const data = await fetchJson(url, httpOptions(config, { headers, signal }))
      const list = [...(data?.data?.item || []), ...(data?.data?.cards || [])]
      for (const row of list) {
        const card = typeof row.cardJSON === 'string' ? tryJson(row.cardJSON) : row.cardJSON
        const src = row.origin || card?.origin || card?.item || row
        const bvid = row.bvid || src.bvid || row.aid
        const title = String(row.title || src.title || row.desc || src.desc || '').slice(0, 300)
        if (!title) continue
        items.push({
          platform: 'bilibili',
          id: String(bvid || row.id || title),
          title,
          url: bvid ? `https://www.bilibili.com/video/${bvid}` : (row.url || src.url || ''),
          description: String(row.desc || src.desc || row.dynamic || '').slice(0, 2000),
          author: String(row.owner?.name || src.owner?.name || row.author || ''),
          heat: Number(row.stat?.view || src.stat?.view || 0) || 0,
          publishedAt: row.pubdate || src.pubdate ? new Date((row.pubdate || src.pubdate) * 1000).toISOString() : '',
          fromAccount: true
        })
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop Bilibili account feed failed: ${err.message}`)
    }
  }
  return items
}

async function collectYoutubeAccount(ctx, config, signal) {
  const af = config.sources.accountFeed || {}
  const yt = config.sources.youtube || {}
  const items = []
  const token = yt.accessToken || ''
  if (token) {
    try {
      const params = new URLSearchParams({ part: 'snippet,contentDetails', mine: 'true', maxResults: '20' })
      const headers = { Authorization: `Bearer ${token}` }
      const data = await fetchJson(`https://www.googleapis.com/youtube/v3/activities?${params}`, httpOptions(config, { headers, signal }))
      const ids = (data.items || []).map(row => row.contentDetails?.upload?.videoId).filter(Boolean)
      if (ids.length) {
        const detailParams = new URLSearchParams({ part: 'snippet,statistics', id: ids.join(',') })
        const details = await fetchJson(`https://www.googleapis.com/youtube/v3/videos?${detailParams}`, httpOptions(config, { headers, signal }))
        for (const row of details.items || []) {
          items.push({
            platform: 'youtube',
            id: row.id,
            title: row.snippet?.title || '',
            url: `https://www.youtube.com/watch?v=${row.id}`,
            description: row.snippet?.description || '',
            author: row.snippet?.channelTitle || '',
            heat: Number(row.statistics?.viewCount || 0) || 0,
            publishedAt: row.snippet?.publishedAt || '',
            fromAccount: true
          })
        }
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop YouTube account activities failed: ${err.message}`)
    }
  }
  const channelIds = af.youtubeChannelIds?.length ? af.youtubeChannelIds : (yt.channelIds || [])
  for (const channelId of channelIds) {
    try {
      const response = await httpRequest(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`, httpOptions(config, { signal }))
      if (!response.ok) continue
      const xml = await response.text()
      const channelTitle = decodeXml(xml.match(/<feed>[\s\S]*?<title>([\s\S]*?)<\/title>/)?.[1])
      for (const entry of xml.match(/<entry\b[\s\S]*?<\/entry>/g) || []) {
        const pick = tag => decodeXml(entry.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1])
        const videoId = pick('yt:videoId')
        if (!videoId) continue
        items.push({
          platform: 'youtube',
          id: videoId,
          title: pick('title') || '',
          url: `https://www.youtube.com/watch?v=${videoId}`,
          description: pick('media:description') || '',
          author: channelTitle,
          heat: 0,
          publishedAt: pick('published') || '',
          fromAccount: true
        })
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop YouTube subscription RSS failed: ${err.message}`)
    }
  }
  return items
}

export async function collectAccountFeed(ctx, config, signal) {
  const af = config.sources.accountFeed || {}
  const platforms = af.platforms || ['bilibili', 'douyin', 'youtube', 'xiaohongshu']
  const items = []
  if (af.toolName) {
    const tool = await findToolByName(ctx, af.toolName)
    if (tool) {
      try {
        const result = await ctx.tools.execute({
          calls: [{
            type: 'tool-call',
            id: `account-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: tool.name,
            arguments: JSON.stringify({ mode: 'account', platforms, maxItems: af.maxItems || 30, keywords: config.topics.keywords })
          }],
          signal
        })
        const output = Array.isArray(result?.outputs) ? result.outputs[0]?.output?.content : result?.content
        items.push(...parseItemsFromText(textOf(output || result)))
      } catch (err) {
        ctx.logger?.warn(`comic-loop account tool ${tool.name} failed: ${err.message}`)
      }
    } else {
      ctx.logger?.warn(`comic-loop account tool not found: ${af.toolName}`)
    }
  }
  if (af.commandTemplate) {
    try {
      items.push(...await runAccountCommand(ctx, config, af, af.commandTemplate, signal))
    } catch (err) {
      ctx.logger?.warn(`comic-loop account command failed: ${err.message}`)
    }
  }
  if (af.feedUrl) {
    try {
      const data = await fetchJson(af.feedUrl, httpOptions(config, { signal }))
      items.push(...normalizeFeedItems(data))
    } catch (err) {
      ctx.logger?.warn(`comic-loop account feedUrl failed: ${err.message}`)
    }
  }
  if (platforms.includes('bilibili')) items.push(...await collectBilibiliAccount(ctx, config, signal))
  if (platforms.includes('youtube')) items.push(...await collectYoutubeAccount(ctx, config, signal))
  return dedupItems(items).slice(0, Math.max(1, Number(af.maxItems || 30)))
}

export async function collectTopics(ctx, config, signal) {
  const mode = config.sources.accountFeed?.mode || 'account'
  if (mode === 'hot') return collectHotItems(ctx, config, signal)
  if (mode === 'both') {
    const [account, hot] = await Promise.all([
      collectAccountFeed(ctx, config, signal).catch(err => { ctx.logger?.warn(`comic-loop account feed failed: ${err.message}`); return [] }),
      collectHotItems(ctx, config, signal)
    ])
    return dedupItems([...account, ...hot])
  }
  const account = await collectAccountFeed(ctx, config, signal)
  if (!account.length) {
    ctx.logger?.warn('comic-loop: 个人账号推送为空；请配置 sources.accountFeed.toolName / commandTemplate / feedUrl，或填写 B站 Cookie、YouTube 订阅频道。不会用热门榜替代。')
  }
  return account
}

async function searchViaDshTool(ctx, query, signal) {
  const tool = await findSearchTool(ctx)
  if (!tool) return []
  try {
    const result = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: `search-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: tool.name, arguments: JSON.stringify({ query }) }],
      signal
    })
    const output = Array.isArray(result?.outputs) ? result.outputs[0]?.output?.content : result?.content
    const text = textOf(output || result)
    return [{
      platform: 'web',
      id: query,
      title: query,
      url: '',
      description: text.slice(0, 4000),
      heat: 0
    }]
  } catch (err) {
    ctx.logger?.warn(`comic-loop web search tool ${tool.name} failed: ${err.message}`)
    return []
  }
}

async function collectWeb(ctx, config, signal) {
  const source = config.sources.web
  if (!source?.enabled) return []
  const items = []
  for (const query of (source.queries || []).slice(0, source.maxResults || 8)) {
    if (source.mode === 'dsh') {
      items.push(...await searchViaDshTool(ctx, query, signal))
    } else {
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`
      try {
        const response = await httpRequest(url, httpOptions(config, { signal }))
        if (response.ok) items.push(...parseRssItems(await response.text(), 'web'))
      } catch (err) {
        ctx.logger?.warn(`comic-loop web RSS failed: ${err.message}`)
      }
    }
  }
  return items
}

async function collectBilibili(ctx, config, signal) {
  const source = config.sources.bilibili
  if (!source?.enabled) return []
  const headers = { Referer: 'https://www.bilibili.com', Origin: 'https://www.bilibili.com' }
  if (source.cookie) headers.Cookie = source.cookie
  const urls = [source.popularUrl, source.rankingUrl].filter(Boolean)
  const items = []
  for (const url of urls) {
    try {
      const data = await fetchJson(url, httpOptions(config, { headers, signal }))
      const list = data?.data?.list || []
      for (const row of list) {
        const bvid = row.bvid || row.aid
        if (!bvid) continue
        const stat = row.stat || {}
        items.push({
          platform: 'bilibili',
          id: String(bvid),
          title: row.title || '',
          url: `https://www.bilibili.com/video/${bvid}`,
          description: row.desc || row.dynamic || '',
          author: row.owner?.name || '',
          heat: Number(stat.view || 0) + Number(stat.like || 0) * 10,
          publishedAt: row.pubdate ? new Date(row.pubdate * 1000).toISOString() : ''
        })
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop Bilibili fetch failed: ${err.message}`)
    }
  }
  return items.slice(0, source.maxResults || 15)
}

async function collectYoutube(ctx, config, signal) {
  const source = config.sources.youtube
  if (!source?.enabled) return []
  const items = []
  if (source.apiKey) {
    const params = new URLSearchParams({
      part: 'snippet,statistics',
      chart: 'mostPopular',
      regionCode: source.regionCode || 'US',
      maxResults: String(Math.min(source.maxResults || 10, 50)),
      key: source.apiKey
    })
    try {
      const data = await fetchJson(`https://www.googleapis.com/youtube/v3/videos?${params}`, httpOptions(config, { signal }))
      for (const row of data.items || []) {
        const stats = row.statistics || {}
        items.push({
          platform: 'youtube',
          id: row.id,
          title: row.snippet?.title || '',
          url: `https://www.youtube.com/watch?v=${row.id}`,
          description: row.snippet?.description || '',
          author: row.snippet?.channelTitle || '',
          heat: Number(stats.viewCount || 0) + Number(stats.likeCount || 0) * 10,
          publishedAt: row.snippet?.publishedAt || ''
        })
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop YouTube API failed: ${err.message}`)
    }
    return items
  }
  for (const channelId of (source.channelIds || [])) {
    try {
      const response = await httpRequest(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`, httpOptions(config, { signal }))
      if (response.ok) {
        const xml = await response.text()
        const title = decodeXml(xml.match(/<feed>[\s\S]*?<title>([\s\S]*?)<\/title>/)?.[1])
        for (const entry of xml.match(/<entry\b[\s\S]*?<\/entry>/g) || []) {
          const pick = tag => decodeXml(entry.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1])
          const videoId = pick('yt:videoId')
          if (!videoId) continue
          items.push({
            platform: 'youtube',
            id: videoId,
            title: pick('title') || '',
            url: `https://www.youtube.com/watch?v=${videoId}`,
            description: pick('media:description') || '',
            author: title,
            heat: 0,
            publishedAt: pick('published') || ''
          })
        }
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop YouTube RSS failed: ${err.message}`)
    }
  }
  if (!items.length) {
    items.push(...await searchViaDshTool(ctx, 'site:youtube.com 游戏 漫画 新作 热点', signal))
  }
  return items.slice(0, source.maxResults || 10)
}

async function collectHotList(ctx, config, platform, signal) {
  const source = config.sources[platform]
  if (!source?.enabled) return []
  const items = []
  if (source.hotUrl) {
    const headers = {}
    if (source.cookie) headers.Cookie = source.cookie
    try {
      const response = await httpRequest(source.hotUrl, httpOptions(config, { headers, signal }))
      const text = await response.text()
      let parsed = null
      try { parsed = JSON.parse(text) } catch {}
      if (parsed) {
        const list = Array.isArray(parsed) ? parsed
          : parsed.data?.list || parsed.data?.items || parsed.data?.words || parsed.list || parsed.items || []
        for (const [index, row] of list.entries()) {
          const title = typeof row === 'string' ? row : row.word || row.title || row.name || row.desc || ''
          if (!title) continue
          const url = typeof row === 'string' ? '' : row.url || row.link || ''
          items.push({
            platform,
            id: String(row.id || title),
            title,
            url,
            description: typeof row === 'string' ? '' : row.desc || row.note || '',
            heat: Number(row.hot || row.heat || row.score || Math.max(0, list.length - index)),
            publishedAt: ''
          })
        }
      } else {
        for (const match of text.matchAll(/<title[^>]*>([^<]{2,120})<\/title>/gi)) {
          items.push({ platform, id: match[1], title: match[1], url: '', description: '', heat: 0 })
        }
      }
    } catch (err) {
      ctx.logger?.warn(`comic-loop ${platform} hot list failed: ${err.message}`)
    }
  }
  if (!items.length) {
    const label = platform === 'douyin' ? '抖音' : '小红书'
    items.push(...await searchViaDshTool(ctx, `site:${platform === 'douyin' ? 'douyin.com' : 'xiaohongshu.com'} ${label} 游戏 漫画 热点`, signal))
  }
  return items.slice(0, source.maxResults || 10)
}

export async function collectHotItems(ctx, config, signal) {
  const [web, bilibili, youtube, douyin, xiaohongshu] = await Promise.all([
    collectWeb(ctx, config, signal),
    collectBilibili(ctx, config, signal),
    collectYoutube(ctx, config, signal),
    collectHotList(ctx, config, 'douyin', signal),
    collectHotList(ctx, config, 'xiaohongshu', signal)
  ])
  return dedupItems([...web, ...bilibili, ...youtube, ...douyin, ...xiaohongshu])
}

export function scoreItem(item, config, state, day) {
  const keywords = (config.topics.keywords || []).map(k => String(k).toLowerCase())
  const excludes = (config.topics.exclude || []).map(k => String(k).toLowerCase())
  const haystack = `${item.title} ${item.description || ''} ${item.author || ''}`.toLowerCase()
  const matched = keywords.filter(k => haystack.includes(k))
  if (excludes.some(k => haystack.includes(k))) return null
  const dedupWindow = Math.max(1, Number(config.topics.dedupDays || 7))
  const recentKeys = new Set((state?.data?.seen || [])
    .filter(entry => entry.day >= day && (new Date(`${day}T00:00:00Z`) - new Date(`${entry.day}T00:00:00Z`)) / 86400000 <= dedupWindow)
    .map(entry => entry.key))
  const key = `${item.platform}:${item.id || item.title.toLowerCase()}`
  if (recentKeys.has(key) || state?.isSeen?.(key)) return null
  let score = matched.length * 2
  if (!score) return null
  if (item.fromAccount) score += 3
  if (item.heat > 0) score += Math.min(6, Math.floor(Math.log10(item.heat + 1)))
  if (item.publishedAt) {
    const ageDays = (Date.now() - new Date(item.publishedAt).getTime()) / 86400000
    if (ageDays >= 0 && ageDays <= 3) score += 2
  }
  return { ...item, key, score, matchedKeywords: matched }
}

export function rankTopics(items, config, state, day) {
  return items
    .map(item => scoreItem(item, config, state, day))
    .filter(Boolean)
    .filter(item => item.score >= Number(config.topics.minScore || 2))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Number(config.topics.maxTopicsPerDay || 1)))
}
