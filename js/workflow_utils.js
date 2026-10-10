// ---- WebP EXIF 解析 ----

async function readWebPEXIFChunk(file) {
	const buffer = await file.arrayBuffer();
	const bytes = new Uint8Array(buffer);
	const view = new DataView(buffer);
	const ascii = new TextDecoder("latin1");

	if (bytes.byteLength < 12) return null;
	if (ascii.decode(bytes.slice(0, 4)) !== "RIFF") return null;
	if (ascii.decode(bytes.slice(8, 12)) !== "WEBP") return null;

	let offset = 12;
	while (offset + 8 <= buffer.byteLength) {
		const fourcc = ascii.decode(bytes.slice(offset, offset + 4));
		const chunkSize = view.getUint32(offset + 4, true);
		if (fourcc === "EXIF") {
			return bytes.slice(offset + 8, offset + 8 + chunkSize);
		}
		offset += 8 + chunkSize;
		if (chunkSize % 2 === 1) offset++;
	}
	return null;
}

function extractWorkflowFromEXIF(exifBytes) {
	const utf8 = new TextDecoder("utf-8", { fatal: false });
	const text = utf8.decode(exifBytes);

	for (const key of ["workflow:", "prompt:"]) {
		const idx = text.indexOf(key + "{");
		if (idx < 0) continue;

		let jsonStr = text.slice(idx + key.length);
		const nullIdx = jsonStr.indexOf("\x00");
		if (nullIdx >= 0) jsonStr = jsonStr.slice(0, nullIdx);

		try {
			return { type: key.slice(0, -1), data: JSON.parse(sanitizeJSON(jsonStr)) };
		} catch {
			const lastBrace = jsonStr.lastIndexOf("}");
			if (lastBrace > 0) {
				try {
					return { type: key.slice(0, -1), data: JSON.parse(sanitizeJSON(jsonStr.slice(0, lastBrace + 1))) };
				} catch {}
			}
		}
	}
	return null;
}

// ---- PNG メタデータ解析 ----

function findNull(arr, start = 0) {
	for (let i = start; i < arr.length; i++) {
		if (arr[i] === 0) return i;
	}
	return -1;
}

function parseTEXtChunk(data, latin1) {
	const nullPos = findNull(data);
	if (nullPos === -1) return null;
	return {
		keyword: latin1.decode(data.slice(0, nullPos)),
		text: latin1.decode(data.slice(nullPos + 1)),
	};
}

function parseITXtChunk(data, latin1, utf8) {
	const nullPos = findNull(data);
	if (nullPos === -1) return null;
	const keyword = latin1.decode(data.slice(0, nullPos));

	let pos = nullPos + 3; // \0 + compFlag + compMethod
	pos = findNull(data, pos);
	if (pos === -1) return null;
	pos++;
	pos = findNull(data, pos);
	if (pos === -1) return null;
	pos++;

	return { keyword, text: utf8.decode(data.slice(pos)) };
}

async function parsePNGPromptText(file) {
	const buffer = await file.arrayBuffer();
	const bytes = new Uint8Array(buffer);

	const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	for (let i = 0; i < 8; i++) {
		if (bytes[i] !== PNG_SIG[i]) return null;
	}

	const view = new DataView(buffer);
	const latin1 = new TextDecoder("latin1");
	const utf8 = new TextDecoder("utf-8");
	let offset = 8;

	while (offset + 12 <= buffer.byteLength) {
		const length = view.getUint32(offset);
		if (offset + 12 + length > buffer.byteLength) break;

		const type = latin1.decode(bytes.slice(offset + 4, offset + 8));
		const data = bytes.slice(offset + 8, offset + 8 + length);

		if (type === "tEXt") {
			const chunk = parseTEXtChunk(data, latin1);
			if (chunk?.keyword === "prompt") return chunk.text;
		} else if (type === "iTXt") {
			const chunk = parseITXtChunk(data, latin1, utf8);
			if (chunk?.keyword === "prompt") return chunk.text;
		} else if (type === "IEND") {
			break;
		}

		offset += 12 + length;
	}
	return null;
}

// ---- ワークフロー取得（PNG / JSON → 解析済みオブジェクト） ----

export async function getParsedWorkflow(file) {
	const name = file.name.toLowerCase();
	const isJSON = file.type === "application/json" || name.endsWith(".json");
	const isWebP = file.type === "image/webp" || name.endsWith(".webp");

	if (isJSON) {
		try { return JSON.parse(sanitizeJSON(await file.text())); } catch { return null; }
	}
	if (isWebP) {
		const exifData = await readWebPEXIFChunk(file);
		if (!exifData) return null;
		return extractWorkflowFromEXIF(exifData)?.data ?? null;
	}
	// PNG
	const text = await parsePNGPromptText(file);
	if (!text) return null;
	try {
		return JSON.parse(sanitizeJSON(text));
	} catch {
		return null;
	}
}

// ---- JSON サニタイズ（NaN / Infinity → null） ----
// ComfyUI の is_changed フィールドに NaN が入る場合があるため、
// JSON.parse に渡す前に JSON 非準拠トークンを null に置換する。

function sanitizeJSON(text) {
	return text
		.replace(/-Infinity\b/g, "null")
		.replace(/\bInfinity\b/g, "null")
		.replace(/\bNaN\b/g, "null");
}

// ---- カスタムノード定数 ----

export const MAX_FILE_SIZE = 50 * 1024 * 1024;

const METADATA_NODE_TYPES = new Set([
	"ImageMetadataCheckpointLoader",
	"ImageMetadataPromptLoader",
]);
// Python側の widget 内部値（vae_name の "None" = VAEなし）
const VAE_NONE = "None";

// ---- 共通ヘルパー ----

export function collectUnique(arr) {
	const seen = new Set();
	const out = [];
	for (const v of arr) {
		if (v && typeof v === "string" && !seen.has(v)) {
			seen.add(v);
			out.push(v);
		}
	}
	return out;
}

