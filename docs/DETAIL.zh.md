![Preview](preview.svg)

# 漫画热点自动循环（Comic trend loop）

把「刷热点 → 写分镜 → 绘图 → 剪辑 → 写文案 → 发布」接成一个每天自动运行、可人工审核的 DSH 插件闭环。

> **账号登录说明**：插件不会替你登录，也不会自动操控浏览器刷视频。你需要在设置页「账号登录与授权（刷自己的关注流）」里提供自己的登录态（各平台 Cookie / YouTube OAuth Token，或已登录浏览器的 DSH 工具、本地脚本、JSON 订阅地址）。Cookie / Token 仅保存在本机 DSH 配置文件，界面不回显，保存其它设置也不会清空；端点 `GET /api/comic-loop/login-status`、`POST /api/comic-loop/login`、`POST /api/comic-loop/logout` 分别用于检测、保存和清除登录态（B站与 YouTube 会实时校验账号名）。

## 闭环流程

1. **选题来源（默认个人账号推送）**：`sources.accountFeed.mode` 默认 `account`，只读取**自己账号的相关推送**，不会拿全站热门榜替代；可选 `both`（账号推送 + 全站热点）或 `hot`（旧版全站热点）。账号流支持四种接入方式，可叠加：
   - `sources.accountFeed.toolName`：已安装 DSH 浏览器/自动化工具名，调用时传 `{ mode: "account", platforms, maxItems, keywords }`，返回视频 JSON 数组（含 `platform/title/url/description`）；
   - `sources.accountFeed.commandTemplate`：调用你本机带已登录浏览器 Profile 的脚本，变量 `{platforms}` `{maxItems}` `{keywords}` `{cookie}` `{output}`，stdout 或 `{output}` 文件输出 JSON 数组；
   - `sources.accountFeed.feedUrl`：本地/自建 JSON 订阅接口；
   - 内置账号接口：在「账号登录与授权」填写 B站 / 抖音 / 小红书 Cookie（写入 `sources.<平台>.cookie`，B站同时同步 `sources.accountFeed.cookie`）读取 B站「推荐 / 关注」流；填写 `sources.youtube.accessToken` 或 `sources.accountFeed.youtubeChannelIds` 读取 YouTube 账号活动 / 订阅频道 RSS。
   按游戏/漫画/二创关键词打分（账号推送额外加分）、排除广告词、按 7 天去重，每天选 1 个新选题。
1. **指定视频链接创作**：在设置页「指定视频链接创作」粘贴某个视频链接与创作要求，或让助手调用 `comic_loop_from_url`。插件解析该视频标题、简介与字幕（B站支持 `/x/player/v2` 字幕），抖音/小红书等可配置 `sources.accountFeed.videoCommandTemplate` 用已登录浏览器抓取 `{url}` `{platform}` `{cookie}` `{output}`；随后仅针对这条视频走后续分镜、绘图、剪辑与文案，且不受每日去重与每日一次限制。
2. **脚本与文案**：调用本机 Ollama `/api/generate`（默认 `qwen2.5:7b`）生成竖屏分镜脚本、每格英文绘图提示词与四平台文案；Ollama 不可用时回退到确定性模板，不会让整条流程中断。
3. **绘图**：三种模式任选——
   - `comfyui`（默认）：向本机 ComfyUI `/prompt` 提交 API 格式 workflow，轮询 `/history` 并下载 `/view` 图片；如果已有 ComfyUI 工作流 JSON，可填 `drawing.workflowTemplate`，用 `__PROMPT__`、`__NEGATIVE__`、`__WIDTH__`、`__HEIGHT__`、`__SEED__`、`__PREFIX__` 占位符替换；无模板时自动构建 CheckpointLoaderSimple → CLIPTextEncode → EmptyLatentImage → KSampler → VAEDecode → SaveImage 流程并自动读取可用 checkpoint。
   - `dsh_tool`：调用你已安装的 DSH 绘图工具（填工具名），接收返回路径或 base64 图片。
   - `command`：调用本机任意脚本/程序，模板变量 `{prompt}` `{negative}` `{output}` `{width}` `{height}` `{index}` `{panel}` `{total}`。
