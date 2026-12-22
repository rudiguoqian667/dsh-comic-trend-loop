![Preview](preview.svg)

# Comic trend loop

A daily, reviewable DSH loop that connects trend scanning, scriptwriting, panel drawing, short-video editing, platform copy, and publishing.

> **Account login**: The plugin never logs in for you or drives your browser to scroll. Provide your own login state in **Settings → 账号登录与授权** (per-platform Cookie / YouTube OAuth Token, or a logged-in browser DSH tool, local script, or JSON feed URL). Secrets stay in the local DSH config file and are never echoed back to the UI; `GET /api/comic-loop/login-status`, `POST /api/comic-loop/login`, `POST /api/comic-loop/logout` check, save, and clear them (Bilibili / YouTube are verified live).

## Pipeline

1. **Scan**: `sources.accountFeed.mode` defaults to `account` — only your own account's gaming/fan-work related feed is used (not public hot lists). Configure a DSH browser tool (`toolName`), a local logged-in-browser script (`commandTemplate`), a JSON feed URL, or fill `sources.accountFeed.cookie` for Bilibili recommended/following feed and `sources.youtube.accessToken` / `youtubeChannelIds` for YouTube subscriptions. `both` merges account feed with public hot lists; `hot` restores the legacy hot-list mode. Keyword scoring, exclusions, and 7-day dedup pick one fresh topic per day.
   - **Single video link**: use **Settings → 指定视频链接创作** or `comic_loop_from_url` with `{ url, notes }`. The plugin resolves the video's title, description, and subtitles (Bilibili `/x/player/v2`), or uses `sources.accountFeed.videoCommandTemplate` with `{url}` `{platform}` `{cookie}` `{output}` for Douyin/Xiaohongshu, then runs the rest of the pipeline only for that video (bypassing daily dedup).
2. **Write**: Calls local Ollama `/api/generate` (default `qwen2.5:7b`) for a vertical comic beat sheet, English prompts per panel, and Chinese/English platform copy; falls back to a deterministic template if Ollama is unavailable.
3. **Draw**: `comfyui` (default) submits an API-format workflow to `/prompt`, polls `/history`, and downloads `/view`; supports `drawing.workflowTemplate` with `__PROMPT__`, `__NEGATIVE__`, `__WIDTH__`, `__HEIGHT__`, `__SEED__`, `__PREFIX__` placeholders, or builds a standard CheckpointLoaderSimple → KSampler → SaveImage graph and auto-detects the checkpoint. `dsh_tool` calls an installed DSH drawing tool by name. `command` runs any local script with `{prompt}`, `{negative}`, `{output}`, `{width}`, `{height}`, `{index}`, `{panel}`, `{total}`.
4. **Edit**: `ffmpeg` (default) concatenates panels, crops to 1080×1920, burns generated SRT subtitles, optionally mixes BGM, and writes `comic_short.mp4`. `dsh_tool` and `command` allow delegating to your own editor.
   - `command` template variables: `{panels}`, `{panel0}`, `{output}`, `{srt}`, `{workdir}`, `{width}`, `{height}`, `{fps}`, `{seconds}`; `.bat`/`.cmd` templates run through `cmd.exe /c`, and the plugin verifies `{output}` exists afterwards.
   - **v1.1.0 optional continuous video**: set `video.enabled: true` to animate each panel with ComfyUI's native Wan 2.2 TI2V-5B I2V graph (`presets/wan22_ti2v_5b_i2v.api.json`, `src/videoGen.js`), upload stills via `/upload/image`, poll `/history`, download mp4, and stitch with ffmpeg before subtitling/mixing. Custom `video.workflowTemplate` or `video.provider: 'command'` lets you swap in any other video/3D workflow.
   - **v1.1.0 optional voice & lip-sync**: `audio.ttsProvider` (`command`/`dsh_tool`) generates per-panel narration into `voice.wav` + `voice_script.json`; `audio.lipsyncProvider` (`command`/`dsh_tool`) can run lip-sync or 3D rendering on the stitched video; `src/audio.js` muxes subtitles, voice, and BGM into `comic_short.mp4`.
5. **Publish**: Writes copy and drafts under `<dataDir>/runs/<date>/<runId>/publish/`. Publishing is **draft-only by default**; set `allowAutoPublish: true` and `publishMode: auto` to upload via YouTube Data API (default `private`) or configured `command` / `dsh_tool` / `api` adapters per platform. `comic_loop_publish_run` publishes an already-reviewed run by id.

## Setup

Install this bundle in DSH Plugin Manager and enable it, then configure in **Settings → 漫画热点循环** (account-feed mode & connectors, single-video creation, Ollama / ComfyUI path & checkpoint / drawing & editing provider / ffmpeg / schedule / publishing, with a Save button), or via `comic_loop_configure` / your plugin config row:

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
llm:
  ollamaBaseUrl: 'http://127.0.0.1:11434'
  model: 'qwen2.5:7b'
drawing:
  provider: 'comfyui'
  comfyuiBaseUrl: 'http://127.0.0.1:8188'
  checkpoint: 'your_model.safetensors'
  panels: 6
editing:
  provider: 'ffmpeg'
  ffmpegPath: 'ffmpeg'
allowAutoPublish: false
publishMode: 'draft'
```

## Agent tools and endpoints

`comic_loop_status`, `comic_loop_scan`, `comic_loop_run`, `comic_loop_from_url`, `comic_loop_configure`, `comic_loop_publish_run`; local endpoints `GET /api/comic-loop/status`, `POST /api/comic-loop/run`, `POST /api/comic-loop/from-url`, `GET|POST /api/comic-loop/config`. The composer dock button shows Idle / Running / red Needs setup (with last error and next run time on hover) and triggers an immediate run on click. Failed scheduled retries are throttled by `schedule.retryIntervalMs` (default 1800000 ms).

## Limitations

Douyin and Xiaohongshu have no official public account-feed / video-detail / upload API: configure `sources.accountFeed.toolName` or `commandTemplate` (and `videoCommandTemplate` for single-video mode) using a logged-in browser profile, and configure upload commands/tools for publishing. Auto-publish is off by default and YouTube uploads default to `private`. Create original transformative fan art and respect platform terms and copyrights.