// ---- テキストエンコーダー系ノードかどうか判定 ----
function isTextEncoderNode(classType) {
	// CLIPTextEncode / CLIPTextEncodeSDXL / CLIPTextEncodeSDXLRefiner 等
	return classType === "CLIPTextEncode" ||
		classType.includes("TextEncode") ||
		classType.includes("TextEncoderSD");
}

// ---- サンプラー系ノードかどうか判定 ----
function isSamplerNode(classType) {
	return classType === "KSampler" ||
		classType === "KSamplerAdvanced" ||
		classType === "SamplerCustom" ||
		classType === "SamplerCustomAdvanced" ||
		classType.includes("KSampler") ||
		classType.includes("Sampler");
}

// ---- Checkpoint 抽出 ----

export function extractCheckpoints(workflow) {
	if (!workflow || typeof workflow !== "object") return [];
	if (Array.isArray(workflow.nodes)) {
		return collectUnique(
			collectAllNodes(workflow)
				.filter((n) => {
					const type = n.type ?? "";
					return type.toLowerCase().includes("checkpoint") || METADATA_NODE_TYPES.has(type);
				})
				.map((n) => n.widgets_values?.[0])
		);
	}
	return collectUnique(
		Object.values(workflow)
			.filter((n) => {
				if (!n || typeof n !== "object") return false;
				const ct = n.class_type ?? "";
				return ct.toLowerCase().includes("checkpoint") || METADATA_NODE_TYPES.has(ct);
			})
			.map((n) => n.inputs?.ckpt_name)
	);
}

// ---- 全ノード収集（サブグラフを含む）----

function collectAllNodes(workflow) {
	if (!Array.isArray(workflow.nodes)) return [];
	const all = [...workflow.nodes];
	for (const sg of workflow.definitions?.subgraphs ?? []) {
		if (Array.isArray(sg.nodes)) all.push(...sg.nodes);
	}
	return all;
}

// ---- VAE 抽出 ----

export function extractVAEs(workflow) {
	if (!workflow || typeof workflow !== "object") return [];
	if (Array.isArray(workflow.nodes)) {
		return collectUnique(
			collectAllNodes(workflow).flatMap((n) => {
				if (n.type === "VAELoader") return [n.widgets_values?.[0]];
				if (METADATA_NODE_TYPES.has(n.type ?? "")) {
					const v = n.widgets_values?.[1];
					return v && v !== VAE_NONE ? [v] : [];
				}
				return [];
			})
		);
	}
	return collectUnique(
		Object.values(workflow).flatMap((n) => {
			if (!n || typeof n !== "object") return [];
			if (n.class_type === "VAELoader") return [n.inputs?.vae_name];
			if (METADATA_NODE_TYPES.has(n.class_type ?? "")) {
				const v = n.inputs?.vae_name;
				return v && v !== VAE_NONE ? [v] : [];
			}
			return [];
		})
	);
}

// ---- diffusion_models 抽出 (UNETLoader / UnetLoaderGGUF / UNETLoaderGGUF) ----

const UNET_LOADER_TYPES = new Set(["UNETLoader", "UnetLoaderGGUF", "UNETLoaderGGUF"]);

export function extractDiffusionModels(workflow) {
	if (!workflow || typeof workflow !== "object") return [];
	if (Array.isArray(workflow.nodes)) {
		return collectUnique(
			collectAllNodes(workflow)
				.filter((n) => UNET_LOADER_TYPES.has(n.type))
				.map((n) => n.widgets_values?.[0])
		);
	}
	return collectUnique(
		Object.values(workflow)
			.filter((n) => n && typeof n === "object" && UNET_LOADER_TYPES.has(n.class_type))
			.map((n) => n.inputs?.unet_name)
	);
}

// ---- text_encoders 抽出 (CLIPLoader / DualCLIPLoader / TripleCLIPLoader / QuadrupleCLIPLoader) ----

export function extractTextEncoders(workflow) {
	if (!workflow || typeof workflow !== "object") return [];
	const names = [];
	if (Array.isArray(workflow.nodes)) {
		for (const node of collectAllNodes(workflow)) {
			if (node.type === "CLIPLoader") {
				if (node.widgets_values?.[0]) names.push(node.widgets_values[0]);
			} else if (node.type === "DualCLIPLoader") {
				if (node.widgets_values?.[0]) names.push(node.widgets_values[0]);
				if (node.widgets_values?.[1]) names.push(node.widgets_values[1]);
			} else if (node.type === "TripleCLIPLoader") {
				if (node.widgets_values?.[0]) names.push(node.widgets_values[0]);
				if (node.widgets_values?.[1]) names.push(node.widgets_values[1]);
				if (node.widgets_values?.[2]) names.push(node.widgets_values[2]);
			} else if (node.type === "QuadrupleCLIPLoader") {
				for (let i = 0; i < 4; i++) {
					if (node.widgets_values?.[i]) names.push(node.widgets_values[i]);
				}
			}
		}
	} else {
		for (const node of Object.values(workflow)) {
			if (!node || typeof node !== "object") continue;
			const ct = node.class_type ?? "";
			if (ct === "CLIPLoader") {
				if (node.inputs?.clip_name) names.push(node.inputs.clip_name);
			} else if (ct === "DualCLIPLoader") {
				if (node.inputs?.clip_name1) names.push(node.inputs.clip_name1);
				if (node.inputs?.clip_name2) names.push(node.inputs.clip_name2);
			} else if (ct === "TripleCLIPLoader") {
				if (node.inputs?.clip_name1) names.push(node.inputs.clip_name1);
				if (node.inputs?.clip_name2) names.push(node.inputs.clip_name2);
				if (node.inputs?.clip_name3) names.push(node.inputs.clip_name3);
			} else if (ct === "QuadrupleCLIPLoader") {
				for (let i = 1; i <= 4; i++) {
					if (node.inputs?.[`clip_name${i}`]) names.push(node.inputs[`clip_name${i}`]);
				}
			}
		}
	}
	return collectUnique(names);
}