4. **剪辑**：`ffmpeg`（默认）用 concat 拼图、缩放裁切到 1080×1920、生成 SRT 字幕并烧录、可选 BGM，输出 `comic_short.mp4`；也可切到 `dsh_tool` 或 `command` 调用你电脑上的剪辑软件。
   - `command` 模板变量：`{panels}`（所有图片路径，空格分隔）、`{panel0}`、`{output}`（目标 mp4 路径）、`{srt}`（字幕文件）、`{workdir}`、`{width}`、`{height}`、`{fps}`、`{seconds}`；`.bat`/`.cmd` 会自动走 `cmd.exe /c`。调用后插件会检查 `{output}` 文件是否生成。
   - **v1.1.0 连续动画视频（可选）**：`video.enabled: true` 时先执行 `src/videoGen.js`，把每格漫画上传给 ComfyUI 并作为 `Wan22ImageToVideoLatent.start_image` 生成动画（内置 `presets/wan22_ti2v_5b_i2v.api.json`，Wan 2.2 TI2V-5B 原生节点），每段轮询 `/history` 下载 mp4，再 ffmpeg 拼接成 `clips/stitched.mp4`；也支持 `video.provider: 'command'` 或自定义 `video.workflowTemplate` 接 3D 渲染工作流。随后 `produceVideo` 以该连续视频为底片烧录字幕、配音/口型与混音。
   - **v1.1.0 配音与口型（可选）**：`audio.ttsProvider`（`command` / `dsh_tool`）逐格生成配音并合成 `voice.wav`，台词写入 `voice_script.json`；`audio.lipsyncProvider`（`command` / `dsh_tool`）在拼接后的视频上做口型同步，适合把 3D 渲染也挂在同一处；最终 `src/audio.js` 的 `muxBaseVideo` 把配音与 `audio.bgmPath`（25% 音量）混音并输出成片。
5. **文案与发布**：在 `runs/<日期>/<runId>/publish/copy.json`、`copy.md` 保存四平台文案、分镜与视频路径。默认 **只生成草稿、不自动发布**；把 `allowAutoPublish` 设为 `true` 且 `publishMode` 设为 `auto` 后，YouTube 可用 Data API 上传（默认 `private`），B站/抖音/小红书可分别配置 `command`（调用上传脚本/浏览器自动化）、`dsh_tool`（调用已安装插件工具）或 `api`（自定义上传接口）。审核后也可以调用 `comic_loop_publish_run` 按 runId 补发。

定时调度在 `schedule.time` 之后每天只尝试一次成功运行；若运行失败，`schedule.retryIntervalMs`（默认 1800000，即 30 分钟）会限制失败重试频率，避免每分钟重复跑失败的 ComfyUI/绘图任务。修好配置后可点击输入框停靠区的状态按钮立即重跑。

## 安装与配置

在目标电脑的 DSH 插件管理器中安装本压缩包并启用插件，然后按本机环境设置配置：

- **图形界面（推荐）**：打开 DSH「设置」→ 左侧「漫画热点循环」，先在「账号登录与授权」粘贴 Cookie / Token 并点「保存并检测」（或配置已登录浏览器的工具/脚本），再填写选题模式与账号抓取方式、Ollama 地址/模型、ComfyUI 地址与 Checkpoint 模型文件名、绘图与剪辑方式、ffmpeg 路径、每日运行时间、巡检平台、发布设置，点「保存设置」立即写入插件配置；顶部「▶ 立即运行一次」按账号推送跑一轮，「指定视频链接创作」卡片可直接按单条视频创作（默认只生成草稿）。
- 也可通过 `comic_loop_configure` 工具或编辑插件配置行设置：

