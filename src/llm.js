import { fetchJson } from './utils.js'

function extractJson(text) {
  const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const fenced = cleaned.match(/(?:json)?\s*(\{[\s\S]*\})/i)
  const candidate = fenced?.[1] || cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1)
  try {
    return JSON.parse(candidate)
  } catch {
    return null
  }
}

function fallbackScript(topic, config) {
  const count = Math.max(3, Number(config.drawing.panels || 6))
  const title = `二创漫画：${topic.title}`
  const base = topic.title.replace(/[《》]/g, '')
  return {
    title,
    synopsis: `围绕「${base}」热点创作的竖屏二创漫画短片。`,
    panels: Array.from({ length: count }, (_, index) => ({
      narration: index === 0 ? `最近「${base}」火了` : `第 ${index + 1} 格：${base} 名场面二创`,
      dialogue: index === count - 1 ? '你最喜欢哪一幕？评论区告诉我' : '',
      prompt: `${config.drawing.positivePrefix}, ${base}, comic fan art scene ${index + 1} of ${count}, consistent characters, cinematic lighting`
    })),
    hashtags: ['#二创漫画', '#游戏热点', '#漫画短片'],
    copy: {
      bilibili: `【二创漫画】${base} 热点改编，三连支持一下！`,
      douyin: `这个「${base}」二创你打几分？#二创漫画 #游戏`,
      xiaohongshu: `画了一组「${base}」二创分镜，喜欢的话点个收藏～`,
      youtube: `Fan-made comic short inspired by "${base}". Subscribe for daily trend comics!`
    }
  }
}

export async function callOllama(ctx, config, prompt, signal) {
  const llm = config.llm
  const endpoint = `${String(llm.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '')}/api/generate`
  const result = await fetchJson(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: llm.model || 'qwen2.5:7b',
      prompt,
      stream: false,
      options: { temperature: Number(llm.temperature ?? 0.8) }
    }),
    timeoutMs: Number(llm.timeoutMs || 120000),
    proxyUrl: config.http.proxyUrl,
    signal
  })
  return result.response || ''
}

export async function generateComicScript(ctx, config, topic, signal) {
  const panels = Math.max(3, Number(config.drawing.panels || 6))
  const prompt = [
    'You are a short-form comic video writer for Chinese gaming and manga communities.',
    'Create an original fan-made comic adaptation of a current trending topic. Do not reproduce copyrighted panels verbatim; create an original parody/tribute interpretation.',
    'Return ONLY valid JSON with this exact shape:',
    '{"title": string, "synopsis": string, "panels": [{"narration": string, "dialogue": string, "prompt": string}], "hashtags": [string], "copy": {"bilibili": string, "douyin": string, "xiaohongshu": string, "youtube": string}}',
    `Exactly ${panels} panels. Each prompt must be an English image-generation prompt describing a single comic panel with consistent character design, no text or watermark.`,
    'Copy lines should be natural platform-specific Chinese (English for YouTube), under 120 characters each, with a call to action.',
    '',
    `Platform: ${topic.platform}`,
    `Title: ${topic.title}`,
    `Mode: ${topic.fromUrl ? 'User-specified single video: closely follow this video content and the user note' : 'Account feed / trend pick'}`,
    `Description: ${(topic.description || '').slice(0, 1200)}`,
    ...(topic.transcript ? [`Video transcript: ${String(topic.transcript).slice(0, 2500)}`] : []),
    ...(topic.notes ? [`User creative note: ${String(topic.notes).slice(0, 800)}`] : []),
    `Matched keywords: ${(topic.matchedKeywords || []).join(', ')}`,
    `Source URL: ${topic.url || ''}`
  ].join('\n')

  try {
    const raw = await callOllama(ctx, config, prompt, signal)
    const parsed = extractJson(raw)
    if (!parsed || !Array.isArray(parsed.panels) || !parsed.panels.length) {
      throw new Error('Ollama returned no usable JSON panel list')
    }
    const script = {
      title: String(parsed.title || `二创漫画：${topic.title}`).slice(0, 120),
      synopsis: String(parsed.synopsis || '').slice(0, 600),
      panels: parsed.panels.slice(0, panels).map((panel, index) => ({
        narration: String(panel.narration || '').slice(0, 160),
        dialogue: String(panel.dialogue || '').slice(0, 160),
        prompt: String(panel.prompt || `${config.drawing.positivePrefix}, ${topic.title}`).slice(0, 1200)
      })),
      hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags.slice(0, 8).map(String) : ['#二创漫画', '#游戏热点'],
      copy: {
        bilibili: String(parsed.copy?.bilibili || '').slice(0, 300),
        douyin: String(parsed.copy?.douyin || '').slice(0, 300),
        xiaohongshu: String(parsed.copy?.xiaohongshu || '').slice(0, 300),
        youtube: String(parsed.copy?.youtube || '').slice(0, 500)
      }
    }
    while (script.panels.length < panels) {
      script.panels.push(fallbackScript(topic, config).panels[script.panels.length])
    }
    return script
  } catch (err) {
    ctx.logger?.warn(`comic-loop Ollama script generation failed, using deterministic fallback: ${err.message}`)
    return fallbackScript(topic, config)
  }
}