// ---- LoRA 抽出 ----
// 戻り値: { name, strength_model, strength_clip }[]

export function extractLoRAs(workflow) {
	if (!workflow || typeof workflow !== "object") return [];
	const results = [];
	const seen = new Set();

	function add(name, sm, sc) {
		if (!name || typeof name !== "string" || name === "None") return;
		if (seen.has(name)) return;
		seen.add(name);
		// 強度が文字列で保存されている場合もあるため数値に変換する
		const smNum = parseFloat(sm);
		const scNum = parseFloat(sc);
		results.push({
			name,
			strength_model: isNaN(smNum) ? 1.0 : smNum,
			strength_clip: isNaN(scNum) ? 1.0 : scNum,
		});
	}

	if (Array.isArray(workflow.nodes)) {
		for (const node of collectAllNodes(workflow)) {
			const type = node.type ?? "";
			if (type === "LoraLoader") {
				add(node.widgets_values?.[0], node.widgets_values?.[1], node.widgets_values?.[2]);
			} else if (type === "LoraLoaderModelOnly") {
				add(node.widgets_values?.[0], node.widgets_values?.[1], 1.0);
			} else if (type === "ImageMetadataLoRALoader") {
				// widgets_values: [lora_1, sm_1, sc_1, lora_2, sm_2, sc_2, lora_3, sm_3, sc_3]
				for (let i = 0; i < 3; i++) {
					add(
						node.widgets_values?.[i * 3],
						node.widgets_values?.[i * 3 + 1],
						node.widgets_values?.[i * 3 + 2],
					);
				}
			} else if (type === "Lora Loader (LoraManager)") {
				// widgets_values layout varies by version:
				//   old: [text_str, [loras...]]
				//   new: [meta_obj, text_str, [loras...]]  (extra __lm_autocomplete_meta_text widget)
				// Find the first Array entry regardless of position.
				const loraList = node.widgets_values?.find((v) => Array.isArray(v));
				if (loraList) {
					for (const lora of loraList) {
						if (lora?.active === false) continue;
						add(lora?.name, lora?.strength ?? 1.0, lora?.clipStrength ?? lora?.strength ?? 1.0);
					}
				}
			}
		}
	} else {
		for (const node of Object.values(workflow)) {
			if (!node || typeof node !== "object") continue;
			const ct = node.class_type ?? "";
			if (ct === "LoraLoader") {
				add(node.inputs?.lora_name, node.inputs?.strength_model, node.inputs?.strength_clip);
			} else if (ct === "LoraLoaderModelOnly") {
				add(node.inputs?.lora_name, node.inputs?.strength, 1.0);
			} else if (ct === "ImageMetadataLoRALoader") {
				for (let i = 1; i <= 3; i++) {
					add(
						node.inputs?.[`lora_${i}`],
						node.inputs?.[`strength_model_${i}`],
						node.inputs?.[`strength_clip_${i}`],
					);
				}
			} else if (ct === "Lora Loader (LoraManager)") {
				// inputs.loras.__value__ = [{name, strength, active, clipStrength}, ...]（配列そのものの場合もある）
				const lorasData = node.inputs?.loras;
				const loraList = lorasData?.__value__ ?? (Array.isArray(lorasData) ? lorasData : null);
				if (Array.isArray(loraList)) {
					for (const lora of loraList) {
						if (lora?.active === false) continue;
						add(lora?.name, lora?.strength ?? 1.0, lora?.clipStrength ?? lora?.strength ?? 1.0);
					}
				}
			}
		}
	}

	return results;
}

// ---- プロンプト抽出（Positive / Negative） ----
// ComfyUI-Workflow-Studio の metadata-tab.js と同じ抽出ロジック。
// 戻り値: { positives, negatives }。positive / negative を判別できない場合は
// 同じテキスト一覧を両方に入れて返す（UI 側はこれを判別不能として扱う）。

export function extractPrompts(workflow) {
	if (!workflow || typeof workflow !== "object") return { positives: [], negatives: [] };
	const result = Array.isArray(workflow.nodes)
		? extractPromptsLiteGraph(workflow)
		: extractPromptsAPI(workflow);
	if (result.texts) {
		return { positives: result.texts, negatives: result.texts };
	}
	return result;
}

function isPromptStylerNode(classType) {
	return classType.includes("PromptStyler");
}

// LiveChatStream (ComfyUI-LiveChatStream) の出力スロット順に対応する入力名
// (positive→prompt_text, negative→negative_text, response→response_text, ...)
const LIVE_CHAT_STREAM_OUTPUT_KEYS = ["prompt_text", "negative_text", "response_text", "chat_p_text", "chat_n_text", "thinking_text"];

// ---- CLIPTextEncodeEditPlus の結合ルール（metadata_checkpoint_node.py の encode() と同じ） ----
// RAW: text1 のみ / EDIT: text_edit のみ / front・back: text2（未接続なら text_edit）を text1 の前・後に結合

function resolveEditPlusText(mode, textEdit, text1, text2) {
	const t1 = typeof text1 === "string" ? text1 : "";
	const edit = typeof textEdit === "string" ? textEdit : "";
	const insert = typeof text2 === "string" && text2 !== "" ? text2 : edit;
	switch (mode) {
		case "RAW": return t1;
		case "EDIT": return edit;
		case "front": return t1 ? `${insert}, ${t1}` : insert;
		case "back": return t1 ? `${t1}, ${insert}` : insert;
		default: return t1 || edit;
	}
}

// ---- API 形式: リンク参照 [srcNodeId, slot] からテキストを解決 ----

