/**
 * 画面形式（LiteGraph）のワークフローを、入力の名前と値が分かる API 形式に近い形へ変換する。
 *
 * メタデータを読むための簡易版で、実行用ではない。widgets_values の並びに、保存ファイルの inputs[].widget か、
 * ComfyUI に登録されたノード定義の名前を対応させる。どちらも合わない値は w0, w1, ... の名前で入れる。
 * サブグラフは展開し、ミュート・バイパスされたノードは除く。
 */

const MUTED = 2, BYPASSED = 4;
const SUBGRAPH_INPUT = -10, SUBGRAPH_OUTPUT = -20;
const SEED_CONTROL = /^(fixed|increment|decrement|randomize)(-wrap)?$/;
const VIRTUAL = /^(Reroute|PrimitiveNode|Note|MarkdownNote|GetNode|SetNode)$/;
const MAX_NODES = 20000; // 自分自身を含むサブグラフなど、壊れたファイルで止まらないための上限
const MAX_DEPTH = 60;

const FITS = {
	INT: (v) => typeof v === "number",
	FLOAT: (v) => typeof v === "number",
	BOOLEAN: (v) => typeof v === "boolean",
	STRING: (v) => typeof v === "string",
	COMBO: (v) => v !== undefined && typeof v !== "object",
	COMFY_DYNAMICCOMBO_V3: (v) => typeof v === "string",
};

/**
 * 登録済みのノード定義から { 入力名: 値 } を作る。保存後にノードの入力が増減していることがあるので、
 * 値の型が定義と合う間だけ名前を付け、残りは rest に返す。定義が無ければ null
 */
function valuesByDefinition(type, values) {
	const def = globalThis.LiteGraph?.registered_node_types?.[type]?.nodeData?.input;
	if (!def) return null;
	const named = {};
	let at = 0;
	const read = (group, prefix) => Object.entries(group ?? {}).every(([key, spec]) => {
		const kind = Array.isArray(spec?.[0]) ? "COMBO" : spec?.[0];
		if (!Object.hasOwn(FITS, kind) || spec[1]?.forceInput) return true;
		const value = values[at];
		if (!FITS[kind](value)) return false;
		named[prefix + key] = value;
		at++;
		if (kind !== "COMFY_DYNAMICCOMBO_V3") return true;
		// 選んだ項目によって続きの入力が変わる（"model" → "model.prompt" など）
		const option = spec[1]?.options?.find((o) => o.key === value)?.inputs;
		return read(option?.required, `${prefix}${key}.`) && read(option?.optional, `${prefix}${key}.`);
	});
	if (read(def.required, "")) read(def.optional, "");
	return { named, rest: values.slice(at) };
}

/** サブグラフの入力ポートのうち、内側のウィジェットにつながるものの名前（widgets_values の並び） */
function widgetPortNames(sg) {
	const nodes = new Map(sg.nodes.map((n) => [n.id, n]));
	const links = new Map((sg.links ?? []).map((l) => [l.id, l]));
	return (sg.inputs ?? []).filter((port) => (port.linkIds ?? []).some((id) => {
		const l = links.get(id);
		return l && nodes.get(l.target_id)?.inputs?.[l.target_slot]?.widget;
	})).map((port) => port.name);
}

/** ノードのウィジェット値を { 入力名: 値 } にする。sg はサブグラフのインスタンスのときの定義 */
function widgetValues(node, sg) {
	const wv = node.widgets_values;
	const out = {};
	if (Array.isArray(wv)) {
		let names = (node.inputs ?? []).filter((i) => i?.widget).map((i) => (sg ? i.name : i.widget.name ?? i.name));
		const values = wv.filter((v, i) => !(i > 0 && typeof wv[i - 1] === "number" && typeof v === "string" && SEED_CONTROL.test(v)));
		if (sg && names.length !== values.length) names = widgetPortNames(sg);
		// 古い保存ファイルの inputs には、入力に変換したウィジェットしか載っていない。数が合うときだけ使う
		let rest = values;
		if (names.length && names.length === values.length) {
			names.forEach((name, i) => { out[name] = values[i]; });
			rest = [];
		} else {
			const byDef = valuesByDefinition(node.type, values);
			if (byDef) {
				Object.assign(out, byDef.named);
				rest = byDef.rest;
			}
		}
		const prefix = /lora/i.test(node.type ?? "") ? "lora_" : "w";
		rest.forEach((v, i) => { out[prefix + i] = v; });
	} else if (wv && typeof wv === "object") {
		Object.assign(out, wv);
	}
	return Object.assign(out, node.widgets_values_named);
}

