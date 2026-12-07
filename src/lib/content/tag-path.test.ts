import { describe, expect, it } from 'vitest';
import { getTagPath } from './tag-path';

describe('getTagPath', () => {
	it.each([
		['C#', '/tags/#C%23'],
		['what?', '/tags/#what%3F'],
		['c++', '/tags/#c%2B%2B'],
		['中文', '/tags/#%E4%B8%AD%E6%96%87'],
		['café', '/tags/#caf%C3%A9'],
		['   ', '/tags/'],
	])('builds the hash-based tag route for %s', (tag, expected) => {
		expect(getTagPath(tag)).toBe(expected);
	});
});