function resolveLinkedText(workflow, srcId, slot, depth = 0) {
	if (depth > 6) return null;
	const src = workflow[String(srcId)];
	if (!src || typeof src !== "object") return null;
	const ct = src.class_type ?? "";
	// SDXLPromptStyler 系: slot 0 = text_positive, slot 1 = text_negative
	if (isPromptStylerNode(ct)) {
		const v = slot === 0 ? src.inputs?.text_positive : src.inputs?.text_negative;
		return (v && typeof v === "string") ? v : null;
	}
	// LiveChatStream: 各出力は同名 + "_text" の非表示ウィジェットの値を返すだけ
	if (ct === "LiveChatStream") {
		const key = LIVE_CHAT_STREAM_OUTPUT_KEYS[slot];
		const v = key ? src.inputs?.[key] : undefined;
		return (typeof v === "string" && v) ? v : null;
	}
	// ComfySwitchNode (If/Else Switch): 片方は LLM ノード等で静的に解決できないため、
	// on_false / on_true の両方を試してリテラルに解決できた方を採用する
	if (ct === "ComfySwitchNode") {
		for (const key of ["on_false", "on_true"]) {
			const v = src.inputs?.[key];
			if (Array.isArray(v)) {
				const text = resolveLinkedText(workflow, v[0], v[1] ?? 0, depth + 1);
				if (text) return text;
			} else if (typeof v === "string" && v) {
				return v;
			}
		}
		return null;
	}
	// 汎用: "value" = PrimitiveString(Multiline)、"source" = PreviewAny、"string_a" = StringConcatenate
	const keys = slot === 0
		? ["text_positive", "text", "text_g", "prompt", "value", "source", "string_a"]
		: ["text_negative", "text_l", "source", "string_a"];
	for (const k of keys) {
		const v = src.inputs?.[k];
		if (typeof v === "string" && v) return v;
		if (Array.isArray(v)) {
			const text = resolveLinkedText(workflow, v[0], v[1] ?? 0, depth + 1);
			if (text) return text;
		}
	}
	return null;
}

// ---- API 形式（PNG の prompt チャンク等） ----

function extractPromptsAPI(workflow) {
	// ImageMetadataPromptLoader: positive_text / negative_text を直接抽出
	const metaNodes = Object.values(workflow).filter(
		(n) => n?.class_type === "ImageMetadataPromptLoader"
	);
	if (metaNodes.length > 0) {
		const positives = new Set();
		const negatives = new Set();
		for (const n of metaNodes) {
			if (n.inputs?.positive_text) positives.add(n.inputs.positive_text);
			if (n.inputs?.negative_text) negatives.add(n.inputs.negative_text);
		}
		if (positives.size > 0 || negatives.size > 0) {
			return { positives: [...positives], negatives: [...negatives] };
		}
	}

	// テキストエンコーダーノードのマップ: nodeId(string) -> text
	const textMap = new Map();
	for (const [id, node] of Object.entries(workflow)) {
		if (!node || typeof node !== "object") continue;
		const ct = node.class_type ?? "";

		if (ct === "CLIPTextEncodeEditPlus") {
			const resolveField = (key) => {
				const v = node.inputs?.[key];
				if (typeof v === "string") return v;
				if (Array.isArray(v)) return resolveLinkedText(workflow, v[0], v[1] ?? 0);
				return null;
			};
			const combined = resolveEditPlusText(
				node.inputs?.mode, node.inputs?.text_edit, resolveField("text1"), resolveField("text2"),
			);
			if (combined) textMap.set(id, combined);
			continue;
		}

		// MiniMaxH3ImageToVideo 等の動画生成ノード: 自ノードの prompt 入力に直接テキストを持つ
		if (typeof node.inputs?.prompt === "string" && /ImageToVideo|TextToVideo/i.test(ct)) {
			textMap.set(id, node.inputs.prompt);
			continue;
		}

		if (!isTextEncoderNode(ct)) continue;

		// "prompt" は TextEncodeQwenImageEdit(Plus) / TextEncodeBooguEdit 等の Image Edit 系が使うキー
		const rawText =
			node.inputs?.text ??
			node.inputs?.text_g ??
			node.inputs?.prompt ??
			node.inputs?.text_l ??
			null;

		if (rawText && typeof rawText === "string") {
			textMap.set(id, rawText);
		} else if (Array.isArray(rawText)) {
			const text = resolveLinkedText(workflow, rawText[0], rawText[1] ?? 0);
			if (text) textMap.set(id, text);
		}
	}

	const positives = new Set();
	const negatives = new Set();
	let foundSampler = false;

	for (const node of Object.values(workflow)) {
		if (!node || typeof node !== "object") continue;
		if (!isSamplerNode(node.class_type ?? "")) continue;

		foundSampler = true;

		// SamplerCustomAdvanced は positive/negative を直接持たず、guider 入力の先の
		// CFGGuider / DualCFGGuider / BasicGuider が持っているため、そちらの入力を走査する
		let inputsToScan = node.inputs ?? {};
		let viaBasicGuider = false;
		if (Array.isArray(node.inputs?.guider)) {
			const guiderNode = workflow[String(node.inputs.guider[0])];
			if (guiderNode?.inputs) inputsToScan = guiderNode.inputs;
			viaBasicGuider = guiderNode?.class_type === "BasicGuider";
		}

		for (const [key, val] of Object.entries(inputsToScan)) {
			if (!Array.isArray(val)) continue;

			// DualCFGGuider: cond1 が positive 側 / BasicGuider: conditioning が positive
			const isPos = key === "positive" || key === "cond1" || key.startsWith("positive") ||
				(viaBasicGuider && key === "conditioning");
			const isNeg = key === "negative" || key.startsWith("negative");
			if (!isPos && !isNeg) continue;

			// TextEncodeMageFlowEdit / TextEncodeBooguEdit: 1 ノードに prompt と negative_prompt の両方を持つ
			const srcNode = workflow[String(val[0])];
			if (srcNode?.class_type === "TextEncodeMageFlowEdit" || srcNode?.class_type === "TextEncodeBooguEdit") {
				const text = isPos ? srcNode.inputs?.prompt : srcNode.inputs?.negative_prompt;
				if (text && typeof text === "string") (isPos ? positives : negatives).add(text);
				continue;
			}

			// InstructPixToPixConditioning: 自身の positive/negative 入力の先がテキストエンコーダー
			const innerKey = isPos ? "positive" : "negative";
			const resolvedId = srcNode?.class_type === "InstructPixToPixConditioning" &&
				Array.isArray(srcNode.inputs?.[innerKey])
				? String(srcNode.inputs[innerKey][0])
				: String(val[0]);

			const text = textMap.get(resolvedId);
			if (!text) continue;
			(isPos ? positives : negatives).add(text);
		}
	}

	// フォールバック: サンプラーが見つからないか両方空の場合 → 判別不能テキストとして返す
	if (!foundSampler || (positives.size === 0 && negatives.size === 0)) {
		const all = [...textMap.values()].filter((t) => t && t.trim());
		return { positives: [], negatives: [], texts: all };
	}

	return { positives: [...positives], negatives: [...negatives] };
}

