# 漫画热点自动循环 / Comic trend loop

DSH 插件包：每日读取**自己账号**在 B站、抖音、YouTube、小红书上的游戏 / 二创相关推送（可切换全站热点），也支持**直接丢一个视频链接**按该视频创作；用本机 Ollama 写分镜与多平台文案，调用 ComfyUI 或已安装的 DSH 绘图工具画漫画，用 ffmpeg 或本机剪辑软件剪成竖屏短视频，并生成草稿或按配置发布。

详细配置见 [中文文档](docs/DETAIL.zh.md) / [English](docs/DETAIL.md)；迁移到另一台电脑与二次修改见 [迁移速查](docs/MIGRATION.md)。

v1.1.0 新增：可选**连续动画视频**（内置 Wan 2.2 TI2V-5B 图生视频工作流 + 自动拼接）、可选 **TTS 配音 / 口型同步 / 混音**，以及设置页「导出当前配置」与「迁移到另一台电脑」卡片；默认关闭，不影响原有流程。

## 在另一台电脑上安装

1. 把 `dsh-comic-trend-loop.zip` 拷到那台电脑。
2. 打开 DSH → 插件管理器 → 从本地压缩包安装（Install bundle from zip），选择该 zip 并启用。
3. 打开 DSH → 设置 → 左侧「漫画热点循环」：
   - 先在「账号登录与授权（刷自己的关注流）」里选一种方式提供登录态：粘贴各平台 Cookie / YouTube OAuth Token 并点「保存并检测」，或配置已登录浏览器的 DSH 工具 / 本地抓取脚本 / JSON 订阅地址。插件**不会**自动登录或控制你的浏览器去刷视频；Cookie / Token 只存本机配置文件且界面不回显；
   - 「选题来源：自己的账号推送」里选择「只看自己账号的相关推送」，按需填写浏览器工具名、本地脚本命令模板、视频信息抓取脚本与 YouTube 订阅频道 ID；
   - 「指定视频链接创作」里粘贴任意视频链接与创作要求，点「▶ 按此视频链接创作」即可针对该条视频出漫画短视频；
   - 填写 Ollama 地址/模型、ComfyUI 地址与 Checkpoint 模型文件名、绘图/剪辑方式、ffmpeg 路径、每日运行时间与发布设置，点「保存设置」即生效。
   也可以在对话里用 `comic_loop_from_url`、`comic_loop_configure` 等工具或编辑插件配置行。
4. 先运行 `comic_loop_scan` 验证账号推送来源，再运行 `comic_loop_run` 做一次端到端演练（默认只出草稿，不发布）；或直接把视频链接发给助手调用 `comic_loop_from_url`。
5. 确认画面、剪辑和文案无误后，再设置 `allowAutoPublish: true`、`publishMode: 'auto'` 并配置各平台上传方式。

## 默认行为

- 每天 `09:00`（Asia/Shanghai）运行一次；运行记录与产物在 `<dataDir>/runs/<日期>/<runId>/`。
- 默认只生成草稿：`copy.json`、`copy.md`、`manifest.json`、`panels/*.png`、`video/comic_short.mp4`、`video/subtitles.srt`。
- 自动发布默认关闭；YouTube 若启用上传默认 `private`。
- 连续视频模式额外产物：`clips/clip_XX.mp4`、`clips/stitched.mp4`、`video/voice.wav`、`video/voice_script.json`、`video/lipsync.mp4`（如启用）。

## 连续动画与配音（可选，默认关闭）

设置页打开「连续动画视频」后，先由 Wan 2.2 TI2V-5B 把每格分镜生成动画并拼接，再做字幕、配音、口型与混音；也可在 `video.workflowTemplate` 里换任意 ComfyUI API 工作流（含 3D 渲染），在 `audio.ttsCommandTemplate` / `audio.lipsyncCommandTemplate` 里接本机 TTS、口型或 3D 软件。模型准备与参数见 [迁移速查](docs/MIGRATION.md) 与 [预设说明](presets/README.md)。
