import { describe, expect, it } from 'vitest';
import { rehypeCodeBlocks } from './rehype-code-blocks.mjs';

function runPlugin(tree: Record<string, unknown>) {
	rehypeCodeBlocks()(tree);
	return tree;
}

describe('rehypeCodeBlocks', () => {
	it('wraps Shiki code blocks with toolbar and exact line numbers', () => {
		const tree = runPlugin({
			type: 'root',
			children: [
				{
					type: 'element',
					tagName: 'pre',
					properties: { className: ['astro-code'], dataLanguage: 'python' },
					children: [
						{
							type: 'element',
							tagName: 'code',
							properties: {},
							children: [{ type: 'text', value: 'a = 1\nb = 2\n' }],
						},
					],
				},
			],
		});

		const wrapper = (tree.children as Array<Record<string, unknown>>)[0];
		expect((wrapper.properties as { className: string[] }).className).toEqual(['code-block-wrapper']);
		const [toolbar, body] = wrapper.children as Array<Record<string, unknown>>;
		const [meta, copyBtn] = toolbar.children as Array<Record<string, unknown>>;
		expect((meta.properties as { className: string[] }).className).toEqual(['code-meta']);
		const [langSpan, lineCountSpan] = meta.children as Array<Record<string, unknown>>;
		expect((langSpan.properties as { className: string[] }).className).toEqual(['code-lang']);
		const [langDot, langLabel] = langSpan.children as Array<Record<string, unknown>>;
		expect((langDot.properties as { className: string[] }).className).toEqual(['code-lang-dot']);
		expect((langLabel.children as Array<{ value: string }>)[0].value).toBe('PYTHON');
		expect((lineCountSpan.properties as { className: string[] }).className).toEqual(['code-line-count']);
		expect((lineCountSpan.children as Array<{ value: string }>)[0].value).toBe('2 行');
		expect((copyBtn.properties as { className: string[] }).className).toEqual(['code-copy-btn']);
		const copyStates = copyBtn.children as Array<Record<string, unknown>>;
		expect(copyStates).toHaveLength(2);
		expect((copyStates[0].properties as { className: string[] }).className).toEqual([
			'code-copy-state',
			'code-copy-state--idle',
		]);
		expect((copyStates[1].properties as { className: string[] }).className).toEqual([
			'code-copy-state',
			'code-copy-state--copied',
		]);
		const [lineNumbers, pre] = body.children as Array<Record<string, unknown>>;
		expect((lineNumbers.children as unknown[]).length).toBe(2);
		expect(pre.tagName).toBe('pre');

		for (const stateNode of copyStates) {
			const svg = (stateNode.children as Array<Record<string, unknown>>)[0];
			const props = svg.properties as Record<string, unknown>;
			expect(props.width).toBe('14');
			expect(props.height).toBe('14');
		}
	});

	it('accepts an options object (e.g. cacheKey) without changing output', () => {
		const tree = {
			type: 'root',
			children: [
				{
					type: 'element',
					tagName: 'pre',
					properties: { className: ['astro-code'], dataLanguage: 'ts' },
					children: [
						{
							type: 'element',
							tagName: 'code',
							properties: {},
							children: [{ type: 'text', value: 'const x = 1;' }],
						},
					],
				},
			],
		};

		rehypeCodeBlocks({ cacheKey: 'abc123' })(tree);
		const wrapper = (tree.children as Array<Record<string, unknown>>)[0];
		expect((wrapper.properties as { className: string[] }).className).toEqual(['code-block-wrapper']);
	});

	it('skips mermaid blocks so client renderer can process them untouched', () => {
		const mermaidPre = {
			type: 'element',
			tagName: 'pre',
			properties: { className: ['astro-code'], dataLanguage: 'mermaid' },
			children: [
				{
					type: 'element',
					tagName: 'code',
					properties: {},
					children: [{ type: 'text', value: 'graph TD\nA-->B' }],
				},
			],
		};

		const tree = runPlugin({ type: 'root', children: [mermaidPre] });
		expect((tree.children as unknown[])[0]).toBe(mermaidPre);
	});
});