// ---- LiteGraph 形式: リンクを辿ってテキストを解決（中継ノードにも対応） ----

function resolveLinkedTextInNodeSet(nodeMap, linkOrigin, linkSlot, srcId, slot, depth = 0) {
	if (depth > 6) return null;
	const srcNode = nodeMap.get(srcId);
	if (!srcNode) return null;
	const srcType = srcNode.type ?? "";

	if (isPromptStylerNode(srcType)) {
		const v = srcNode.widgets_values?.[slot];
		return (v && typeof v === "string") ? v : null;
	}

	// ComfySwitchNode: on_false / on_true の両方を試す
	if (srcType === "ComfySwitchNode" && Array.isArray(srcNode.inputs)) {
		for (const name of ["on_false", "on_true"]) {
			const inp = srcNode.inputs.find((i) => i.name === name);
			if (inp?.link == null) continue;
			const originId = linkOrigin.get(inp.link);
			if (originId == null) continue;
			const text = resolveLinkedTextInNodeSet(
				nodeMap, linkOrigin, linkSlot, originId, linkSlot.get(inp.link) ?? 0, depth + 1,
			);
			if (text) return text;
		}
		return null;
	}

	// WFS_PromptText / PrimitiveStringMultiline 等、ウィジェットに文字列を持つノード
	const v = srcNode.widgets_values?.[slot] ?? srcNode.widgets_values?.[0];
	if (v && typeof v === "string") return v;

	// さらにリンクされている場合（StringReplace / PreviewAny / StringConcatenate 等の中継ノード）
	if (Array.isArray(srcNode.inputs)) {
		const nextInput = srcNode.inputs.find((i) =>
			["text", "value", "prompt", "string", "source", "string_a"].includes(i.name)
		);
		if (nextInput?.link != null) {
			const originId = linkOrigin.get(nextInput.link);
			if (originId != null) {
				return resolveLinkedTextInNodeSet(
					nodeMap, linkOrigin, linkSlot, originId, linkSlot.get(nextInput.link) ?? 0, depth + 1,
				);
			}
		}
	}
	return null;
}

// ---- LiteGraph 形式: テキストエンコーダー + サンプラーでプロンプト抽出（トップレベル・サブグラフ共用） ----
// サンプラーが見つかった場合のみ非 null を返す

function extractPromptsFromNodeSet(nodes, links) {
	const nodeMap = new Map();
	for (const n of nodes) nodeMap.set(n.id, n);

	// リンクマップ: linkId -> originNodeId / originSlot
	// links 配列: [id, origin_id, origin_slot, dest_id, dest_slot, type]
	const linkOrigin = new Map();
	const linkSlot = new Map();
	if (Array.isArray(links)) {
		for (const lk of links) {
			if (Array.isArray(lk)) {
				linkOrigin.set(lk[0], lk[1]);
				linkSlot.set(lk[0], lk[2] ?? 0);
			} else if (lk && typeof lk === "object") {
				const id = lk.id ?? lk[0];
				const origin = lk.origin_id ?? lk[1];
				const slot = lk.origin_slot ?? lk[2] ?? 0;
				if (id != null && origin != null) {
					linkOrigin.set(id, origin);
					linkSlot.set(id, slot);
				}
			}
		}
	}

	const resolveInput = (node, name) => {
		if (!Array.isArray(node.inputs)) return null;
		const inp = node.inputs.find((i) => i.name === name);
		if (inp?.link == null) return null;
		const originId = linkOrigin.get(inp.link);
		if (originId == null) return null;
		return resolveLinkedTextInNodeSet(nodeMap, linkOrigin, linkSlot, originId, linkSlot.get(inp.link) ?? 0);
	};

	// テキストエンコーダーノードのマップ: id -> text
	const textMap = new Map();
	for (const node of nodes) {
		const type = node.type ?? "";

		if (type === "CLIPTextEncodeEditPlus") {
			// widgets_values: [text_edit, mode]
			const combined = resolveEditPlusText(
				node.widgets_values?.[1], node.widgets_values?.[0],
				resolveInput(node, "text1"), resolveInput(node, "text2"),
			);
			if (combined) textMap.set(node.id, combined);
			continue;
		}

		if (!isTextEncoderNode(type)) continue;

		// テキストウィジェットを入力に変換した場合、widgets_values[0] には最後に入力した
		// 古い値が残る（実行時には使われない）ため、リンク先のテキストを優先する
		const textInputName = Array.isArray(node.inputs)
			? node.inputs.find((i) => ["text", "text_g", "prompt"].includes(i.name) && i.link != null)?.name
			: null;
		const linkedText = textInputName ? resolveInput(node, textInputName) : null;
		const text = linkedText || node.widgets_values?.[0];
		if (text && typeof text === "string") textMap.set(node.id, text);
	}

	const positives = new Set();
	const negatives = new Set();
	let foundSampler = false;

	for (const node of nodes) {
		if (!isSamplerNode(node.type ?? "")) continue;
		if (!Array.isArray(node.inputs)) continue;

		foundSampler = true;

		// SamplerCustomAdvanced: guider 入力の先のガイダーノードの入力を走査する
		let inputsToScan = node.inputs;
		let viaBasicGuider = false;
		const guiderInput = node.inputs.find((i) => i.name === "guider");
		if (guiderInput?.link != null) {
			const guiderId = linkOrigin.get(guiderInput.link);
			const guiderNode = guiderId != null ? nodeMap.get(guiderId) : null;
			if (Array.isArray(guiderNode?.inputs)) inputsToScan = guiderNode.inputs;
			viaBasicGuider = guiderNode?.type === "BasicGuider";
		}

		for (const input of inputsToScan) {
			if (!input || input.link == null) continue;

			const originId = linkOrigin.get(input.link);
			if (originId == null) continue;

			const name = input.name ?? "";
			const isPos = name === "positive" || name === "cond1" || name.startsWith("positive") ||
				(viaBasicGuider && name === "conditioning");
			const isNeg = name === "negative" || name.startsWith("negative");
			if (!isPos && !isNeg) continue;

			// TextEncodeMageFlowEdit / TextEncodeBooguEdit: widgets_values = [prompt, negative_prompt, ...]
			const srcNode = nodeMap.get(originId);
			if (srcNode?.type === "TextEncodeMageFlowEdit" || srcNode?.type === "TextEncodeBooguEdit") {
				const text = srcNode.widgets_values?.[isPos ? 0 : 1];
				if (text && typeof text === "string") (isPos ? positives : negatives).add(text);
				continue;
			}

			// InstructPixToPixConditioning: もう 1 段リンクを辿る
			let resolvedOriginId = originId;
			if (srcNode?.type === "InstructPixToPixConditioning" && Array.isArray(srcNode.inputs)) {
				const inner = srcNode.inputs.find((i) => i.name === (isPos ? "positive" : "negative"));
				const innerId = inner?.link != null ? linkOrigin.get(inner.link) : null;
				if (innerId != null) resolvedOriginId = innerId;
			}

			const text = textMap.get(resolvedOriginId);
			if (!text) continue;
			(isPos ? positives : negatives).add(text);
		}
	}

	if (!foundSampler) return null;

	// positive / negative が直結していない場合 → 判別不能テキストとして返す
	if (positives.size === 0 && negatives.size === 0) {
		const all = [...textMap.values()].filter((t) => t.trim());
		return all.length > 0 ? { positives: [], negatives: [], texts: all } : null;
	}

	return { positives: [...positives], negatives: [...negatives] };
}