```yaml
schedule:
  enabled: true
  time: '09:00'
sources:
  accountFeed:
    mode: 'account'
    maxItems: 30
    platforms: ['bilibili', 'douyin', 'youtube', 'xiaohongshu']
    toolName: ''
    commandTemplate: ''
    feedUrl: ''
    cookie: 'SESSDATA=...'
    youtubeChannelIds: []
    videoCommandTemplate: ''
  youtube:
    accessToken: ''
llm:
  ollamaBaseUrl: 'http://127.0.0.1:11434'
  model: 'qwen2.5:7b'
drawing:
  provider: 'comfyui'
  comfyuiBaseUrl: 'http://127.0.0.1:8188'
  checkpoint: '你的模型文件名.safetensors'
  panels: 6
editing:
  provider: 'ffmpeg'
  ffmpegPath: 'ffmpeg'
allowAutoPublish: false
publishMode: 'draft'
publishing:
  platforms: ['youtube', 'bilibili', 'douyin', 'xiaohongshu']
video:
  enabled: false                      # 设为 true 启用 Wan 2.2 连续动画
  provider: 'comfyui'
  mode: 'i2v'
  width: 832
  height: 480
  frames: 81                          # 4n+1：49/81/121
  fps: 24
  workflowTemplate: ''                # 可粘贴任意 ComfyUI API 工作流 JSON（含 3D）
audio:
  ttsProvider: 'none'                 # command / dsh_tool
  ttsCommandTemplate: '"D:\\TTS\\run.bat" "{text}" "{output}"'
  lipsyncProvider: 'none'             # command / dsh_tool
  lipsyncCommandTemplate: '"D:\\AI\\lipsync.bat" "{video}" "{audio}" "{output}"'
```

### 使用已安装的 DSH 绘图/剪辑插件

```yaml
drawing:
  provider: 'dsh_tool'
  dshToolName: '你的绘图工具名'
editing:
  provider: 'dsh_tool'
  dshToolName: '你的剪辑工具名'
```

### 调用本机剪辑软件或上传脚本

```yaml
drawing:
  provider: 'command'
  commandTemplate: '"D:\\AI\\ComfyUI\\run_panel.bat" "{prompt}" "{output}"'
editing:
  provider: 'command'
  commandTemplate: '"D:\\tools\\editor_cli.exe" --images "{panels}" --srt "{srt}" --out "{output}"'
publishing:
  douyin:
    mode: 'command'
    uploadCommand: '"D:\\tools\\upload_douyin.bat" "{video}" "{title}" "{copy}"'
```

## 工具与状态页

插件提供 6 个 Agent 工具：`comic_loop_status`、`comic_loop_scan`、`comic_loop_run`、`comic_loop_from_url`、`comic_loop_configure`、`comic_loop_publish_run`，以及 `GET /api/comic-loop/status`、`GET|POST /api/comic-loop/config`、`POST /api/comic-loop/run`、`POST /api/comic-loop/from-url` 本地接口。输入框停靠区提供 🎬 状态按钮：空闲显示「空闲」、运行中显示「运行中」、上次失败显示红色「待修复」，悬停可看到上次运行时间、失败原因与下次运行时间，点击即可立即运行一次。

## 输出目录

所有产物都在 `<dataDir>/runs/<日期>/<runId>/`：`script.json`、`panels/panel_XX.png`、`video/comic_short.mp4`、`video/subtitles.srt`、`publish/copy.json`、`publish/copy.md`、`manifest.json`、`run.json`。连续视频模式还会有 `clips/clip_XX.mp4`、`clips/stitched.mp4`，配音/口型开启时还有 `video/voice.wav`、`video/voice_script.json`、`video/lipsync.mp4`。默认 `dataDir` 为用户主目录下的 `.dsh-comic-trend-loop`。迁移与二次修改速查见 [MIGRATION.md](MIGRATION.md)。

## 限制

- 抖音、小红书没有官方公开关注流 / 视频详情 / 上传 API；要刷自己账号的推送并按单条视频创作，需要配置 `sources.accountFeed.toolName` 或 `commandTemplate`（用已登录浏览器 Profile 抓取）及 `videoCommandTemplate`；自动发布需配置上传命令/工具/接口并自行遵守平台条款与登录态要求。
- 自动发布默认关闭，且 YouTube 默认 `private`，以避免未审核内容直接公开。
- 二创请遵守原作版权与平台规则，本插件生成的是原创致敬/改编分镜，不复制原作画面。