function makeScope(nodes, links, prefix, external, overrides) {
	const linkMap = new Map();
	for (const l of links ?? []) {
		if (Array.isArray(l)) linkMap.set(l[0], { from: l[1], slot: l[2] ?? 0, to: l[3], toSlot: l[4] });
		else if (l) linkMap.set(l.id, { from: l.origin_id, slot: l.origin_slot ?? 0, to: l.target_id, toSlot: l.target_slot });
	}
	return { nodes, nodeMap: new Map(nodes.map((n) => [n.id, n])), linkMap, prefix, external, overrides, children: new Map() };
}

export function litegraphToApi(workflow) {
	const api = {};
	if (!Array.isArray(workflow?.nodes)) return api;
	const subgraphs = new Map((workflow.definitions?.subgraphs ?? []).filter((s) => Array.isArray(s?.nodes)).map((s) => [s.id, s]));
	let budget = MAX_NODES;

	// サブグラフのインスタンスの内側。入力ポートの値は、外側のリンク先かインスタンスのウィジェット値
	function childScope(scope, node) {
		if (scope.children.has(node.id)) return scope.children.get(node.id);
		const sg = subgraphs.get(node.type);
		const values = widgetValues(node, sg);
		const overrides = new Map();
		const proxies = node.properties?.proxyWidgets;
		if (Array.isArray(proxies) && Array.isArray(node.widgets_values) && proxies.length === node.widgets_values.length) {
			proxies.forEach((p, i) => {
				if (!Array.isArray(p) || node.widgets_values[i] == null) return;
				if (String(p[0]) === "-1") values[p[1]] = node.widgets_values[i];
				else overrides.set(`${p[0]} ${p[1]}`, node.widgets_values[i]);
			});
		}
		const external = (slot, depth) => {
			const name = sg.inputs?.[slot]?.name;
			const outer = (node.inputs ?? []).find((i) => i.name === name);
			return (outer?.link != null ? resolveLink(scope, outer.link, depth) : undefined) ?? values[name];
		};
		const child = makeScope(sg.nodes, sg.links, `${scope.prefix}${node.id}:`, external, overrides);
		scope.children.set(node.id, child);
		return child;
	}

	// リンク元を [ノードid, 出力番号] か値で返す。分からなければ undefined
	function resolveLink(scope, linkId, depth = 0) {
		const link = scope.linkMap.get(linkId);
		if (!link || depth > MAX_DEPTH) return undefined;
		if (link.from === SUBGRAPH_INPUT) return scope.external?.(link.slot, depth + 1);
		const src = scope.nodeMap.get(link.from);
		if (!src || src.mode === MUTED) return undefined;
		const follow = (input) => (input?.link != null ? resolveLink(scope, input.link, depth + 1) : undefined);
		if (src.mode === BYPASSED) {
			const type = src.outputs?.[link.slot]?.type;
			const same = (src.inputs ?? []).filter((i) => i.type === type);
			return follow(same.find((i) => i === src.inputs[link.slot]) ?? same[0]);
		}
		if (src.type === "Reroute") return follow(src.inputs?.[0]);
		if (src.type === "PrimitiveNode") return src.widgets_values?.[0];
		if (src.type === "GetNode") {
			return follow(scope.nodes.find((n) => n.type === "SetNode" && n.widgets_values?.[0] === src.widgets_values?.[0])?.inputs?.[0]);
		}
		if (subgraphs.has(src.type)) {
			const child = childScope(scope, src);
			for (const [id, l] of child.linkMap) {
				if (l.to === SUBGRAPH_OUTPUT && l.toSlot === link.slot) return resolveLink(child, id, depth + 1);
			}
			return undefined;
		}
		return [scope.prefix + src.id, link.slot];
	}

	function walk(scope, depth) {
		for (const node of scope.nodes) {
			if (--budget < 0) return;
			if (!node || node.mode === MUTED || node.mode === BYPASSED || VIRTUAL.test(node.type ?? "")) continue;
			if (subgraphs.has(node.type)) {
				if (depth < 10) walk(childScope(scope, node), depth + 1);
				continue;
			}
			const inputs = widgetValues(node);
			for (const key of Object.keys(inputs)) {
				const v = scope.overrides?.get(`${node.id} ${key}`);
				if (v !== undefined) inputs[key] = v;
			}
			for (const input of node.inputs ?? []) {
				if (input?.link == null) continue;
				const v = resolveLink(scope, input.link);
				if (v !== undefined) inputs[input.name] = v;
			}
			api[scope.prefix + node.id] = { class_type: node.type ?? "", inputs };
		}
	}
	walk(makeScope(workflow.nodes, workflow.links, "", null, null), 0);
	return api;
}