// ---- LiteGraph 形式（.json ワークフローファイル等） ----

function extractPromptsLiteGraph(workflow) {
	const { nodes, links } = workflow;
	if (!Array.isArray(nodes)) return { positives: [], negatives: [] };

	// 1. ImageMetadataPromptLoader: widgets_values[2]=positive, [3]=negative
	const metaNodes = nodes.filter((n) => n.type === "ImageMetadataPromptLoader");
	if (metaNodes.length > 0) {
		const positives = new Set();
		const negatives = new Set();
		for (const n of metaNodes) {
			const pos = n.widgets_values?.[2];
			const neg = n.widgets_values?.[3];
			if (pos && typeof pos === "string") positives.add(pos);
			if (neg && typeof neg === "string") negatives.add(neg);
		}
		if (positives.size > 0 || negatives.size > 0) {
			return { positives: [...positives], negatives: [...negatives] };
		}
	}

	// 2. WFS_PromptText (Workflow Studio プロンプトプリセットノード)
	// widgets_values[0]=positive, [1]=negative  title=プリセット名
	const wfsPromptNodes = nodes.filter((n) => n.type === "WFS_PromptText");
	if (wfsPromptNodes.length > 0) {
		const positives = new Set();
		const negatives = new Set();
		for (const n of wfsPromptNodes) {
			const pos = n.widgets_values?.[0];
			const neg = n.widgets_values?.[1];
			if (pos && typeof pos === "string") positives.add(pos);
			if (neg && typeof neg === "string") negatives.add(neg);
		}
		if (positives.size > 0 || negatives.size > 0) {
			return { positives: [...positives], negatives: [...negatives] };
		}
	}

	// 3. トップレベルのテキストエンコーダー + サンプラー
	const topResult = extractPromptsFromNodeSet(nodes, links ?? []);
	if (topResult) return topResult;

	// 4. PrimitiveStringMultiline（flux2-klein / ernie など）— サブグラフ内も探す
	const primTexts = [];
	for (const n of collectAllNodes(workflow)) {
		if (n.type !== "PrimitiveStringMultiline") continue;
		const t = Array.isArray(n.widgets_values) ? n.widgets_values[0] : n.widgets_values;
		if (t && typeof t === "string" && t.trim()) primTexts.push(t.trim());
	}
	if (primTexts.length > 0) return { positives: [], negatives: [], texts: primTexts };

	// 5. サブグラフ内のテキストエンコーダー + サンプラー（z-image / qwen / flux など）
	for (const sg of workflow.definitions?.subgraphs ?? []) {
		if (!Array.isArray(sg.nodes)) continue;
		const sgResult = extractPromptsFromNodeSet(sg.nodes, sg.links ?? []);
		if (sgResult) return sgResult;
	}

	// 6. PromptStyler フォールバック（偶数番目 = positive、奇数番目 = negative）
	const stylerPos = new Set();
	const stylerNeg = new Set();
	for (const n of nodes) {
		if (!isPromptStylerNode(n.type ?? "")) continue;
		const vals = n.widgets_values ?? [];
		for (let i = 0; i < vals.length; i++) {
			if (typeof vals[i] !== "string" || !vals[i].trim()) continue;
			(i % 2 === 0 ? stylerPos : stylerNeg).add(vals[i]);
		}
	}
	if (stylerPos.size > 0 || stylerNeg.size > 0) {
		return { positives: [...stylerPos], negatives: [...stylerNeg] };
	}

	// 7. テキストエンコーダーの全テキスト（最終フォールバック・サブグラフ含む・判別不能）
	const all = [];
	for (const n of collectAllNodes(workflow)) {
		if (!isTextEncoderNode(n.type ?? "")) continue;
		const t = n.widgets_values?.[0];
		if (t && typeof t === "string" && t.trim()) all.push(t);
	}
	return { positives: [], negatives: [], texts: all };
}

