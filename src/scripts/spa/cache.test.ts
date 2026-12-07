import { describe, expect, it, vi } from 'vitest';
import { type ParsedPagePayload, SpaPageCache, toRouteKey } from './cache';

function makePayload(routeKey: string, title = routeKey): ParsedPagePayload {
	return {
		routeKey,
		url: `https://blog.example.com${routeKey}`,
		title,
		description: '',
		canonical: `https://blog.example.com${routeKey}`,
		pageId: 'post',
		hasMath: false,
		transparentHeader: true,
		hero: {
			text: title,
			subtitle: '',
			compact: true,
			interactive: false,
			backgroundImage: '/hero.webp',
		},
		heroMetaHtml: '',
		viewHtml: `<main>${title}</main>`,
		stylesheets: ['/_astro/shell.css'],
		moduleScripts: ['/_astro/boot.js'],
	};
}

describe('toRouteKey', () => {
	it('normalizes trailing slashes except root', () => {
		expect(toRouteKey('https://blog.example.com/')).toBe('/');
		expect(toRouteKey('https://blog.example.com/blog/')).toBe('/blog');
		expect(toRouteKey('https://blog.example.com/blog')).toBe('/blog');
		expect(toRouteKey('https://blog.example.com/blog/post-1/?foo=bar#sec')).toBe('/blog/post-1?foo=bar');
	});
});

describe('SpaPageCache', () => {
	it('evicts the least recently used entry when exceeding maxEntries', () => {
		const cache = new SpaPageCache({ maxEntries: 2 });
		cache.set(makePayload('/a'));
		cache.set(makePayload('/b'));
		// Touch /a so /b becomes the LRU item
		expect(cache.get('/a')?.title).toBe('/a');

		cache.set(makePayload('/c'));
		expect(cache.size).toBe(2);
		expect(cache.has('/a')).toBe(true);
		expect(cache.has('/b')).toBe(false);
		expect(cache.has('/c')).toBe(true);
	});

	it('deduplicates concurrent fetches for the same route', async () => {
		let resolveFetch!: (value: Response) => void;
		const fetcher = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					resolveFetch = resolve;
				}),
		);
		const parser = vi.fn((_html: string, url: string) => makePayload(toRouteKey(url), 'Post 1'));
		const cache = new SpaPageCache({ fetcher: fetcher as unknown as typeof fetch, parser });

		const firstLoad = cache.load('https://blog.example.com/blog/post-1/');
		const secondLoad = cache.load('https://blog.example.com/blog/post-1');

		expect(fetcher).toHaveBeenCalledTimes(1);

		resolveFetch({
			ok: true,
			status: 200,
			url: 'https://blog.example.com/blog/post-1/',
			headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
			text: async () => '<html></html>',
		} as unknown as Response);

		const [first, second] = await Promise.all([firstLoad, secondLoad]);
		expect(first?.title).toBe('Post 1');
		expect(second?.title).toBe('Post 1');
		expect(cache.has('/blog/post-1')).toBe(true);
	});

	it('ignores non-HTML responses cleanly without throwing', async () => {
		const fetcher = vi.fn(async () => ({
			ok: true,
			status: 200,
			url: 'https://blog.example.com/rss.xml',
			headers: new Headers({ 'content-type': 'application/xml' }),
			text: async () => '<rss />',
		}));
		const cache = new SpaPageCache({ fetcher: fetcher as unknown as typeof fetch });
		const payload = await cache.load('https://blog.example.com/rss.xml');
		expect(payload).toBeNull();
	});
});
