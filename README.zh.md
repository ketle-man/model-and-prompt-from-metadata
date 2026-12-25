# Model and Prompt from Metadata

**语言：** [English](README.md) | [日本語](README.ja.md)

---

这是一个 ComfyUI 自定义节点，旨在快速复用使用 **SD1.5 / SDXL / Illustrious** 模型生成的图像元数据，从而加速整体工作流程。

只需将 PNG / WebP 图像或工作流 JSON 拖放到节点上，即可从嵌入的元数据中提取 Checkpoint、VAE 和提示词，并自动填入节点。可以立即重现过去的生成设置，缩短反复试验的周期。

除 ComfyUI 生成的图像外，还支持由 **Stable Diffusion WebUI / SD Forge neo / Fooocus** 生成的图像，以及 **ComfyUI-Custom-Scripts 的 Workflow Image**。

### 不支持的模型

**Flux、QWEN、zImage** 等基于 UNet 架构的模型与 Checkpoint 系模型结构不同，不在本节点的支持范围内。拖入包含这些模型的文件时，节点将显示检测到的模型名称。

对于使用 UNet 系模型的工作流，推荐使用 **[Workflow Studio](https://github.com/ketle-man/ComfyUI-Workflow-Studio)**。其 **Library → Information 标签页**全面支持 Flux.2、Qwen-Image、Z-Image、WAN2.2、HiDream 等各类 UNet 架构，可将检测到的模型和提示词直接拖放到 ComfyUI 画布上。详见下方 [Workflow Studio 集成](#workflow-studio-集成)。

> **显示方式：** 同时支持 Nodes 2.0（Modern Node Design）和传统画布显示。
>
> **界面语言：** 根据浏览器的语言设置自动切换为中文 / 英语 / 日语。

---

## 截图

![四个节点的默认状态](docs/Screenshot.png)

*四个节点：LoRA from Metadata、Model-Prompt from Metadata、Model from Metadata、CLIP Text Encode edit+。*

![加载元数据后的状态](docs/Screenshot_sample.png)

*左：LoRA from Metadata — 检测到 LoRA 并自动分配至槽位 1。中：Model-Prompt from Metadata — 自动选中 Checkpoint、VAE 和提示词。右：Model from Metadata — 检测到基于 UNet 的模型（Flux），提示直接使用工作流。*

---

## 节点列表

### Model from Metadata (`ImageMetadataCheckpointLoader`)

**分类：** `loaders`

拖入 PNG / WebP / JSON 文件，加载 Checkpoint 和 VAE。

**输出**

| 名称 | 类型 | 说明 |
|---|---|---|
| model | MODEL | 已加载的模型 |
| clip | CLIP | CLIP |
| vae | VAE | VAE（选择"None"时使用 Checkpoint 内置 VAE）|
| image | IMAGE | 拖放的图像（未拖放时为 64x64 黑色图像）|

---

### Model-Prompt from Metadata (`ImageMetadataPromptLoader`)

**分类：** `loaders`

除 Checkpoint 和 VAE 外，还可提取并编码正向 / 负向提示词。支持 PNG / WebP / JSON。

**输出**

| 名称 | 类型 | 说明 |
|---|---|---|
| model | MODEL | 已加载的模型 |
| clip | CLIP | CLIP |
| vae | VAE | VAE |
| positive | CONDITIONING | 正向条件 |
| negative | CONDITIONING | 负向条件 |
| positive_text | STRING | 正向提示词（原始文本）|
| negative_text | STRING | 负向提示词（原始文本）|
| image | IMAGE | 拖放的图像（未拖放时为 64x64 黑色图像）|

---

### LoRA from Metadata (`ImageMetadataLoRALoader`)

**分类：** `loaders`

按顺序应用最多 3 个 LoRA 模型。拖入 PNG / WebP / JSON 可自动从元数据中检测并分配 LoRA。

**输入**

| 名称 | 类型 | 说明 |
|---|---|---|
| model | MODEL | 模型 |
| clip | CLIP | CLIP |
| metadata | METADATA | （可选）来自上游节点的元数据 |

**输出**

| 名称 | 类型 | 说明 |
|---|---|---|
| model | MODEL | 应用 LoRA 后的模型 |
| clip | CLIP | 应用 LoRA 后的 CLIP |

---

### CLIP Text Encode edit+ (`CLIPTextEncodeEditPlus`)

**分类：** `conditioning`

具有四种模式的 CLIP 编码器：使用接收到的原始文本（RAW）、手动编辑版本（EDIT），或将第二段文本插入主提示词之前（front）或之后（back）。通常放置两个，分别用于正向和负向提示词。

- **EDIT 文本区域**：首次连接时自动复制接收到的文本，可自由编辑
- **RAW / EDIT / front / back 按钮**：选择用于编码的文本
- **front**：将 `text2`（若未连接则使用 EDIT 文本）插入 `text1` **之前**，以逗号分隔
- **back**：将 `text2`（若未连接则使用 EDIT 文本）插入 `text1` **之后**，以逗号分隔
- 连接 `text2` 时，EDIT 文本区域将变暗（front / back 模式下不使用 EDIT 文本）
- 使用 EDIT 模式时，`text1` 无需连接

**输入**

| 名称 | 类型 | 说明 |
|---|---|---|
| clip | CLIP | CLIP |
| text1 | STRING | （可选）要编码的主提示词（连接其他节点的 STRING 输出）|
| text2 | STRING | （可选）在 front / back 模式下插入的文本 |

**输出**

| 名称 | 类型 | 说明 |
|---|---|---|
| conditioning | CONDITIONING | 编码后的条件 |
| text | STRING | 实际用于编码的最终文本字符串 |

---

## 使用方法

### Model-Prompt from Metadata / Model from Metadata

1. 将 PNG / WebP 图像或工作流 JSON 拖放到节点上的拖放区（或点击选择文件）。
2. 元数据解析完成后，将显示检测到的 Checkpoint、VAE 和提示词列表。
3. 点击列表中的项目进行选择。已安装的模型显示 ✓，未安装的显示 ✗。
4. **若仅检测到 1 个 Checkpoint 且已安装，则自动选中。**
5. **若仅检测到 1 个 VAE 且已安装，也会自动选中。** 若工作流中没有 VAELoader，则自动选择"None"。如需手动修改，请从列表中选择。
6. **若仅检测到 1 个提示词，则自动选中。** 检测到多个时，点击选中并在下方预览区查看完整内容。
7. **拖放图像后，拖放区将切换为图像预览**，该图像可从 `image` 输出获取。点击预览可将其关闭，检测结果和 `image` 输出也会随之清除。

### CLIP Text Encode edit+

1. 将 **Model-Prompt from Metadata** 的 `positive_text` / `negative_text` 输出分别连接到两个节点的 `text1` 输入。
2. 连接后，EDIT 文本区域自动填入相同内容。
3. 按需编辑文本区域，然后选择模式：
   - **RAW**：直接使用 `text1`
   - **EDIT**：使用手动编辑的文本（无需连接 `text1`）
   - **front**：将 `text2`（或 EDIT 文本）以逗号分隔插入 `text1` **之前**
   - **back**：将 `text2`（或 EDIT 文本）以逗号分隔插入 `text1` **之后**

### 拖入 UNet 系模型文件时

如[上文](#不支持的模型)所述，拖入包含 UNETLoader + CLIPLoader 配置的工作流或 SD Forge neo Flux / UNet 图像时，节点将显示检测到的模型名称。如需完整支持这些工作流，请使用 **[Workflow Studio](https://github.com/ketle-man/ComfyUI-Workflow-Studio)**，详见下方 [Workflow Studio 集成](#workflow-studio-集成)。

---

## Workflow Studio 集成

> **[ComfyUI-Workflow-Studio](https://github.com/ketle-man/ComfyUI-Workflow-Studio)** — 一款面向 ComfyUI 的综合工作流、资产管理与生成 UI 扩展插件。

本节点专注于快速复用 Checkpoint 系（SD1.5 / SDXL / Illustrious）的元数据，而 **Workflow Studio** 将这一能力延伸至*所有*模型架构，包括 Flux.2、Qwen-Image、Z-Image、WAN2.2、HiDream 等。两者天然互补。

### Library → Information 标签页

Workflow Studio 侧边栏中的 **Information 标签页（I）** 是本节点在 UNet 系工作流场景下的直接对应功能。

1. 将 ComfyUI 生成的 PNG / WebP 或工作流 JSON 拖放到侧边栏中。
2. 检测到的资产会分三个子标签页呈现：
   - **model** — 检测 Checkpoint、VAE、Diffusion Model、Text Encoder；将任意条目拖拽（或双击）即可在画布上放置对应的加载节点（`CheckpointLoaderSimple`、`VAELoader`、`UNETLoader`、`CLIPLoader`）
   - **lora** — 显示含 `strength_model / strength_clip` 的 LoRA 列表；拖拽单个条目放置 `LoraLoader`；拖拽 **Multiple LORA** 行可将所有 LoRA 一次性填入单个 `Lora Loader (LoraManager)` 节点
   - **prompts** — 带 POS / NEG 标签的提示词列表；拖拽任意条目可在画布上放置预填文本的 `CLIPTextEncode` 节点

支持的节点类型涵盖 `UNETLoader`、`UnetLoaderGGUF`、`UNETLoaderGGUF`、`CLIPLoader`、`DualCLIPLoader`、`TripleCLIPLoader`、`QuadrupleCLIPLoader` 等，覆盖当前主流模型架构。

### Gallery ↔ Metadata ↔ GenerateUI 标签页联动

Workflow Studio 各标签页紧密协作，带来极高的工作效率：

| 联动流程 | 说明 |
|---|---|
| **Gallery → GenerateUI** | 在 Gallery 中点击图像的 **Load GenUI** 按钮，即可将其嵌入的工作流直接加载到 GenerateUI 标签页，无需手动导出 JSON |
| **Gallery → Metadata** | 详情面板的 **Metadata 标签页**自动从所选图像的嵌入工作流中提取并展示模型、LoRA 和提示词信息 |
| **Metadata → GenUI / Prompt** | 在 Metadata 标签页中，点击 **GenUI:P/N** 可将提示词推送至 GenerateUI，点击 **Prompt:P/N** 可设置 Prompt 标签页的预设 |
| **Library（I 标签页）→ 画布** | 从 Information 标签页将模型或提示词直接拖到画布，数秒内即可完成工作流的构建或扩展 |

从一张参考图像出发，在浏览器内即可完成模型、LoRA、提示词的全部配置，一键重现生成设置。

---

## 支持的文件格式

| 来源 | 格式 | 备注 |
|---|---|---|
| ComfyUI | PNG（`prompt` 数据块）| 支持 API 格式和 LiteGraph 格式 |
| ComfyUI | WebP（EXIF `workflow:` / `prompt:` 条目）| 从 EXIF 数据块提取 LiteGraph 或 API 格式 |
| ComfyUI | JSON 工作流 | 支持 API 格式和 LiteGraph 格式 |
| ComfyUI | 包含本节点的工作流 JSON / PNG | 恢复已保存的选择（ckpt、VAE、提示词）|
| ComfyUI-Custom-Scripts | Workflow Image PNG | 从 IEND 后的 `workflow` 数据块提取 LiteGraph 格式 |
| Workflow Studio | JSON 工作流 / PNG | 从 `WFS_PromptText` 提示词预设节点提取提示词 |
| SD WebUI / SD Forge neo | PNG（`parameters` 数据块）| 支持 Checkpoint 和 UNet 两种配置 |
| Fooocus | PNG（`parameters` JSON 数据块）| 提取 `base_model` / `vae` / 提示词 |

### 支持的自定义节点

| 节点 | 说明 |
|---|---|
| SDXLPromptStyler / SDXLPromptStylerAll | 自动提取提示词 |
| Lora Loader (LoraManager) | 自动检测并分配 LoRA（跳过 `active: false` 的无效条目）|
| Load LoRA (Model) / Load LoRA (Text Encoder)（ComfyUI 原生 LoRA 堆栈）| 自动检测 LoRA。两个节点中相同的 LoRA 合并为一条，包含模型强度和 CLIP 强度（跳过 `enabled: false` 的行）|
| Impact Wildcard Encode / Processor | 提取展开后的文本（populated_text）作为提示词 |

### 支持的新模型模板

对于以下 ComfyUI 官方模板，可将提示词区分为 positive / negative 提取（支持经由提示词增强开关、`PreviewAny`、`StringConcatenate` 的连线，以及子图内的节点）。

- Fibo 2.0（`TextEncodeFibo2`）、P-H3 Image（`PH3ImageConditioning`）、MOSS-Image
- MiniMax H3 / FastH3 OmniRef / Pika-H3-Flex（`MiniMaxH3ImageToVideo`、`MiniMaxH3ReferenceToVideo`）
- Gemini / Nano Banana（`GeminiImageNode`、`GeminiNanoBanana2` 等）以及 Kling、Wan、Vidu 等 API 视频节点（将节点自身的 prompt 作为 positive 提取）

不在此列表中的节点，也会根据输入的名称和值进行读取（v1.5.0）：

- **合作伙伴 API 节点**（Seedance、GPT Image、Kling、Seedream 等）：模型名称和提示词。此节点无法加载这些模型，因此仅显示名称
- **其他模型**（ControlNet、CLIP Vision、放大模型、检测模型、LLM 等）：在"其他模型"中连同类型一起显示
- LLM 在生成过程中写出的文本不会保存在文件中，因此无法读取

---

## 安装

```
ComfyUI/
└── custom_nodes/
    └── model-and-prompt-from-metadata/   ← 将本仓库放置于此
        ├── __init__.py
        ├── metadata_checkpoint_node.py
        └── js/
            ├── i18n.js
            ├── metadata_checkpoint.js
            ├── metadata_prompt.js
            ├── metadata_lora.js
            ├── clip_text_encode_edit_plus.js
            ├── litegraph_to_api.js
            ├── dom_zone.js
            ├── metadata_extra.js
            └── workflow_utils.js
```

重启 ComfyUI 后将自动加载。

---

## 文件结构

```
model-and-prompt-from-metadata/
├── __init__.py                        # 入口点 / WEB_DIRECTORY 设置
├── metadata_checkpoint_node.py        # Python 节点定义（4 个类）
└── js/
    ├── i18n.js                        # 多语言支持（en / zh / ja 自动检测）
    ├── dom_zone.js                    # 四个节点共用的显示区域（Nodes 2.0 / 传统显示）
    ├── litegraph_to_api.js            # 将工作流 JSON（LiteGraph）转换为带名称的输入
    ├── metadata_extra.js              # 补充未登记节点的模型和提示词
    ├── workflow_utils.js              # PNG 解析 / 元数据提取工具
    ├── metadata_checkpoint.js         # CheckpointLoader UI 扩展
    ├── metadata_prompt.js             # PromptLoader UI 扩展
    ├── metadata_lora.js               # LoRALoader UI 扩展
    └── clip_text_encode_edit_plus.js  # CLIP Text Encode edit+ UI
```
