# Comic Trend Loop

A DSH plugin bundle that reads daily game and fan-creation feeds from **your own accounts** on Bilibili, Douyin, YouTube, and Xiaohongshu (switchable to site-wide trending), or creates a comic short from **a video URL you provide directly**. It uses local Ollama to write storyboards and multi-platform copy, ComfyUI or an installed DSH drawing tool to render the comic panels, ffmpeg or a local video editor to cut a vertical short video, and either saves a draft or publishes according to your configuration.

For detailed setup, see [English Documentation](docs/DETAIL.md) and [Chinese Documentation](docs/DETAIL.zh.md). For moving to another computer and further customization, see [Migration Guide](docs/MIGRATION.md).

New in v1.1.0: optional **continuous animated video** (built-in Wan 2.2 TI2V-5B image-to-video workflow with automatic stitching), optional **TTS narration, lip sync, and audio mixing**, plus **Export Current Configuration** and **Migrate to Another Computer** cards in the settings page. All are disabled by default and do not affect the original workflow.

## Installing on Another Computer

1. Copy `dsh-comic-trend-loop.zip` to the target computer.
2. Open DSH, go to Plugin Manager, choose **Install bundle from zip**, select the zip file, and enable it.
3. Open DSH, go to Settings, then select **Comic Trend Loop** in the left sidebar:
   - Under **Account Login and Authorization**, choose a way to provide your session state: paste platform cookies or a YouTube OAuth token and click **Save & Check**, or configure a logged-in DSH browser tool, a local scraper script, or a JSON subscription URL. The plugin **never** logs in automatically or controls your browser to watch videos. Cookies and tokens are stored only in local configuration files and are never echoed back in the interface.
   - Under **Topic Source: Own Account Feed**, select **Own account relevant feed only** and, as needed, fill in the browser tool name, local script command template, video metadata scraper script, and YouTube subscription channel IDs.
   - Under **Create from a Specific Video URL**, paste any video link and your creative requirements, then click **Create from This Video URL** to generate a comic short based on that video.
   - Enter the Ollama address and model, ComfyUI address and checkpoint model filename, drawing and editing method, ffmpeg path, daily run time, and publishing settings, then click **Save Settings**.
   You can also use the `comic_loop_from_url` and `comic_loop_configure` tools in a conversation, or edit the plugin configuration file directly.
4. Run `comic_loop_scan` first to verify your account feed source, then run `comic_loop_run` for an end-to-end dry run (drafts only by default, no publishing). Alternatively, send a video URL to the assistant to invoke `comic_loop_from_url`.
5. Once the artwork, editing, and copy are verified, set `allowAutoPublish: true` and `publishMode: 'auto'` and configure the upload method for each platform.

## Default Behavior

- Runs once daily at `09:00` (Asia/Shanghai). Run records and outputs are stored under `<dataDir>/runs/<date>/<runId>/`.
- Draft only by default: `copy.json`, `copy.md`, `manifest.json`, `panels/*.png`, `video/comic_short.mp4`, `video/subtitles.srt`.
- Auto-publishing is disabled by default; when YouTube upload is enabled, its visibility defaults to `private`.
- Continuous video mode adds: `clips/clip_XX.mp4`, `clips/stitched.mp4`, `video/voice.wav`, `video/voice_script.json`, `video/lipsync.mp4` (when enabled).

## Continuous Animation and Narration (Optional, Off by Default)

When **Continuous Animated Video** is enabled in settings, Wan 2.2 TI2V-5B first animates each storyboard panel and stitches the clips, then generates subtitles, narration, lip sync, and audio mixing. You can replace `video.workflowTemplate` with any ComfyUI API workflow (including 3D rendering), and connect local TTS, lip-sync, or 3D software through `audio.ttsCommandTemplate` and `audio.lipsyncCommandTemplate`. See the [Migration Guide](docs/MIGRATION.md) and [Presets](presets/README.md) for model preparation and parameters.
