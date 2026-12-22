# 迁移与二次修改速查（在另一台电脑上改插件）

这份文档专门给「把插件搬到另一台跑 Ollama + ComfyUI 的电脑，之后还要频繁改参数/换模型/接自己的脚本」的场景使用。所有可调项都集中在**设置页**或**一个配置对象**里，不需要改源码。

## 1. 迁移步骤

1. 在本机设置页点「⬇ 导出当前配置 JSON（不含密钥）」留档；Cookie / Token 等密钥不会导出，需在新电脑重新填。
2. 打包：在本插件目录执行 `Compress-Archive -Path * -DestinationPath ..\dsh-comic-trend-loop.zip -Force`（不要套一层父目录，zip 根目录应直接是 `index.js`、`package.json`、`src/`、`presets/` 等）。
3. 把 zip 拷到新电脑 → DSH 插件管理器 → 从本地压缩包安装 → 启用。
4. 打开 DSH「设置」→「漫画热点循环」，按下面顺序填写：
   - 账号登录与授权（Cookie / Token，或直接填本地抓取脚本 / 浏览器工具名）
   - Ollama 地址与模型名（新电脑上 `ollama list` 里的名字）
   - ComfyUI 地址、绘图 Checkpoint 文件名
   - 连续动画视频（Wan 2.2 TI2V-5B）：把 `video.enabled` 打开，模型放好后即可
   - 配音/口型（可选）：填本机 TTS 命令模板或 DSH 工具名
   - 剪辑（ffmpeg 或本机剪辑软件）、发布设置
5. 先跑 `comic_loop_scan` 确认选题来源，再跑 `comic_loop_run` 演练（默认只生成草稿）。

## 2. 改哪里最方便

| 想改什么 | 去哪里改 | 说明 |
| --- | --- | --- |
| 日常参数（模型、地址、分辨率、帧数、提示词、命令模板） | 设置页「漫画热点循环」或 DSH 插件配置行 | 即时生效，无需重启/重装 |
| 漫画分镜默认模板 | `presets/comic_panel.api.json`（如存在）或 `src/draw.js` 的 `buildComfyWorkflow` | 支持 `__PROMPT__ __NEGATIVE__ __WIDTH__ __HEIGHT__ __SEED__ __PREFIX__ __STEP__ __INDEX__` |
| Wan 2.2 连续动画视频模板 | `presets/wan22_ti2v_5b_i2v.api.json` | 或在设置页 `video.workflowTemplate` 直接粘贴 ComfyUI API JSON 覆盖，无需改文件 |
| 换视频模型 / 换 3D 渲染工作流 | 设置页 `video.workflowTemplate` 或 `presets/` 下新增 JSON | 占位符见 `presets/README.md` |
| 接自己的 TTS / 口型 / 3D 渲染软件 | 设置页 `audio.*` 命令模板 | 用 `{text}` `{output}` `{video}` `{audio}` 等变量，不写代码 |
| 默认值、新增配置项 | `src/config.js` 的 `defaults` + `publicConfig` | 新增字段后记得在 `publicConfig` 暴露，设置页才会显示 |
| 设置页表单布局 | `client.js` 的 `ComicLoopSettings` | React 卡片结构，`Card` / `Field` / `Toggle` / `Row` |
| 后端接口与定时任务 | `index.js` | `/api/comic-loop/*` 与 `timer.interval` |
| 主流程编排 | `src/pipeline.js` | 扫描 → 分镜 → 绘图 → 连续视频 → 剪辑 → 发布 |
| 单点调试 | `comic_loop_status` / `comic_loop_scan` / `comic_loop_run` / `comic_loop_from_url` / `comic_loop_configure` / `comic_loop_publish_run` | 可在对话里直接让助手调用 |

## 3. 连续动画视频（Wan 2.2 TI2V-5B）配置要点

`video.enabled: true` 时，每格漫画先生成一段动画，再用 ffmpeg 拼接，随后走字幕、配音、口型与混音；关闭时沿用旧的多图轮播剪辑流程。

必需模型文件（ComfyUI 官方 repackaged 版本）：
- `models/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors`（约 10 GB）
- `models/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`（约 6.7 GB）
- `models/vae/wan2.2_vae.safetensors`（约 1.4 GB）

关键参数：`width`/`height` 默认 `832×480`，`frames` 默认 `81`（必须 `4n+1`：49≈2s、81≈3.4s、121≈5s @24fps），`steps: 20`，`cfg: 5`，`shift: 8`，`sampler: uni_pc`，`scheduler: simple`。显存吃紧（如 16 GB 显卡）可降到 `640×352` + `49` 帧；RTX 5060 Ti 16G 上 81 帧通常几分钟一段。

插件通过 `POST /upload/image` 上传分镜图片，填入 `Wan22ImageToVideoLatent.start_image`，轮询 `/history/{prompt_id}`，从 `/view` 下载 mp4（输出也可能在 `gifs`/`images` 键下）。

## 4. 配音、口型与 3D 渲染的接法

- **配音 `audio.ttsProvider: command`**：模板示例 `"D:\\TTS\\edge.bat" "{text}" "{output}"`，脚本按 `{output}` 写 wav；插件会逐格生成 `voice_01.wav…` 并合成 `voice.wav`，台词写入 `voice_script.json`。
- **配音 `audio.ttsProvider: dsh_tool`**：填 `audio.ttsToolName`，工具接收 `{ text, speaker, output }`，返回音频路径或直接写 `{output}`。
- **口型 `audio.lipsyncProvider: command`**：模板示例 `"D:\\AI\\lipsync.bat" "{video}" "{audio}" "{output}"`，在拼接后的连续视频上做口型同步，输出到 `{output}`。3D 化渲染也可以挂在这一步：用同样的 `{video}`/`{output}` 契约调用你的 3D 渲染 CLI 或 ComfyUI 脚本。
- **混音**：最终的 `muxBaseVideo` 用 ffmpeg 做竖屏缩放裁切、烧录 SRT、把配音与 `audio.bgmPath`（BGM 自动 25% 音量）混成 AAC，输出 `video/comic_short.mp4`。

## 5. 常见坑

- ComfyUI API 工作流 JSON **不要**加 `_comment` 等非节点顶层键，否则会被当作节点 ID 提交失败。
- 设置页保存普通配置时，Cookie / Token / apiKey 会被 `stripSecrets` 过滤，避免被空值覆盖；密钥请始终在「账号登录与授权」卡片保存。
- 命令行模板中带空格的路径请用引号包住；`.bat`/`.cmd` 会自动走 `cmd.exe /c`。
- 插件配置实际落盘位置由 DSH 的 `configEditor` 决定，运行产物在 `dataDir`（默认 `~/.dsh-comic-trend-loop/runs/<日期>/<runId>/`）。
