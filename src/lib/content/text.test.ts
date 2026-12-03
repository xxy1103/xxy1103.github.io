import { describe, expect, it } from 'vitest';
import { extractExcerpt } from './text';

describe('extractExcerpt', () => {
	it('strips MDX import/export statements, JSX comments, and component tags', () => {
		const mdxBody = [
			"import KVCacheCompare from '../../components/mla/KVCacheCompare.astro';",
			"import {",
			"  DecodeRooflineLab,",
			"} from '../../components/mla/DecodeRooflineLab.astro';",
			"export const meta = { draft: false };",
			'{/* hidden jsx comment */}',
			'',
			'## 引言：从 MHA 的两堵墙出发',
			'',
			'在标准的多头注意力（MHA）中，每一层的 32 个 Query 头都会各自配一套独立的 Key 和 Value。',
			'',
			'<KVCacheCompare defaultLengthIndex={4} />',
		].join('\n');

		const excerpt = extractExcerpt(mdxBody, 80);
		expect(excerpt).not.toContain('import ');
		expect(excerpt).not.toContain('export ');
		expect(excerpt).not.toContain('hidden jsx comment');
		expect(excerpt.startsWith('引言：从 MHA 的两堵墙出发 在标准的多头注意力')).toBe(true);
	});

	it('respects <!-- more --> marker and truncates cleanly', () => {
		const mdBody = '第一段简介内容。\n\n<!-- more -->\n\n正文详细推导。';
		expect(extractExcerpt(mdBody, 150)).toBe('第一段简介内容。');
		expect(extractExcerpt('这是一段超过十个字符的示例文本。', 10)).toBe('这是一段超过十个字…');
	});
});
