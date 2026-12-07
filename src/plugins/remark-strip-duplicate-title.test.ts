import { describe, expect, it } from 'vitest';
import remarkStripDuplicateTitle from './remark-strip-duplicate-title.mjs';

function makeFile(title?: string) {
	return {
		data: {
			astro: {
				frontmatter: title === undefined ? {} : { title },
			},
		},
	};
}

describe('remarkStripDuplicateTitle', () => {
	it('removes the first H1 when it matches frontmatter.title (even after an epigraph)', () => {
		const tree = {
			type: 'root',
			children: [
				{ type: 'paragraph', children: [{ type: 'text', value: '导语' }] },
				{ type: 'heading', depth: 1, children: [{ type: 'text', value: '从模型计算到 GPU 执行' }] },
				{ type: 'heading', depth: 2, children: [{ type: 'text', value: '第 1 章' }] },
			],
		};

		remarkStripDuplicateTitle()(tree as never, makeFile('从模型计算到GPU执行') as never);

		expect(tree.children.map((node) => node.type)).toEqual(['paragraph', 'heading']);
		expect(tree.children[1].depth).toBe(2);
	});

	it('keeps the first H1 when it differs from frontmatter.title', () => {
		const tree = {
			type: 'root',
			children: [
				{ type: 'heading', depth: 1, children: [{ type: 'text', value: '一、背景介绍' }] },
				{ type: 'paragraph', children: [{ type: 'text', value: '正文' }] },
			],
		};

		remarkStripDuplicateTitle()(tree as never, makeFile('完全不同的文章标题') as never);

		expect(tree.children).toHaveLength(2);
		expect(tree.children[0].type).toBe('heading');
	});
});
