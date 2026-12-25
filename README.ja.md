# Model and Prompt from Metadata

**言語:** [English](README.md) | [中文](README.zh.md)

---

**SD1.5 / SDXL / Illustrious** モデルを使った生成画像のメタデータを素早く再利用し、作業全体を加速させることを目的とした ComfyUI カスタムノードです。

PNG / WebP 画像またはワークフロー JSON をノードにドロップするだけで、埋め込まれたメタデータからチェックポイント・VAE・プロンプトを抽出してノードに反映します。過去に生成した画像の設定を即座に再現でき、試行錯誤のサイクルを短縮します。

ComfyUI 生成画像のほか、**Stable Diffusion WebUI / SD Forge neo / Fooocus** で生成した画像、および **ComfyUI-Custom-Scripts の Workflow Image** にも対応しています。

### 対象外モデルについて

**Flux・QWEN・zImage** 等の UNet 系モデルはチェックポイント系とは構成が異なり、本ノードの対象外です。これらのモデルを含むファイルをドロップした場合は、検出されたモデル名が表示されます。

UNet 系モデルを使ったワークフローには **[Workflow Studio](https://github.com/ketle-man/ComfyUI-Workflow-Studio)** が最適です。**Library → Information タブ**は Flux.2・Qwen-Image・Z-Image・WAN2.2・HiDream など幅広い UNet 系アーキテクチャに対応しており、検出したモデルやプロンプトを ComfyUI キャンバスへ直接ドラッグ配置できます。詳細は [Workflow Studio との連携](#workflow-studio-との連携) をご覧ください。

> **表示方式:** Nodes 2.0（Modern Node Design）と従来の表示の両方に対応しています。
>
> **UI 言語:** ブラウザの言語設定に応じて自動的に日本語 / 英語 / 中国語に切り替わります。

---

## スクリーンショット

![4ノードのデフォルト状態](docs/Screenshot.png)

*4つのノード: LoRA from Metadata、Model-Prompt from Metadata、Model from Metadata、CLIP Text Encode edit+。*

![メタデータ読み込み後の状態](docs/Screenshot_sample.png)

*左: LoRA from Metadata — LoRA が検出されスロット 1 に自動割り当て。中央: Model-Prompt from Metadata — チェックポイント・VAE・プロンプトが自動選択。右: Model from Metadata — UNet 系モデル（Flux）が検出され、ワークフローを直接使うよう案内。*

---

## ノード一覧

### Model from Metadata (`ImageMetadataCheckpointLoader`)

**カテゴリ:** `loaders`

PNG / WebP / JSON をドロップしてチェックポイントと VAE を読み込むノードです。

**出力**

| 名前 | 型 | 説明 |
|---|---|---|
| model | MODEL | 読み込んだモデル |
| clip | CLIP | CLIP |
| vae | VAE | VAE（「None」選択時はチェックポイント内蔵 VAE）|
| image | IMAGE | ドロップした画像（未ドロップ時は 64x64 の黒画像）|

---

### Model-Prompt from Metadata (`ImageMetadataPromptLoader`)

**カテゴリ:** `loaders`

チェックポイント・VAE に加えてポジティブ／ネガティブプロンプトも抽出・エンコードするノードです。PNG / WebP / JSON に対応。

**出力**

| 名前 | 型 | 説明 |
|---|---|---|
| model | MODEL | 読み込んだモデル |
| clip | CLIP | CLIP |
| vae | VAE | VAE |
| positive | CONDITIONING | ポジティブ条件付け |
| negative | CONDITIONING | ネガティブ条件付け |
| positive_text | STRING | ポジティブプロンプト（生テキスト）|
| negative_text | STRING | ネガティブプロンプト（生テキスト）|
| image | IMAGE | ドロップした画像（未ドロップ時は 64x64 の黒画像）|

---

### LoRA from Metadata (`ImageMetadataLoRALoader`)

**カテゴリ:** `loaders`

最大 3 スロットの LoRA を順番に適用するノードです。PNG / WebP / JSON をドロップするとメタデータから LoRA を自動検出・割り当てます。

**入力**

| 名前 | 型 | 説明 |
|---|---|---|
| model | MODEL | モデル |
| clip | CLIP | CLIP |
| metadata | METADATA | （任意）上流ノードからのメタデータ |

**出力**

| 名前 | 型 | 説明 |
|---|---|---|
| model | MODEL | LoRA 適用後モデル |
| clip | CLIP | LoRA 適用後 CLIP |

---

### CLIP Text Encode edit+ (`CLIPTextEncodeEditPlus`)

**カテゴリ:** `conditioning`

受け取ったプロンプトをそのまま使う（RAW）、手動編集版を使う（EDIT）、または第 2 テキストをメインプロンプトの前（front）・後ろ（back）に挿入する 4 つのモードを持つ CLIP エンコーダーです。ポジティブ用・ネガティブ用に 2 つ配置して使います。

- **EDIT テキストエリア**: 初回接続時に受け取ったテキストがコピーされ、自由に編集できます
- **RAW / EDIT / front / back ボタン**: エンコードに使用するテキストを切り替え
- **front**: `text2`（未接続の場合は EDIT テキスト）を `text1` の **前に** カンマ区切りで挿入
- **back**: `text2`（未接続の場合は EDIT テキスト）を `text1` の **後ろに** カンマ区切りで挿入
- `text2` が接続されている間、EDIT テキストエリアは薄く表示されます（front / back では EDIT テキストは使用されません）
- EDIT モード使用時は `text1` の接続は不要です

**入力**

| 名前 | 型 | 説明 |
|---|---|---|
| clip | CLIP | CLIP |
| text1 | STRING | （任意）エンコードするメインプロンプト（他ノードの STRING 出力を接続）|
| text2 | STRING | （任意）front / back モードで挿入するテキスト |

**出力**

| 名前 | 型 | 説明 |
|---|---|---|
| conditioning | CONDITIONING | エンコード済み条件付け |
| text | STRING | 実際にエンコードに使用された最終テキスト |

---

## 使い方

### Model-Prompt from Metadata / Model from Metadata

1. PNG / WebP 画像またはワークフロー JSON をノード上のドロップゾーンにドラッグ＆ドロップ（またはクリックしてファイル選択）。
2. メタデータが解析され、検出されたチェックポイント・VAE・プロンプトの一覧が表示されます。
3. 一覧からアイテムをクリックして選択。インストール済みのモデルには ✓、未インストールには ✗ が表示されます。
4. **チェックポイントが 1 件かつインストール済みの場合は自動選択**されます。
5. **VAE が 1 件インストール済みの場合も自動選択**されます。ワークフローに VAELoader がない場合は「None」が自動選択されます。手動で変更する場合はリストから選択してください。
6. **プロンプトが 1 件の場合は自動選択**されます。複数件の場合はクリックで選択し、下部のプレビューで全文を確認できます。
7. **画像をドロップした場合はドロップゾーンが画像プレビューに切り替わり**、その画像が `image` 出力から取得できます。プレビューをクリックすると解除され、検出結果と `image` 出力もクリアされます。

### CLIP Text Encode edit+

1. `Model-Prompt from Metadata` の `positive_text` / `negative_text` 出力をそれぞれのノードの `text1` 入力に接続します。
2. 接続時に EDIT テキストエリアに同じ内容がコピーされます。
3. テキストエリアを編集してプロンプトを調整し、モードボタンで動作を選択します：
   - **RAW**: `text1` をそのまま使用
   - **EDIT**: 手動編集したテキストを使用（`text1` の接続不要）
   - **front**: `text2`（または EDIT テキスト）を `text1` の前にカンマ区切りで挿入
   - **back**: `text2`（または EDIT テキスト）を `text1` の後ろにカンマ区切りで挿入

### UNet 系モデルのファイルをドロップした場合

[対象外モデルについて](#対象外モデルについて)の説明の通り、UNETLoader + CLIPLoader 構成のワークフローや SD Forge neo の Flux / UNet 構成画像をドロップすると、検出されたモデル名が表示されます。これらのワークフローをフル活用するには **[Workflow Studio](https://github.com/ketle-man/ComfyUI-Workflow-Studio)** をご利用ください。詳細は [Workflow Studio との連携](#workflow-studio-との連携) をご覧ください。

---

## Workflow Studio との連携

> **[ComfyUI-Workflow-Studio](https://github.com/ketle-man/ComfyUI-Workflow-Studio)** — ワークフロー・アセット管理・生成 UI を統合した ComfyUI 拡張プラグインです。

本ノードがチェックポイント系（SD1.5 / SDXL / Illustrious）のメタデータ再利用に特化しているのに対し、**Workflow Studio** は Flux.2・Qwen-Image・Z-Image・WAN2.2・HiDream など*あらゆる*モデルアーキテクチャに対応しています。両ツールは互いを補完する関係にあります。

### Library → Information タブ

Workflow Studio サイドパネルの **Information タブ（I）** は、UNet 系ワークフローにおける本ノードの直接的な対応機能です。

1. ComfyUI 生成の PNG / WebP またはワークフロー JSON をサイドパネルにドロップします。
2. 検出されたアセットが 3 つのサブタブに整理されて表示されます：
   - **model** — Checkpoint・VAE・Diffusion Model・Text Encoder を検出。アイテムをドラッグ（またはダブルクリック）するだけで、対応するローダーノード（`CheckpointLoaderSimple`・`VAELoader`・`UNETLoader`・`CLIPLoader`）がキャンバスに配置されます
   - **lora** — `strength_model / strength_clip` 付きの LoRA 一覧。ドラッグで `LoraLoader` を配置。**Multiple LORA** 行をドラッグすると全 LoRA を一括で `Lora Loader (LoraManager)` ノードに投入できます
   - **prompts** — POS / NEG バッジ付きのプロンプト一覧。ドラッグするとテキスト入力済みの `CLIPTextEncode` ノードをキャンバスに配置できます

対応ノードタイプは `UNETLoader`・`UnetLoaderGGUF`・`UNETLoaderGGUF`・`CLIPLoader`・`DualCLIPLoader`・`TripleCLIPLoader`・`QuadrupleCLIPLoader` など、現行の主要アーキテクチャを網羅しています。

### Gallery ↔ Metadata ↔ GenerateUI タブ連携

Workflow Studio の各タブは密に連携し、高い作業効率を実現します。

| 連携フロー | 内容 |
|---|---|
| **Gallery → GenerateUI** | Gallery の画像で **Load GenUI** をクリックすると、埋め込みワークフローをそのまま GenerateUI タブに読み込めます。JSON を手動でエクスポートする必要はありません |
| **Gallery → Metadata** | 詳細パネルの **Metadata タブ**が選択画像の埋め込みワークフローからモデル・LoRA・プロンプトを抽出・表示します |
| **Metadata → GenUI / Prompt** | Metadata タブの **GenUI:P/N** でプロンプトを GenerateUI に反映、**Prompt:P/N** で Prompt タブのプリセットとして設定できます |
| **Library（I タブ）→ キャンバス** | Information タブからモデルやプロンプトをキャンバスへドラッグするだけで、数秒でワークフローを構築・拡張できます |

参照画像から始めて、モデル・LoRA・プロンプトをすべてキャンバスに配置するまでをブラウザ内で完結できます。

---

## 対応ファイル形式

| ソース | 形式 | 備考 |
|---|---|---|
| ComfyUI | PNG（`prompt` チャンク）| API 形式・LiteGraph 形式どちらも対応 |
| ComfyUI | WebP（EXIF `workflow:` / `prompt:` エントリ）| EXIF チャンクから LiteGraph 形式または API 形式を抽出 |
| ComfyUI | JSON ワークフロー | API 形式・LiteGraph 形式どちらも対応 |
| ComfyUI | このノードを含むワークフロー JSON / PNG | 保存済みの選択値（ckpt・VAE・プロンプト）を復元 |
| ComfyUI-Custom-Scripts | Workflow Image PNG | IEND 後の `workflow` チャンクから LiteGraph 形式を抽出 |
| Workflow Studio | JSON ワークフロー / PNG | `WFS_PromptText` プロンプトプリセットノードのプロンプトを抽出 |
| SD WebUI / SD Forge neo | PNG（`parameters` チャンク）| Checkpoint 構成・UNet 構成どちらも対応 |
| Fooocus | PNG（`parameters` JSON チャンク）| `base_model` / `vae` / プロンプトを抽出 |

### 対応カスタムノード

| ノード | 説明 |
|---|---|
| SDXLPromptStyler / SDXLPromptStylerAll | プロンプトを自動抽出 |
| Lora Loader (LoraManager) | LoRA を自動検出・割り当て（`active: false` の無効エントリを除外）|
| Load LoRA (Model) / Load LoRA (Text Encoder)（ComfyUI 標準の LoRA スタック）| LoRA を自動検出。両ノードにある同じ LoRA はモデル強度・クリップ強度をまとめて 1 件にする（`enabled: false` の行を除外）|
| Impact Wildcard Encode / Processor | 展開済みテキスト（populated_text）をプロンプトとして抽出 |

### 対応している新しいモデルのテンプレート

ComfyUI 公式テンプレートの次のモデルで、プロンプトを positive / negative に分けて抽出します（プロンプト強化の切り替えスイッチ・`PreviewAny`・`StringConcatenate` を経由する配線、サブグラフ内のノードにも対応）。

- Fibo 2.0（`TextEncodeFibo2`）・P-H3 Image（`PH3ImageConditioning`）・MOSS-Image
- MiniMax H3 / FastH3 OmniRef / Pika-H3-Flex（`MiniMaxH3ImageToVideo`・`MiniMaxH3ReferenceToVideo`）
- Gemini / Nano Banana（`GeminiImageNode`・`GeminiNanoBanana2` など）や Kling・Wan・Vidu などの API 動画ノード（ノード自身の prompt を positive として抽出）

この一覧に無いノードも、入力の名前と値から判断して読み取ります（v1.5.0）。

- **パートナー API のノード**（Seedance・GPT Image・Kling・Seedream など）: モデル名とプロンプト。このノードでは読み込めないため、モデルは名前だけを表示します
- **その他のモデル**（ControlNet・CLIP Vision・アップスケーラー・検出用モデル・LLM など）: 「その他のモデル」に種類を添えて表示します
- 生成中に LLM が書いた文章はファイルに残らないため、読み取れません

---

## インストール

```
ComfyUI/
└── custom_nodes/
    └── model-and-prompt-from-metadata/   ← このリポジトリをここに配置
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

ComfyUI を再起動すると自動的に読み込まれます。

---

## ファイル構成

```
model-and-prompt-from-metadata/
├── __init__.py                        # エントリポイント・WEB_DIRECTORY 設定
├── metadata_checkpoint_node.py        # Python ノード定義（4クラス）
└── js/
    ├── i18n.js                        # 多言語対応（en / zh / ja 自動検出）
    ├── dom_zone.js                    # 4 ノード共通の表示欄（Nodes 2.0 / 従来表示）
    ├── litegraph_to_api.js            # ワークフロー JSON（LiteGraph）を名前付きの入力へ変換
    ├── metadata_extra.js              # 登録の無いノードのモデル・プロンプトの補完
    ├── workflow_utils.js              # PNG 解析・メタデータ抽出ユーティリティ
    ├── metadata_checkpoint.js         # CheckpointLoader UI 拡張
    ├── metadata_prompt.js             # PromptLoader UI 拡張
    ├── metadata_lora.js               # LoRALoader UI 拡張
    └── clip_text_encode_edit_plus.js  # CLIP Text Encode edit+ UI
```