// ---- MarkdownNote からモデル名を抽出 ----
// **section** の下の "- [name](url)" を拾う（flux / qwen / z-image などのテンプレート向け補完用）

const MARKDOWN_NOTE_SECTIONS = {
	text_encoders: "textEncoders",
	diffusion_models: "diffusionModels",
	vae: "vaes",
	checkpoints: "checkpoints",
	loras: "loras",
};

function extractMarkdownNoteModels(workflow) {
	if (!Array.isArray(workflow?.nodes)) return null;
	const result = { checkpoints: [], vaes: [], diffusionModels: [], textEncoders: [], loras: [] };
	for (const n of collectAllNodes(workflow)) {
		if (n.type !== "MarkdownNote") continue;
		const raw = n.widgets_values;
		const text = Array.isArray(raw) ? raw[0] : (typeof raw === "string" ? raw : null);
		if (!text) continue;

		const sectionRe = /\*\*([^*\n]+)\*\*/g;
		let sm;
		while ((sm = sectionRe.exec(text)) !== null) {
			const key = MARKDOWN_NOTE_SECTIONS[sm[1].trim().toLowerCase().replace(/\s+/g, "_")];
			if (!key) continue;
			const rest = text.slice(sm.index + sm[0].length);
			const end = rest.search(/\n\*\*|\n##/);
			const content = end >= 0 ? rest.slice(0, end) : rest;
			const itemRe = /^- \[([^\]]+)\]/gm;
			let im;
			while ((im = itemRe.exec(content)) !== null) result[key].push(im[1].trim());
		}
	}
	for (const key of Object.keys(result)) result[key] = collectUnique(result[key]);
	return Object.values(result).some((a) => a.length) ? result : null;
}

// ---- ComfyUI ワークフローから全メタデータを抽出 ----

function extractFromWorkflow(workflow) {
	const meta = {
		source: "comfyui",
		checkpoints: extractCheckpoints(workflow),
		vaes: extractVAEs(workflow),
		diffusionModels: extractDiffusionModels(workflow),
		textEncoders: extractTextEncoders(workflow),
		loras: extractLoRAs(workflow),
		...extractPrompts(workflow),
	};
	// ローダーで見つからなかった種類だけ MarkdownNote の記載で補完する
	const md = extractMarkdownNoteModels(workflow);
	if (md) {
		for (const key of ["checkpoints", "vaes", "diffusionModels", "textEncoders"]) {
			if (!meta[key].length) meta[key] = md[key];
		}
		if (!meta.loras.length) {
			meta.loras = md.loras.map((name) => ({ name, strength_model: 1.0, strength_clip: 1.0 }));
		}
	}
	return meta;
}

// ---- すべての PNG テキストチャンク読み取り ----

async function readAllPNGTextChunks(file) {
	const buffer = await file.arrayBuffer();
	const bytes = new Uint8Array(buffer);
	const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return null;

	const view = new DataView(buffer);
	const latin1 = new TextDecoder("latin1");
	const utf8 = new TextDecoder("utf-8");
	let offset = 8;
	const chunks = {};

	while (offset + 12 <= buffer.byteLength) {
		const length = view.getUint32(offset);
		if (offset + 12 + length > buffer.byteLength) break;
		const type = latin1.decode(bytes.slice(offset + 4, offset + 8));
		const data = bytes.slice(offset + 8, offset + 8 + length);

		if (type === "tEXt") {
			const c = parseTEXtChunk(data, latin1);
			if (c) chunks[c.keyword] = c.text;
		} else if (type === "iTXt") {
			const c = parseITXtChunk(data, latin1, utf8);
			if (c) chunks[c.keyword] = c.text;
		}
		// IEND で止めない: ComfyUI-Custom-Scripts は IEND 後に tEXt workflow チャンクを追記する
		offset += 12 + length;
	}
	return chunks;
}

// ---- SD / SD Forge "parameters" テキスト解析 ----

function parseSDAParameters(raw) {
	const text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

	// "Steps: <数字>" で始まる行をパラメータ行の起点とする
	const stepsMatch = text.match(/\nSteps:\s+\d/);
	if (!stepsMatch) return null;

	const paramsStart = stepsMatch.index + 1;
	const promptSection = text.slice(0, paramsStart - 1);
	const paramsLine = text.slice(paramsStart);

	// Positive / Negative 分離
	const negSep = "\nNegative prompt: ";
	const negIdx = promptSection.indexOf(negSep);
	let positive = "", negative = "";
	if (negIdx !== -1) {
		positive = promptSection.slice(0, negIdx).trim();
		negative = promptSection.slice(negIdx + negSep.length).trim();
	} else {
		positive = promptSection.trim();
	}

	// "Key: Value" を辞書化（引用符付き値にも対応）
	const params = {};
	const re = /,?\s*([A-Za-z][A-Za-z0-9 ]*):\s*("(?:[^"\\]|\\.)*"|[^,]+)/g;
	let m;
	while ((m = re.exec(paramsLine)) !== null) {
		params[m[1].trim()] = m[2].trim().replace(/^"|"$/g, "");
	}
	return { positive, negative, params };
}

// ---- SD 形式プロンプトから <lora:name:strength> を抽出 ----

function extractLoRAsFromSDPrompt(promptText) {
	const loras = [];
	const seen = new Set();
	const re = /<lora:([^:>\s][^:>]*):([^:>]+)(?::([^>]+))?>/g;
	let m;
	while ((m = re.exec(promptText)) !== null) {
		const name = m[1].trim();
		const sm = parseFloat(m[2]);
		const sc = m[3] != null ? parseFloat(m[3]) : sm;
		if (!name || seen.has(name)) continue;
		seen.add(name);
		loras.push({
			name,
			strength_model: isNaN(sm) ? 1.0 : sm,
			strength_clip: isNaN(sc) ? 1.0 : sc,
		});
	}
	return loras;
}

