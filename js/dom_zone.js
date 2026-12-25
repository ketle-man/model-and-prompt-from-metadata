/**
 * ノードの中に DOM の表示欄を作る共通処理。クラシック表示（canvas）と Nodes 2.0（Vue）の両方で使う。
 *
 * 行の高さや余白は表示方式・言語・フォントで変わるため、高さは計算せず、中身（body）を実測する。
 * 中身の高さが変わると、ノードの高さも自動で追従する。
 *
 * @param {object} node 対象のノード
 * @param {string} name ウィジェット名（保存済みワークフローとの互換のため変更しない）
 * @param {{ minWidth: number, initialHeight: number }} opts initialHeight は画面に出るまでの仮の高さ
 * @returns {{ body: HTMLElement, refresh: () => void }}
 */
export function addDomZone(node, name, { minWidth, initialHeight }) {
	const container = document.createElement("div");
	container.style.cssText = "width:100%;height:100%;box-sizing:border-box;";
	const body = document.createElement("div");
	body.style.cssText = "padding:4px 6px;box-sizing:border-box;width:100%;display:flow-root;";
	container.appendChild(body);

	// 値は使わないが、widgets_values の並びを変えないよう、これまで通り空文字を保存する
	const widget = node.addDOMWidget(name, name, container, { getValue() { return ""; }, setValue() {} });

	let height = initialHeight;
	widget.computeSize = (width) => [width, height];

	function refresh() {
		// 折りたたみ中・画面外では 0 になるので、直前の高さを使う
		height = body.offsetHeight || height;
		const size = node.computeSize();
		// 手で広げた幅は縮めない
		size[0] = Math.max(size[0], node.size?.[0] ?? 0, minWidth);
		if (Math.abs(size[0] - node.size[0]) >= 1 || Math.abs(size[1] - node.size[1]) >= 1) node.setSize(size);
		node.setDirtyCanvas(true, true);
	}

	const observer = new ResizeObserver(() => {
		if (body.offsetHeight && body.offsetHeight !== height) refresh();
	});
	observer.observe(body);
	const onRemoved = node.onRemoved;
	node.onRemoved = function () {
		observer.disconnect();
		return onRemoved?.apply(this, arguments);
	};

	return { body, refresh };
}

/** Python 側へ渡すだけのウィジェットを、両方の表示で隠す */
export function hideWidgets(node, names) {
	for (const w of node.widgets ?? []) {
		if (!names.includes(w.name)) continue;
		w.hidden = true;
		w.type = "hidden";
		w.computeSize = () => [0, -4]; // hidden を見ない古いフロントエンド向け
		if (w.element) w.element.style.display = "none";
	}
}
