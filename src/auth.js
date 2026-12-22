import { applyConfigPatch } from './config.js'
import { fetchJson } from './utils.js'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const PLATFORMS = ['bilibili', 'douyin', 'xiaohongshu', 'youtube']

function httpOptions(config, headers = {}) {
  return {
    timeoutMs: config.http.timeoutMs,
    proxyUrl: config.http.proxyUrl,
    headers: { 'User-Agent': UA, ...headers }
  }
}

export async function getLoginStatus(ctx, config) {
  const out = {}
  const af = config.sources.accountFeed || {}
  for (const platform of PLATFORMS) {
    const src = config.sources[platform] || {}
    const cookie = src.cookie || (platform === 'youtube' ? '' : (af.cookie || ''))
    const token = src.accessToken || ''
    const channelIds = platform === 'youtube' ? (af.youtubeChannelIds || src.channelIds || []) : []
    const configured = platform === 'youtube' ? Boolean(token || channelIds.length) : Boolean(cookie)
    const entry = { configured, verified: false, username: '', hint: '' }
    if (platform === 'bilibili' && cookie) {
      try {
        const data = await fetchJson('https://api.bilibili.com/x/web-interface/nav',
          httpOptions(config, { Referer: 'https://www.bilibili.com', Origin: 'https://www.bilibili.com', Cookie: cookie }))
        entry.verified = Boolean(data?.data?.isLogin)
        entry.username = data?.data?.uname || ''
        if (!entry.verified) entry.hint = 'Cookie 已过期，请重新登录并粘贴'
      } catch (err) {
        entry.hint = err.message
      }
    } else if (platform === 'youtube' && token) {
      try {
        const data = await fetchJson('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=1',
          httpOptions(config, { Authorization: `Bearer ${token}` }))
        entry.verified = Boolean(data?.items?.length)
        entry.username = data?.items?.[0]?.snippet?.title || ''
        if (!entry.verified) entry.hint = 'Token 无效或已过期'
      } catch (err) {
        entry.hint = err.message
      }
    } else if (configured) {
      entry.hint = platform === 'youtube'
        ? `已配置 ${channelIds.length} 个订阅频道 RSS（无需登录）`
        : '已保存 Cookie，是否有效以运行时关注流为准'
    }
    out[platform] = entry
  }
  out.methods = {
    browserTool: Boolean(af.toolName),
    commandTemplate: Boolean(af.commandTemplate),
    feedUrl: Boolean(af.feedUrl),
    videoCommandTemplate: Boolean(af.videoCommandTemplate)
  }
  return out
}

export async function saveLogin(ctx, config, body) {
  const platform = String(body?.platform || '')
  if (!PLATFORMS.includes(platform)) throw new Error(`不支持的平台：${platform}`)
  const patch = { sources: { [platform]: {} } }
  if (platform === 'youtube') {
    const token = String(body?.accessToken ?? '').trim()
    if (!token) throw new Error('请填写 YouTube OAuth Access Token')
    patch.sources.youtube.accessToken = token
  } else {
    const cookie = String(body?.cookie ?? '').trim()
    if (!cookie) throw new Error('请填写 Cookie')
    patch.sources[platform].cookie = cookie
    if (platform === 'bilibili') patch.sources.accountFeed = { cookie }
  }
  await applyConfigPatch(ctx, patch)
  return { ok: true, platform }
}

export async function clearLogin(ctx, config, body) {
  const platform = String(body?.platform || '')
  if (!PLATFORMS.includes(platform)) throw new Error(`不支持的平台：${platform}`)
  const patch = { sources: { [platform]: platform === 'youtube' ? { accessToken: '' } : { cookie: '' } } }
  if (platform === 'bilibili') patch.sources.accountFeed = { cookie: '' }
  await applyConfigPatch(ctx, patch)
  return { ok: true, platform }
}
