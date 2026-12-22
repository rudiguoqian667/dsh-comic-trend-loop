window.__ModuleLoader__.load({
  id: '@local/dsh-comic-trend-loop',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const CARD = {
      background: 'rgba(255,255,255,0.025)',
      border: '1px solid rgba(255,255,255,0.08)',
      borderRadius: '12px',
      padding: '16px 18px',
      marginBottom: '14px'
    }
    const INPUT = {
      width: '100%',
      boxSizing: 'border-box',
      padding: '8px 10px',
      background: 'rgba(255,255,255,0.05)',
      border: '1px solid rgba(255,255,255,0.12)',
      borderRadius: '8px',
      color: 'inherit',
      fontSize: '13px',
      outline: 'none',
      fontFamily: 'inherit'
    }
    const BTN = {
      padding: '8px 14px',
      borderRadius: '8px',
      border: '1px solid rgba(255,255,255,0.14)',
      background: 'rgba(255,255,255,0.06)',
      color: 'inherit',
      fontSize: '13px',
      cursor: 'pointer'
    }
    const PRIMARY = { ...BTN, background: '#4f46e5', borderColor: '#6366f1', color: '#fff', fontWeight: 600 }
    const MUTED = { color: 'rgba(255,255,255,0.55)', fontSize: '12px', lineHeight: 1.5, marginTop: '5px' }

    function setPath(obj, keys, value) {
      const out = Array.isArray(obj) ? [...obj] : { ...(obj || {}) }
      let cur = out
      for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i]
        cur[k] = Array.isArray(cur[k]) ? [...cur[k]] : { ...(cur[k] || {}) }
        cur = cur[k]
      }
      cur[keys[keys.length - 1]] = value
      return out
    }

    function Field(props) {
      const { label, hint, value, onChange, placeholder, type, options, mono, min, max, step, width } = props
      const id = 'cl-' + String(label).replace(/\s+/g, '-')
      return h('div', { style: { marginBottom: '12px', width: width || '100%' } },
        h('label', { htmlFor: id, style: { display: 'block', fontSize: '13px', fontWeight: 500, marginBottom: '6px' } }, label),
        options
          ? h('select', {
              id, value: value ?? '', onChange: e => onChange(e.target.value),
              style: { ...INPUT, background: '#1e1e24', color: 'inherit' }
            }, ...options.map(o => h('option', { key: o.value, value: o.value }, o.label)))
          : h('input', {
              id, type: type || 'text', value: value ?? '', placeholder: placeholder || '',
              min, max, step, onChange: e => onChange(type === 'number' || type === 'checkbox' ? e.target.valueAsNumber : e.target.value),
              style: { ...INPUT, fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'inherit' }
            }),
        hint ? h('div', { style: MUTED }, hint) : null
      )
    }

    function Toggle(props) {
      const { label, hint, checked, onChange } = props
      return h('label', {
        style: { display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', marginBottom: '10px', fontSize: '13px' }
      },
        h('input', {
          type: 'checkbox', checked: Boolean(checked), onChange: e => onChange(e.target.checked),
          style: { marginTop: '2px', accentColor: '#6366f1', width: '16px', height: '16px' }
        }),
        h('span', null, label, hint ? h('div', { style: MUTED }, hint) : null)
      )
    }

    function Card(props) {
      return h('section', { style: CARD },
        h('h3', { style: { margin: '0 0 14px', fontSize: '15px', fontWeight: 600 } }, props.title),
        props.children
      )
    }

    function Row(props) {
      return h('div', { style: { display: 'flex', gap: '12px', flexWrap: 'wrap' } }, ...props.children.map((child, i) =>
        h('div', { key: i, style: { flex: '1 1 240px', minWidth: '200px' } }, child)
      ))
    }

    function ComicLoopSettings() {
      const [config, setConfig] = React.useState(null)
      const [status, setStatus] = React.useState(null)
      const [message, setMessage] = React.useState('')
      const [error, setError] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [running, setRunning] = React.useState(false)
      const [videoUrl, setVideoUrl] = React.useState('')
      const [videoNotes, setVideoNotes] = React.useState('')
      const [urlBusy, setUrlBusy] = React.useState(false)
      const [loginStatus, setLoginStatus] = React.useState(null)
      const [loginInputs, setLoginInputs] = React.useState({})
      const [loginBusy, setLoginBusy] = React.useState('')

      const refresh = React.useCallback(async () => {
        try {
          const [cfgRes, stRes] = await Promise.all([
            fetch('/api/comic-loop/config'),
            fetch('/api/comic-loop/status')
          ])
          if (cfgRes.ok) {
            const data = await cfgRes.json()
            setConfig(data.config || data)
          }
          if (stRes.ok) setStatus(await stRes.json())
        } catch (err) {
          setError('无法读取插件配置：' + (err?.message || String(err)))
        }
      }, [])

      const refreshLogin = React.useCallback(async () => {
        try {
          const res = await fetch('/api/comic-loop/login-status')
          const data = await res.json().catch(() => ({}))
          if (res.ok) setLoginStatus(data.status || null)
        } catch {
          setLoginStatus(null)
        }
      }, [])

      React.useEffect(() => { refresh(); refreshLogin() }, [refresh, refreshLogin])

      const set = React.useCallback((keys, value) => {
        setConfig(prev => setPath(prev, keys, value))
      }, [])

      const save = React.useCallback(async () => {
        setSaving(true)
        setMessage('')
        setError('')
        try {
          const payload = structuredClone(config || {})
          if (payload.drawing && typeof payload.drawing.workflowTemplate === 'string') {
            const raw = payload.drawing.workflowTemplate.trim()
            if (!raw) delete payload.drawing.workflowTemplate
            else {
              try {
                payload.drawing.workflowTemplate = JSON.parse(raw)
              } catch (err) {
                setError('自定义 Workflow JSON 格式错误：' + (err?.message || String(err)))
                setSaving(false)
                return
              }
            }
          }
          if (payload.video && typeof payload.video.workflowTemplate === 'string') {
            const raw = payload.video.workflowTemplate.trim()
            if (!raw) delete payload.video.workflowTemplate
            else {
              try {
                payload.video.workflowTemplate = JSON.parse(raw)
              } catch (err) {
                setError('视频 Workflow JSON 格式错误：' + (err?.message || String(err)))
                setSaving(false)
                return
              }
            }
          }
          const res = await fetch('/api/comic-loop/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || data.ok === false) {
            setError(data.error || ('HTTP ' + res.status))
          } else {
            setMessage('已保存并生效。')
            setTimeout(refresh, 800)
          }
        } catch (err) {
          setError('保存请求中断：' + (err?.message || String(err)) + '（配置可能已经写入，请刷新页面确认）')
        } finally {
          setSaving(false)
        }
      }, [config, refresh])

      const runNow = React.useCallback(async () => {
        setRunning(true)
        setMessage('')
        setError('')
        try {
          const res = await fetch('/api/comic-loop/run', { method: 'POST' })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || data.ok === false) setError(data.error || ('HTTP ' + res.status))
          else setMessage('已启动一次循环，可在「漫画热点循环」卡片查看进度。')
        } catch (err) {
          setError(err?.message || String(err))
        } finally {
          setRunning(false)
          setTimeout(refresh, 1200)
        }
      }, [refresh])

      const runFromUrl = React.useCallback(async () => {
        if (!videoUrl.trim()) {
          setError('请先填写视频链接')
          return
        }
        setUrlBusy(true)
        setMessage('')
        setError('')
        try {
          const res = await fetch('/api/comic-loop/from-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: videoUrl.trim(), notes: videoNotes.trim() })
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || data.ok === false) setError(data.error || ('HTTP ' + res.status))
          else setMessage('已按该视频链接启动二创，可在「漫画热点循环」卡片查看进度。')
        } catch (err) {
          setError(err?.message || String(err))
        } finally {
          setUrlBusy(false)
          setTimeout(refresh, 1200)
        }
      }, [videoUrl, videoNotes, refresh])

      const submitLogin = React.useCallback(async platform => {
        setLoginBusy(platform)
        setMessage('')
        setError('')
        try {
          const body = platform === 'youtube'
            ? { platform, accessToken: loginInputs.youtube || '' }
            : { platform, cookie: loginInputs[platform] || '' }
          const res = await fetch('/api/comic-loop/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || data.ok === false) setError(data.error || ('HTTP ' + res.status))
          else {
            setLoginStatus(data.status || null)
            setLoginInputs(prev => ({ ...prev, [platform]: '' }))
            setMessage('登录态已保存到本机配置，可点「检测登录状态」复核。')
          }
        } catch (err) {
          setError('登录态保存失败：' + (err?.message || String(err)))
        } finally {
          setLoginBusy('')
        }
      }, [loginInputs])

      const removeLogin = React.useCallback(async platform => {
        setLoginBusy(platform)
        setMessage('')
        setError('')
        try {
          const res = await fetch('/api/comic-loop/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform })
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || data.ok === false) setError(data.error || ('HTTP ' + res.status))
          else {
            setLoginStatus(data.status || null)
            setMessage('已清除该平台的登录态。')
          }
        } catch (err) {
          setError('清除失败：' + (err?.message || String(err)))
        } finally {
          setLoginBusy('')
        }
      }, [])

      if (!config) {
        return h('div', { style: { padding: '24px', color: 'rgba(255,255,255,0.6)' } }, '正在加载漫画热点循环配置…')
      }

      const c = config
      const st = status || {}
      const sources = [
        ['bilibili', 'B站'], ['douyin', '抖音'], ['youtube', 'YouTube'],
        ['xiaohongshu', '小红书'], ['web', '网页搜索']
      ]

      return h('div', { style: { maxWidth: '820px', padding: '4px 0 40px' } },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px', marginBottom: '16px', flexWrap: 'wrap' } },
          h('div', null,
            h('h2', { style: { margin: '0 0 6px', fontSize: '20px' } }, '🎬 漫画热点自动循环'),
            h('div', { style: MUTED }, '每日读取自己账号的游戏 / 二创推送（也可指定单个视频链接创作）→ Ollama 写分镜 → ComfyUI 绘图 → 剪辑短视频 → 生成文案与草稿')
          ),
          h('div', { style: { display: 'flex', gap: '8px' } },
            h('button', { type: 'button', style: BTN, disabled: running, onClick: runNow }, running ? '启动中…' : '▶ 立即运行一次'),
            h('button', { type: 'button', style: PRIMARY, disabled: saving, onClick: save }, saving ? '保存中…' : '💾 保存设置')
          )
        ),

        message ? h('div', { role: 'status', style: { padding: '10px 14px', marginBottom: '14px', borderRadius: '8px', background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.35)', color: '#86efac', fontSize: '13px' } }, message) : null,
        error ? h('div', { role: 'alert', style: { padding: '10px 14px', marginBottom: '14px', borderRadius: '8px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: '13px' } }, error) : null,

        h(Card, { title: '运行状态' },
          h('div', { style: { display: 'flex', gap: '24px', flexWrap: 'wrap', fontSize: '13px' } },
            h('span', null, '当前：', h('strong', null, st.running ? '运行中' : (st.lastRunStatus === 'failed' ? '上次失败' : '空闲'))),
            h('span', null, '上次运行：', st.lastRunAt ? st.lastRunAt.slice(0, 16).replace('T', ' ') : '尚未运行'),
            h('span', null, '下次运行：', st.nextRunAt ? st.nextRunAt.slice(0, 16).replace('T', ' ') : '未启用定时')
          ),
          st.lastRunStatus === 'failed' && st.lastRunError
            ? h('div', { style: { marginTop: '10px', color: '#fca5a5', fontSize: '12px' } }, '上次错误：' + st.lastRunError)
            : null
        ),

        h(Card, { title: '账号登录与授权（刷自己的关注流）' },
          h('div', { style: MUTED, marginTop: 0, marginBottom: '12px' },
            '插件不会替你登录，也不会自动操控浏览器去刷视频。请选一种方式提供你自己的登录态；Cookie / Token 只保存在这台电脑的插件配置文件里，界面不回显。'
          ),
          ...[
            ['bilibili', 'B站', 'Cookie', '在已登录的 B站 网页按 F12 → 网络 → 任意请求 → 复制请求头 Cookie（含 SESSDATA、bili_jct）'],
            ['douyin', '抖音', 'Cookie', '在已登录的抖音网页复制请求头 Cookie（含 sessionid）'],
            ['xiaohongshu', '小红书', 'Cookie', '在已登录的小红书网页复制请求头 Cookie（含 web_session）'],
            ['youtube', 'YouTube', 'OAuth Token', 'Google Cloud 启用 YouTube Data API v3 后获取 OAuth Access Token；不填也可在下方填订阅频道 ID 走 RSS']
          ].map(([platform, label, secretLabel, hint]) => {
            const st = loginStatus?.[platform] || {}
            const badge = st.verified
              ? { text: '已登录：' + (st.username || label), color: '#86efac' }
              : st.configured
                ? { text: '已配置（待验证）', color: '#fcd34d' }
                : { text: '未登录', color: 'rgba(255,255,255,0.5)' }
            return h('div', { key: platform, style: { borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '12px', marginTop: '12px' } },
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' } },
                h('strong', null, label),
                h('span', { style: { color: badge.color, fontSize: '12px' } }, badge.text)
              ),
              st.hint ? h('div', { style: MUTED, marginTop: 0, marginBottom: '8px' }, st.hint) : null,
              h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' } },
                h('input', {
                  type: 'password',
                  value: loginInputs[platform] || '',
                  placeholder: '粘贴' + secretLabel,
                  onChange: e => setLoginInputs(prev => ({ ...prev, [platform]: e.target.value })),
                  style: { ...INPUT, flex: '1 1 320px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }
                }),
                h('button', { type: 'button', style: PRIMARY, disabled: loginBusy === platform, onClick: () => submitLogin(platform) }, '保存并检测'),
                st.configured ? h('button', { type: 'button', style: BTN, disabled: loginBusy === platform, onClick: () => removeLogin(platform) }, '清除') : null
              ),
              h('div', { style: MUTED }, hint)
            )
          }),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '14px', flexWrap: 'wrap' } },
            h('button', { type: 'button', style: BTN, onClick: refreshLogin }, '↻ 检测登录状态'),
            h('span', { style: MUTED, marginTop: 0 },
              '其它登录方式：下方「已登录浏览器的 DSH 工具名」或「本地账号抓取脚本命令模板」——由你自己的已登录浏览器会话提供数据，本插件只消费返回的 JSON。'
            )
          )
        ),

        h(Card, { title: '指定视频链接创作（单条二创）' },
          h(Field, {
            label: '视频链接', mono: true, value: videoUrl,
            placeholder: 'https://www.bilibili.com/video/BV... 或抖音 / YouTube / 小红书链接',
            hint: '优先解析视频标题、简介与字幕（B站可抓字幕）；也可由下方 videoCommandTemplate 用已登录浏览器抓取。',
            onChange: setVideoUrl
          }),
          h(Field, {
            label: '给这条视频的二创要求（可选）', value: videoNotes,
            placeholder: '例如：保留原视频梗，画成吐槽向六格漫画，结尾加互动问题',
            onChange: setVideoNotes
          }),
          h('button', { type: 'button', style: PRIMARY, disabled: urlBusy, onClick: runFromUrl }, urlBusy ? '解析并启动中…' : '▶ 按此视频链接创作')
        ),

        h(Card, { title: '选题来源：自己的账号推送（游戏 / 二创）' },
          h(Row, null,
            h(Field, {
              label: '选题模式', value: c.sources?.accountFeed?.mode || 'account',
              options: [
                { value: 'account', label: '只看自己账号的相关推送（推荐）' },
                { value: 'both', label: '账号推送 + 全站热点' },
                { value: 'hot', label: '只看全站热点（旧模式）' }
              ],
              hint: '账号模式下不会拿全站热门榜替代你的关注流。',
              onChange: v => set(['sources', 'accountFeed', 'mode'], v)
            }),
            h(Field, {
              label: '每次最多读取条数', type: 'number', min: 1, max: 200,
              value: c.sources?.accountFeed?.maxItems ?? 30,
              onChange: v => set(['sources', 'accountFeed', 'maxItems'], Number(v) || 30)
            })
          ),
          h(Field, {
            label: '已登录浏览器的 DSH 工具名（可选，推荐）', mono: true,
            value: c.sources?.accountFeed?.toolName || '',
            placeholder: '例如：browser_account_feed 或已安装的浏览器/自动化工具名',
            hint: '传参 { mode: "account", platforms, maxItems, keywords }，返回 JSON 数组（含 platform/title/url/description）。抖音、小红书关注流最稳的方式。',
            onChange: v => set(['sources', 'accountFeed', 'toolName'], v)
          }),
          h(Field, {
            label: '本地账号抓取脚本命令模板（可选）', mono: true,
            value: c.sources?.accountFeed?.commandTemplate || '',
            placeholder: '例如：python "D:\\AI\\feed.py" "{platforms}" "{maxItems}" "{output}"',
            hint: '用你已登录的浏览器 Profile 输出 JSON 数组；可用变量：{platforms} {maxItems} {keywords} {cookie} {output}。',
            onChange: v => set(['sources', 'accountFeed', 'commandTemplate'], v)
          }),
          h(Row, null,
            h(Field, {
              label: '账号推送 JSON 地址（可选）', mono: true,
              value: c.sources?.accountFeed?.feedUrl || '',
              placeholder: 'http://127.0.0.1:端口/api/feed',
              onChange: v => set(['sources', 'accountFeed', 'feedUrl'], v)
            }),
            h(Field, {
              label: '登录态管理',
              value: loginStatus?.methods?.browserTool ? '已配置浏览器工具' : (loginStatus?.methods?.commandTemplate ? '已配置本地脚本' : '请在上方「账号登录与授权」设置'),
              hint: 'Cookie / Token 统一在上方登录卡片保存，保存普通设置不会清空它们。',
              onChange: () => {}
            })
          ),
          h(Field, {
            label: '指定视频信息抓取脚本（可选，用于抖音/小红书/字幕）', mono: true,
            value: c.sources?.accountFeed?.videoCommandTemplate || '',
            placeholder: '例如：python "D:\\AI\\video.py" "{url}" "{output}"',
            hint: '可用变量：{url} {platform} {cookie} {output}；输出 JSON 对象含 title/description/transcript/author/coverUrl。',
            onChange: v => set(['sources', 'accountFeed', 'videoCommandTemplate'], v)
          }),
          h(Row, null,
            h(Field, {
              label: 'YouTube 订阅频道 ID（逗号分隔）', mono: true,
              value: (c.sources?.accountFeed?.youtubeChannelIds || []).join(', '),
              placeholder: 'UCxxxxxxxx, UCyyyyyyyy',
              onChange: v => set(['sources', 'accountFeed', 'youtubeChannelIds'], v.split(',').map(s => s.trim()).filter(Boolean))
            }),
            h(Field, {
              label: 'YouTube 登录态',
              value: loginStatus?.youtube?.configured ? '已配置' : '未配置',
              hint: 'OAuth Token 在上方登录卡片保存；不填则用订阅频道 RSS。',
              onChange: () => {}
            })
          ),
          h(Field, {
            label: '选题关键词（逗号分隔）',
            value: (c.topics?.keywords || []).join(', '),
            hint: '仅保留命中这些词的推送，默认覆盖游戏、二创、漫画、新番等。',
            onChange: v => set(['topics', 'keywords'], v.split(',').map(s => s.trim()).filter(Boolean))
          })
        ),

        h(Card, { title: '定时与热点来源' },
          h(Toggle, {
            label: '启用每日自动循环',
            hint: '到点后自动扫描热点、绘图、剪辑并生成发布草稿，默认不自动发布。',
            checked: c.schedule?.enabled,
            onChange: v => set(['schedule', 'enabled'], v)
          }),
          h(Row, null,
            h(Field, {
              label: '每日运行时间', type: 'time', value: c.schedule?.time,
              onChange: v => set(['schedule', 'time'], v)
            }),
            h(Field, {
              label: '失败后重试间隔（分钟）', type: 'number', min: 1,
              value: Math.round((c.schedule?.retryIntervalMs || 1800000) / 60000),
              onChange: v => set(['schedule', 'retryIntervalMs'], Math.max(1, Number(v) || 1) * 60000),
              hint: '运行失败时，间隔多久才允许定时再次尝试，避免反复失败刷屏。'
            })
          ),
          h('div', { style: { fontSize: '13px', fontWeight: 500, margin: '8px 0 10px' } }, '巡检平台'),
          h('div', { style: { display: 'flex', gap: '16px', flexWrap: 'wrap' } },
            ...sources.map(([key, label]) => h(Toggle, {
              key, label, checked: c.sources?.[key]?.enabled,
              onChange: v => set(['sources', key, 'enabled'], v)
            }))
          )
        ),

        h(Card, { title: 'Ollama 语言模型（写分镜与文案）' },
          h(Row, null,
            h(Field, {
              label: 'Ollama 服务地址', mono: true, value: c.llm?.ollamaBaseUrl,
              placeholder: 'http://127.0.0.1:11434',
              onChange: v => set(['llm', 'ollamaBaseUrl'], v)
            }),
            h(Field, {
              label: '模型名称', mono: true, value: c.llm?.model,
              placeholder: 'qwen2.5:7b',
              hint: '填这台电脑上 ollama list 里已有的模型名。',
              onChange: v => set(['llm', 'model'], v)
            })
          )
        ),

        h(Card, { title: 'ComfyUI 绘图（漫画分镜图片）' },
          h(Field, {
            label: '绘图方式',
            value: c.drawing?.provider || 'comfyui',
            options: [
              { value: 'comfyui', label: 'ComfyUI（直接调用本地 API）' },
              { value: 'dsh_tool', label: '调用已安装的 DSH 绘图插件工具' },
              { value: 'command', label: '调用本机绘图脚本 / 可执行程序' }
            ],
            onChange: v => set(['drawing', 'provider'], v)
          }),
          (c.drawing?.provider || 'comfyui') === 'comfyui' ? h(Row, null,
            h(Field, {
              label: 'ComfyUI 地址', mono: true, value: c.drawing?.comfyuiBaseUrl,
              placeholder: 'http://127.0.0.1:8188',
              onChange: v => set(['drawing', 'comfyuiBaseUrl'], v)
            }),
            h(Field, {
              label: 'Checkpoint 模型文件名', mono: true, value: c.drawing?.checkpoint || '',
              placeholder: '例如：animagineXL_v31.safetensors',
              hint: '填 ComfyUI 安装目录 models/checkpoints 下的文件名；留空则自动从 ComfyUI 已加载模型里选择。',
              onChange: v => set(['drawing', 'checkpoint'], v)
            })
          ) : null,
          (c.drawing?.provider || 'comfyui') === 'comfyui' ? h(Field, {
            label: '自定义 ComfyUI API Workflow JSON（可选，高级）',
            mono: true,
            value: typeof c.drawing?.workflowTemplate === 'string'
              ? c.drawing.workflowTemplate
              : (c.drawing?.workflowTemplate ? JSON.stringify(c.drawing.workflowTemplate, null, 2) : ''),
            placeholder: '留空使用内置漫画分镜工作流',
            hint: '粘贴 ComfyUI API 格式工作流 JSON；可用变量：__PROMPT__ __NEGATIVE__ __WIDTH__ __HEIGHT__ __SEED__ __PREFIX__ __STEP__ __INDEX__。',
            onChange: v => set(['drawing', 'workflowTemplate'], v)
          }) : null,
          c.drawing?.provider === 'dsh_tool' ? h(Field, {
            label: 'DSH 绘图工具名', mono: true, value: c.drawing?.dshToolName || '',
            placeholder: '填写已安装插件注册的工具名',
            onChange: v => set(['drawing', 'dshToolName'], v)
          }) : null,
          c.drawing?.provider === 'command' ? h(Field, {
            label: '绘图命令模板', mono: true, value: c.drawing?.commandTemplate || '',
            placeholder: '例如：D:\\AI\\draw.bat "{prompt}" "{output}"',
            hint: '可用变量：{prompt} {negative} {output} {width} {height} {index} {total}。',
            onChange: v => set(['drawing', 'commandTemplate'], v)
          }) : null,
          h(Row, null,
            h(Field, {
              label: '分镜格数', type: 'number', min: 1, max: 24,
              value: c.drawing?.panels, onChange: v => set(['drawing', 'panels'], Number(v) || 6)
            }),
            h(Field, {
              label: '单张尺寸', type: 'text', value: String(c.drawing?.width || 1024) + ' × ' + String(c.drawing?.height || 1024),
              hint: '当前内置工作流宽度 × 高度，可在配置文件中调整 drawing.width / drawing.height。',
              onChange: () => {}
            })
          )
        ),

        h(Card, { title: '剪辑（合成漫画短视频）' },
          h(Field, {
            label: '剪辑方式',
            value: c.editing?.provider || 'ffmpeg',
            options: [
              { value: 'ffmpeg', label: '内置 ffmpeg（推荐，自动生成字幕和竖屏视频）' },
              { value: 'dsh_tool', label: '调用已安装的 DSH 剪辑插件工具' },
              { value: 'command', label: '调用本机剪辑软件 / 脚本' }
            ],
            onChange: v => set(['editing', 'provider'], v)
          }),
          (c.editing?.provider || 'ffmpeg') === 'ffmpeg' ? h(Field, {
            label: 'ffmpeg 路径', mono: true, value: c.editing?.ffmpegPath || 'ffmpeg',
            placeholder: 'ffmpeg 或 D:\\ffmpeg\\bin\\ffmpeg.exe',
            onChange: v => set(['editing', 'ffmpegPath'], v)
          }) : null,
          c.editing?.provider === 'dsh_tool' ? h(Field, {
            label: 'DSH 剪辑工具名', mono: true, value: c.editing?.dshToolName || '',
            onChange: v => set(['editing', 'dshToolName'], v)
          }) : null,
          c.editing?.provider === 'command' ? h(Field, {
            label: '剪辑软件命令模板', mono: true, value: c.editing?.commandTemplate || '',
            placeholder: '例如："D:\\剪辑软件\\剪映.exe" "{workdir}" "{output}"',
            hint: '可用变量：{panels} {panel0} {output} {srt} {workdir} {width} {height} {fps} {seconds}。软件需自行把成片写到 {output} 指定的 mp4 路径。',
            onChange: v => set(['editing', 'commandTemplate'], v)
          }) : null,
          h(Row, null,
            h(Field, {
              label: '视频宽度', type: 'number', value: c.editing?.width,
              onChange: v => set(['editing', 'width'], Number(v) || 1080)
            }),
            h(Field, {
              label: '视频高度', type: 'number', value: c.editing?.height,
              onChange: v => set(['editing', 'height'], Number(v) || 1920)
            }),
            h(Field, {
              label: '帧率 FPS', type: 'number', value: c.editing?.fps,
              onChange: v => set(['editing', 'fps'], Number(v) || 30)
            })
          )
        ),

        h(Card, { title: '连续动画视频（Wan 2.2 TI2V-5B / 图生视频，可选）' },
          h(Toggle, {
            label: '启用连续动画视频',
            hint: '开启后每一格先由 ComfyUI 生成一段连续动画，再自动拼接成整条视频；关闭时沿用旧的静态分镜剪辑流程。',
            checked: c.video?.enabled,
            onChange: v => set(['video', 'enabled'], v)
          }),
          c.video?.enabled ? h(Row, null,
            h(Field, {
              label: '视频生成方式',
              value: c.video?.provider || 'comfyui',
              options: [
                { value: 'comfyui', label: 'ComfyUI 原生 API（推荐）' },
                { value: 'command', label: '调用本机视频生成脚本' }
              ],
              onChange: v => set(['video', 'provider'], v)
            }),
            h(Field, {
              label: '动画模式',
              value: c.video?.mode || 'i2v',
              options: [
                { value: 'i2v', label: '图生视频（首帧=漫画分镜）' },
                { value: 't2v', label: '文生视频（不传首帧）' }
              ],
              onChange: v => set(['video', 'mode'], v)
            })
          ) : null,
          c.video?.enabled ? h(Row, null,
            h(Field, {
              label: 'ComfyUI 地址', mono: true, value: c.video?.comfyuiBaseUrl,
              placeholder: 'http://127.0.0.1:8188',
              onChange: v => set(['video', 'comfyuiBaseUrl'], v)
            }),
            h(Field, {
              label: '动作提示词后缀', value: c.video?.motionPromptSuffix || '',
              placeholder: 'slow cinematic camera pan, subtle movement',
              hint: '拼在每格分镜提示词后面，描述镜头和运动。',
              onChange: v => set(['video', 'motionPromptSuffix'], v)
            })
          ) : null,
          c.video?.enabled && c.video?.provider === 'command' ? h(Field, {
            label: '视频生成命令模板', mono: true, value: c.video?.commandTemplate || '',
            placeholder: '"D:\\AI\\video.bat" "{image}" "{prompt}" "{duration}" "{output}"',
            hint: '可用变量：{image} {prompt} {negative} {width} {height} {frames} {duration} {fps} {output}。',
            onChange: v => set(['video', 'commandTemplate'], v)
          }) : null,
          c.video?.enabled ? h(Field, {
            label: '自定义视频 Workflow JSON（留空用内置 Wan2.2 TI2V-5B 模板）',
            mono: true,
            value: typeof c.video?.workflowTemplate === 'string'
              ? c.video.workflowTemplate
              : (c.video?.workflowTemplate ? JSON.stringify(c.video.workflowTemplate, null, 2) : ''),
            hint: '可用变量：__PROMPT__ __NEGATIVE__ __WIDTH__ __HEIGHT__ __FRAMES__ __FPS__ __SEED__ __PREFIX__ __STEPS__ __CFG__ __SHIFT__ __IMAGE__；帧数需为 4n+1。',
            onChange: v => set(['video', 'workflowTemplate'], v)
          }) : null,
          c.video?.enabled ? h(Row, null,
            h(Field, {
              label: '单段宽度', type: 'number', value: c.video?.width,
              onChange: v => set(['video', 'width'], Number(v) || 832)
            }),
            h(Field, {
              label: '单段高度', type: 'number', value: c.video?.height,
              onChange: v => set(['video', 'height'], Number(v) || 480)
            }),
            h(Field, {
              label: '单段帧数（4n+1）', type: 'number', value: c.video?.frames,
              hint: '49≈2秒，81≈3.4秒，121≈5秒（24fps）。',
              onChange: v => set(['video', 'frames'], Number(v) || 81)
            }),
            h(Field, {
              label: '采样步数', type: 'number', value: c.video?.steps,
              onChange: v => set(['video', 'steps'], Number(v) || 20)
            })
          ) : null,
          c.video?.enabled ? h('div', { style: MUTED },
            '内置模板使用 ComfyUI 原生节点与模型：diffusion_models/wan2.2_ti2v_5B_fp16.safetensors、text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors、vae/wan2.2_vae.safetensors。显存不足时可把分辨率降到 640×352、帧数降到 49。'
          ) : null
        ),

        h(Card, { title: '配音、口型与混音（可选）' },
          h(Row, null,
            h(Field, {
              label: '配音方式',
              value: c.audio?.ttsProvider || 'none',
              options: [
                { value: 'none', label: '不配音（默认）' },
                { value: 'command', label: '本机 TTS 脚本 / 可执行程序' },
                { value: 'dsh_tool', label: '调用已安装的 DSH 配音工具' }
              ],
              onChange: v => set(['audio', 'ttsProvider'], v)
            }),
            h(Field, {
              label: '口型同步',
              value: c.audio?.lipsyncProvider || 'none',
              options: [
                { value: 'none', label: '不做口型同步' },
                { value: 'command', label: '本机口型同步脚本' },
                { value: 'dsh_tool', label: '调用已安装的 DSH 口型工具' }
              ],
              onChange: v => set(['audio', 'lipsyncProvider'], v)
            })
          ),
          c.audio?.ttsProvider === 'command' ? h(Field, {
            label: 'TTS 命令模板', mono: true, value: c.audio?.ttsCommandTemplate || '',
            placeholder: '"D:\\TTS\\edge.bat" "{text}" "{output}"',
            hint: '可用变量：{text} {speaker} {output} {scriptFile} {index}；须把音频写到 {output}。',
            onChange: v => set(['audio', 'ttsCommandTemplate'], v)
          }) : null,
          c.audio?.ttsProvider === 'dsh_tool' ? h(Field, {
            label: 'DSH 配音工具名', mono: true, value: c.audio?.ttsToolName || '',
            onChange: v => set(['audio', 'ttsToolName'], v)
          }) : null,
          c.audio?.lipsyncProvider === 'command' ? h(Field, {
            label: '口型同步命令模板', mono: true, value: c.audio?.lipsyncCommandTemplate || '',
            placeholder: '"D:\\AI\\lipsync.bat" "{video}" "{audio}" "{output}"',
            hint: '可用变量：{video} {audio} {output} {workDir}；须把成片写到 {output}。',
            onChange: v => set(['audio', 'lipsyncCommandTemplate'], v)
          }) : null,
          c.audio?.lipsyncProvider === 'dsh_tool' ? h(Field, {
            label: 'DSH 口型工具名', mono: true, value: c.audio?.lipsyncToolName || '',
            onChange: v => set(['audio', 'lipsyncToolName'], v)
          }) : null,
          h(Row, null,
            h(Field, {
              label: '配音音量', type: 'number', min: 0, step: 0.1, value: c.audio?.volume ?? 1,
              onChange: v => set(['audio', 'volume'], Number(v) || 0)
            }),
            h(Field, {
              label: '背景音乐路径（可选，覆盖剪辑设置）', mono: true, value: c.audio?.bgmPath || '',
              placeholder: 'D:\\AI\\bgm.mp3',
              onChange: v => set(['audio', 'bgmPath'], v)
            })
          ),
          h('div', { style: MUTED },
            '台词取自每格分镜的旁白与对白，写入 voice_script.json；背景音乐自动降到 25% 音量与配音混合。'
          )
        ),

        h(Card, { title: '发布设置' },
          h(Toggle, {
            label: '允许自动发布',
            hint: '关闭时只生成视频、文案和发布草稿，需人工审核后再发布。',
            checked: c.allowAutoPublish,
            onChange: v => set(['allowAutoPublish'], v)
          }),
          h(Field, {
            label: '发布模式',
            value: c.publishMode || 'draft',
            options: [
              { value: 'draft', label: '仅生成草稿（安全）' },
              { value: 'auto', label: '按各平台配置自动发布' }
            ],
            onChange: v => set(['publishMode'], v)
          }),
          h(Toggle, {
            label: '发布前需要人工审核',
            checked: c.requireReview,
            onChange: v => set(['requireReview'], v)
          })
        ),

        h(Card, { title: '迁移到另一台电脑' },
          h('div', { style: MUTED, marginTop: 0, marginBottom: '10px' },
            '把本插件目录（含 presets/、docs/）拷到新电脑，或在 DSH 中安装 dsh-comic-trend-loop.zip。Cookie / Token 等登录态保存在 DSH 配置文件中，不会随插件导出；到新电脑后在本页重新填写即可。'
          ),
          h('button', {
            type: 'button', style: BTN,
            onClick: () => {
              const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
              const a = document.createElement('a')
              a.href = URL.createObjectURL(blob)
              a.download = 'comic-loop-config.json'
              a.click()
              URL.revokeObjectURL(a.href)
            }
          }, '⬇ 导出当前配置 JSON（不含密钥）')
        ),

        h('div', { style: { display: 'flex', gap: '10px', justifyContent: 'flex-end' } },
          h('button', { type: 'button', style: BTN, onClick: refresh }, '↻ 重新读取'),
          h('button', { type: 'button', style: PRIMARY, disabled: saving, onClick: save }, saving ? '保存中…' : '💾 保存设置')
        )
      )
    }

    function ComicLoopButton() {
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')

      const refresh = React.useCallback(async () => {
        try {
          const response = await fetch('/api/comic-loop/status')
          if (response.ok) setStatus(await response.json())
        } catch {}
      }, [])

      React.useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 60000)
        return () => clearInterval(timer)
      }, [refresh])

      const runNow = React.useCallback(async () => {
        setBusy(true)
        setError('')
        try {
          const response = await fetch('/api/comic-loop/run', { method: 'POST' })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || data.ok === false) {
            setError(data.error || `HTTP ${response.status}`)
          } else {
            await refresh()
          }
        } catch (err) {
          setError(err?.message || String(err))
        } finally {
          setBusy(false)
          setTimeout(refresh, 1000)
        }
      }, [refresh])

      const ui = status?.ui || {}
      const running = Boolean(status?.running)
      const failed = !running && status?.lastRunStatus === 'failed'
      const label = busy
        ? '启动中…'
        : error
          ? '启动失败'
          : running
            ? (ui.running || '运行中')
            : failed
              ? (ui.failed || '待修复')
              : (ui.idle || '空闲')

      const lines = [`${ui.title || '漫画热点自动循环'}: ${label}`]
      if (status?.lastRunAt) lines.push(`${ui.last || '上次运行'}: ${status.lastRunAt.slice(0, 16).replace('T', ' ')}`)
      if (error) lines.push(`⚠ ${error}`)
      else if (failed && status?.lastRunError) lines.push(`⚠ ${status.lastRunError}`)
      if (status?.nextRunAt) lines.push(`${ui.next || '下次运行'}: ${status.nextRunAt.slice(0, 16).replace('T', ' ')}`)
      lines.push(`${ui.runNow || '点击立即运行'}`)
      const title = lines.join('\n')

      const color = busy || running ? '#a5b4fc' : (error || failed) ? '#f87171' : undefined

      return h('span', { style: { position: 'relative', display: 'inline-flex' } },
        error ? h('div', {
          role: 'status',
          style: {
            position: 'absolute',
            bottom: 'calc(100% + 8px)',
            right: '0',
            maxWidth: '360px',
            padding: '8px 10px',
            background: '#2b1b1b',
            border: '1px solid #7f1d1d',
            borderRadius: '8px',
            color: '#fecaca',
            fontSize: '12px',
            textAlign: 'left',
            whiteSpace: 'normal',
            zIndex: 9999,
            boxShadow: '0 6px 24px rgba(0,0,0,0.45)'
          }
        }, `启动失败：${error}`) : null,
        h('button', {
          type: 'button',
          className: 'dsh-button',
          title,
          'aria-label': title,
          disabled: busy || running,
          onClick: runNow,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '4px 8px',
            whiteSpace: 'nowrap',
            cursor: busy || running ? 'default' : 'pointer',
            color
          }
        }, '🎬', h('span', null, label)))
      }

      return {
        inject: ['slots'],
        apply(ctx) {
          ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: 'comic-loop',
            order: 95,
            label: () => '漫画热点循环',
            locale: 'dsh-comic-trend-loop'
          }, ComicLoopSettings))
          ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon',
            id: 'comic-loop'
          }, props => h('span', { 'data-comic-loop-icon': true, style: { display: 'inline-flex', fontSize: String(props.size || 16) + 'px' } }, '🎬')))
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'dsh-comic-trend-loop-status',
            order: 5
          }, ComicLoopButton))
        }
      }
    }
  }
)
