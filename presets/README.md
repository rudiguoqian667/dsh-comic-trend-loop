# ComfyUI 视频工作流预设

`wan22_ti2v_5b_i2v.api.json` 是 ComfyUI 原生 **Wan2.2 TI2V-5B 图生视频（I2V）** 的 API 格式工作流，可直接全文粘贴到设置页 →「连续 AI 视频（Wan2.2 / 视频模型）」→「视频 Workflow JSON」。

## 需要的模型文件（放到对应 ComfyUI 目录）

| 节点 | 文件 | 目录 |
| --- | --- | --- |
| UNETLoader | `wan2.2_ti2v_5B_fp16.safetensors` | `models/diffusion_models/` |
| CLIPLoader (`type: wan`) | `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | `models/text_encoders/` |
| VAELoader | `wan2.2_vae.safetensors` | `models/vae/` |

如果 ComfyUI 装了 `ComfyUI-VideoHelperSuite`，`VHS_VideoCombine` 会直接输出 mp4；若没装，可把节点 11 换成原生 `CreateVideo` + `SaveVideo`（设置页 JSON 里改两行即可），插件也支持接收图片序列并自动用 ffmpeg 合成。

## 可用占位符（插件提交前自动替换）

| 占位符 | 含义 |
| --- | --- |
| `__PROMPT__` | `video.promptPrefix` + 该格分镜提示词 + `motionPromptSuffix` |
| `__NEGATIVE__` | `video.negativePrompt` |
| `__WIDTH__` / `__HEIGHT__` | `video.width` / `video.height` |
| `__FRAMES__` | `video.frames`（必须为 4n+1：49 / 81 / 121） |
| `__FPS__` | `video.fps`（Wan 2.2 原生 24） |
| `__STEPS__` / `__CFG__` / `__SHIFT__` | `video.steps` / `video.cfg` / `video.shift` |
| `__SEED__` | `video.seed >= 0` 时按分镜序号递增，否则随机 |
| `__PREFIX__` | `comic_loop/clip_XX_时间戳` |
| `__IMAGE__` | 当前分镜图片上传到 ComfyUI `/upload/image` 后的文件名 |
| `__LAST_IMAGE__` | 下一分镜图片名（首尾帧 FLF2V 工作流用） |

## 显存与速度参考（RTX 5060 Ti 16GB）

| 分辨率 × 帧数 | 显存峰值 | 单段耗时 |
| --- | --- | --- |
| 1024×576 × 121f | ~15.8 GB | ~5 分钟 |
| 1280×704 × 121f | ~15.8 GB | ~9 分钟 |

建议先用 `832×480 × 81f`（约 3.4 秒/段）跑通整条流程，再逐步调大；`video.pollTimeoutMs` 默认 900000（15 分钟），显存小或帧数高时不要调太低。

## 首尾帧（FLF2V）与连续镜头

- 默认 `video.mode = 'i2v'`：每格画面作为该段的第 1 帧，依次生成多段视频，再用 ffmpeg 无损拼接。画面主体一致，但段与段之间可能有硬切感。
- 想让镜头更连贯，可把 `video.mode` 设为 `flf2v`，并换用支持首尾帧的 Wan2.2 FLF2V 工作流（把 `__IMAGE__` 作为第一帧、`__LAST_IMAGE__` 作为最后一帧），或在提示词中写明运镜方向。
- 3D 模型二创（如「明日方舟：终末地」角色模型）不需要走 Wan 生成运动：直接在 Blender/MMD 里做好骨骼动画，把 `video.provider` 设为 `command` 由本地脚本渲染，再走同一套配音/字幕/发布流程即可。
