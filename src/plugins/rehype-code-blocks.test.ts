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
		const [langSpan] = toolbar.children as Array<Record<string, unknown>>;
		expect((langSpan.children as Array<{ value: string }>)[0].value).toBe('PYTHON');
		const [lineNumbers, pre] = body.children as Array<Record<string, unknown>>;
		expect((lineNumbers.children as unknown[]).length).toBe(2);
		expect(pre.tagName).toBe('pre');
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