// ---- Fooocus メタデータ解析 ----

function parseFooocusMetadata(paramsText) {
	let obj;
	try { obj = JSON.parse(paramsText); } catch { return null; }
	if (!obj || typeof obj !== "object" || !obj.base_model) return null;

	const toArray = (v) => !v ? [] : Array.isArray(v) ? v.filter(Boolean) : [String(v)];
	return {
		checkpoint: obj.base_model,
		vae: (obj.vae && obj.vae !== "Default" && obj.vae !== "") ? obj.vae : null,
		positives: toArray(obj.full_prompt ?? obj.prompt),
		negatives: toArray(obj.full_negative_prompt ?? obj.negative_prompt),
	};
}

// ---- 統合メタデータ抽出 ----
// 戻り値: { source, checkpoints, vaes, diffusionModels, textEncoders, positives, negatives } | null

export async function extractAllMetadata(file) {
	const name = file.name.toLowerCase();
	const isJSON = file.type === "application/json" || name.endsWith(".json");
	const isWebP = file.type === "image/webp" || name.endsWith(".webp");

	if (isJSON) {
		let workflow;
		try { workflow = JSON.parse(sanitizeJSON(await file.text())); } catch { return null; }
		if (!workflow) return null;
		return extractFromWorkflow(workflow);
	}

	if (isWebP) {
		const exifData = await readWebPEXIFChunk(file);
		if (!exifData) return null;
		const result = extractWorkflowFromEXIF(exifData);
		if (!result) return null;
		const workflow = result.data;
		return extractFromWorkflow(workflow);
	}

	// PNG: 全テキストチャンクを読む
	const chunks = await readAllPNGTextChunks(file);
	if (!chunks) return null;

	// --- ComfyUI (prompt チャンク: API 形式) ---
	if (chunks.prompt) {
		let workflow;
		try { workflow = JSON.parse(sanitizeJSON(chunks.prompt)); } catch { return null; }
		return extractFromWorkflow(workflow);
	}

	// --- ComfyUI-Custom-Scripts Workflow Image (workflow チャンク: LiteGraph 形式) ---
	// IEND 後に tEXt workflow チャンクを追記する形式
	if (chunks.workflow) {
		let workflow;
		try { workflow = JSON.parse(sanitizeJSON(chunks.workflow)); } catch { return null; }
		return extractFromWorkflow(workflow);
	}

	// --- Fooocus ---
	if (chunks.fooocus_scheme === "fooocus" && chunks.parameters) {
		const f = parseFooocusMetadata(chunks.parameters);
		if (!f) return null;
		return {
			source: "fooocus",
			checkpoints: [f.checkpoint],
			vaes: f.vae ? [f.vae] : [],
			diffusionModels: [],
			textEncoders: [],
			loras: [],
			positives: f.positives,
			negatives: f.negatives,
		};
	}

	// --- SD / SD Forge / SD Forge neo ---
	if (chunks.parameters) {
		const p = parseSDAParameters(chunks.parameters);
		if (!p) return null;
		const { positive, negative, params } = p;
		const modelName = params["Model"];
		if (!modelName) return null;

		const positives = positive ? [positive] : [];
		const negatives = negative ? [negative] : [];

		// プロンプト内の <lora:name:strength> を抽出
		const loras = extractLoRAsFromSDPrompt(positive);

		// Module 2 が存在 → UNet + テキストエンコーダー構成
		if (params["Module 2"] != null) {
			const vaes = params["Module 1"] ? [params["Module 1"]] : [];
			const textEncoders = [];
			for (let i = 2; i <= 9; i++) {
				const mod = params[`Module ${i}`];
				if (!mod) break;
				textEncoders.push(mod);
			}
			return {
				source: "sd_forge",
				checkpoints: [],
				vaes,
				diffusionModels: [modelName],
				textEncoders,
				loras,
				positives,
				negatives,
			};
		}

		// 通常の Checkpoint 構成
		// VAE: SD Forge neo は "Module 1"、SD WebUI は "VAE" キーで指定される
		const vaeValue = params["Module 1"] ?? params["VAE"] ?? null;
		return {
			source: "sd",
			checkpoints: [modelName],
			vaes: vaeValue ? [vaeValue] : [],
			diffusionModels: [],
			textEncoders: [],
			loras,
			positives,
			negatives,
		};
	}

	return null;
}

// ---- ベストマッチ検索 ----

export function findBestMatch(detected, values) {
	if (!values?.length) return null;
	if (values.includes(detected)) return detected;

	const lower = detected.toLowerCase();
	const ci = values.find((v) => v.toLowerCase() === lower);
	if (ci) return ci;

	const basename = detected.replace(/^.*[/\\]/, "");
	const bn = values.find(
		(v) => v.replace(/^.*[/\\]/, "").toLowerCase() === basename.toLowerCase()
	);
	if (bn) return bn;

	const stem = basename.replace(/\.[^.]+$/, "").toLowerCase();
	return (
		values.find(
			(v) =>
				v.replace(/^.*[/\\]/, "").replace(/\.[^.]+$/, "").toLowerCase() === stem
		) ?? null
	);
}

// ---- 画像アップロード ----

import { api } from "../../scripts/api.js";

export function isImageFile(file) {
	return file.type === "image/png" || file.type === "image/webp" ||
		file.name.toLowerCase().endsWith(".png") || file.name.toLowerCase().endsWith(".webp");
}

// ドロップされた画像を ComfyUI の input フォルダへアップロードし、
// Python 側で参照できるパス（subfolder/filename）を返す。失敗時は null。
export async function uploadImageFile(file) {
	const body = new FormData();
	body.append("image", file);
	body.append("subfolder", "metadata_drop");
	const resp = await api.fetchApi("/upload/image", { method: "POST", body });
	if (!resp.ok) return null;
	const data = await resp.json();
	if (!data?.name) return null;
	return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
}
