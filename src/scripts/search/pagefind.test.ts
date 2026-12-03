import { describe, expect, it } from 'vitest';
import {
	buildSearchHitHref,
	decodeBasicHtmlEntities,
	extractPostIdFromUrl,
	findTitleRanges,
	parseExcerptHtml,
} from './pagefind';

describe('pagefind helpers', () => {
	it('parses excerpt HTML with mark highlights and HTML entities', () => {
		const snippet = parseExcerptHtml('A &amp; B <mark>MLA</mark> vs &lt;<mark>MHA</mark>&gt;');
		expect(snippet.text).toBe('A & B MLA vs <MHA>');
		expect(snippet.ranges).toEqual([
			[6, 8],
			[14, 16],
		]);
		expect(snippet.text.slice(6, 9)).toBe('MLA');
		expect(snippet.text.slice(14, 17)).toBe('MHA');
	});

	it('decodes numeric and named HTML entities cleanly', () => {
		expect(decodeBasicHtmlEntities('&#39;test&#x27; &quot;ok&quot;&nbsp;!')).toBe("'test' \"ok\" !");
	});

	it('finds case-insensitive title match ranges across terms', () => {
		expect(findTitleRanges('从 MHA 到 MLA 详解', 'mha mla')).toEqual([
			[2, 4],
			[8, 10],
		]);
	});

	it('appends search query param while preserving hash fragments', () => {
		expect(buildSearchHitHref('/blog/from-mha-to-mla/#kv-cache', 'MLA 吸收')).toBe(
			'/blog/from-mha-to-mla/?search=MLA+%E5%90%B8%E6%94%B6#kv-cache',
		);
		expect(buildSearchHitHref('/blog/from-mha-to-mla/', 'RoPE')).toBe(
			'/blog/from-mha-to-mla/?search=RoPE',
		);
	});

	it('extracts decoded post id from Pagefind result URLs', () => {
		expect(extractPostIdFromUrl('/blog/hello-world/')).toBe('hello-world');
		expect(extractPostIdFromUrl('/blog/%E4%BB%8Emha%E5%88%B0mla_20261203_112000/index.html#rope')).toBe(
			'从mha到mla_20261203_112000',
		);
	});
});
