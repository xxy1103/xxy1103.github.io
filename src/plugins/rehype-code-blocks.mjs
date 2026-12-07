import { visit } from 'unist-util-visit';

function getClassList(node) {
	const raw = node?.properties?.className;
	if (Array.isArray(raw)) return raw.map(String);
	if (typeof raw === 'string') return raw.split(/\s+/).filter(Boolean);
	return [];
}

function getLanguage(pre) {
	const dataLang = pre?.properties?.dataLanguage ?? pre?.properties?.['data-language'];
	if (typeof dataLang === 'string' && dataLang.trim()) {
		return dataLang.trim();
	}

	const codeChild = (pre?.children ?? []).find(
		(child) => child.type === 'element' && child.tagName === 'code',
	);
	const languageClass = getClassList(codeChild).find((cls) => cls.startsWith('language-'));
	return languageClass ? languageClass.slice('language-'.length) || 'code' : 'code';
}

function extractText(node) {
	if (!node) return '';
	if (node.type === 'text') return node.value ?? '';
	if (!Array.isArray(node.children)) return '';
	return node.children.map(extractText).join('');
}

const SHELL_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'console']);

function buildSvgIcon(className, children) {
	return {
		type: 'element',
		tagName: 'svg',
		properties: {
			className: [className],
			xmlns: 'http://www.w3.org/2000/svg',
			width: '14',
			height: '14',
			viewBox: '0 0 24 24',
			fill: 'none',
			stroke: 'currentColor',
			strokeWidth: className === 'icon-check' ? '2.5' : '2',
			strokeLinecap: 'round',
			strokeLinejoin: 'round',
			ariaHidden: 'true',
		},
		children,
	};
}

function buildCopyButton() {
	return {
		type: 'element',
		tagName: 'button',
		properties: {
			type: 'button',
			className: ['code-copy-btn'],
			title: '复制代码',
			ariaLabel: '复制代码',
		},
		children: [
			{
				type: 'element',
				tagName: 'span',
				properties: { className: ['code-copy-state', 'code-copy-state--idle'] },
				children: [
					buildSvgIcon('icon-copy', [
						{
							type: 'element',
							tagName: 'rect',
							properties: { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' },
							children: [],
						},
						{
							type: 'element',
							tagName: 'path',
							properties: { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' },
							children: [],
						},
					]),
					{
						type: 'element',
						tagName: 'span',
						properties: {},
						children: [{ type: 'text', value: '复制' }],
					},
				],
			},
			{
				type: 'element',
				tagName: 'span',
				properties: { className: ['code-copy-state', 'code-copy-state--copied'], ariaHidden: 'true' },
				children: [
					buildSvgIcon('icon-check', [
						{
							type: 'element',
							tagName: 'polyline',
							properties: { points: '20 6 9 17 4 12' },
							children: [],
						},
					]),
					{
						type: 'element',
						tagName: 'span',
						properties: {},
						children: [{ type: 'text', value: '已复制' }],
					},
				],
			},
		],
	};
}

/**
 * Wraps Markdown/MDX code blocks with toolbar + line numbers at build time
 * so the browser only needs lightweight click-to-copy delegation.
 * @param {Record<string, unknown>} [_options]
 */
export function rehypeCodeBlocks(_options = {}) {
	return (tree) => {
		const blocks = [];

		visit(tree, 'element', (node, index, parent) => {
			if (node.tagName !== 'pre' || typeof index !== 'number' || !parent?.children) return;
			const parentClasses = getClassList(parent);
			if (parentClasses.includes('code-body') || parentClasses.includes('code-block-wrapper')) {
				return;
			}
			const language = getLanguage(node);
			if (language.toLowerCase() === 'mermaid') return;
			blocks.push({ node, index, parent, language });
		});

		for (const { node, index, parent, language } of blocks.reverse()) {
			const codeChild = (node.children ?? []).find(
				(child) => child.type === 'element' && child.tagName === 'code',
			);
			const text = extractText(codeChild ?? node);
			const lineCount = Math.max(1, text.replace(/\n$/, '').split('\n').length);

			const isShell = SHELL_LANGS.has(language.toLowerCase());
			const langDotClasses = isShell ? ['code-lang-dot', 'code-lang-dot--tertiary'] : ['code-lang-dot'];

			parent.children[index] = {
				type: 'element',
				tagName: 'div',
				properties: { className: ['code-block-wrapper'] },
				children: [
					{
						type: 'element',
						tagName: 'div',
						properties: { className: ['code-toolbar'], dataPagefindIgnore: '' },
						children: [
							{
								type: 'element',
								tagName: 'div',
								properties: { className: ['code-meta'] },
								children: [
									{
										type: 'element',
										tagName: 'span',
										properties: { className: ['code-lang'] },
										children: [
											{
												type: 'element',
												tagName: 'span',
												properties: { className: langDotClasses, ariaHidden: 'true' },
												children: [],
											},
											{
												type: 'element',
												tagName: 'span',
												properties: {},
												children: [{ type: 'text', value: language.toUpperCase() }],
											},
										],
									},
									{
										type: 'element',
										tagName: 'span',
										properties: { className: ['code-line-count'] },
										children: [{ type: 'text', value: `${lineCount} 行` }],
									},
								],
							},
							buildCopyButton(),
						],
					},
					{
						type: 'element',
						tagName: 'div',
						properties: { className: ['code-body'] },
						children: [
							{
								type: 'element',
								tagName: 'div',
								properties: {
									className: ['line-numbers'],
									ariaHidden: 'true',
									dataPagefindIgnore: '',
								},
								children: Array.from({ length: lineCount }, (_, lineIndex) => ({
									type: 'element',
									tagName: 'span',
									properties: {},
									children: [{ type: 'text', value: String(lineIndex + 1) }],
								})),
							},
							node,
						],
					},
				],
			};
		}
	};
}

export default rehypeCodeBlocks;
