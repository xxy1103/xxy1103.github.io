import { mergeSearchRanges } from '../../lib/search/text';
import type { SearchHit, SearchRange, SearchSnippet } from '../../lib/search/types';

export interface PagefindSubResult {
	title: string;
	url: string;
	excerpt: string;
}

export interface PagefindFragment {
	url: string;
	excerpt: string;
	meta?: {
		title?: string;
	};
	sub_results?: PagefindSubResult[];
}

export interface PagefindResultHandle {
	id: string;
	score: number;
	data: () => Promise<PagefindFragment>;
}

export interface PagefindSearchResponse {
	results: PagefindResultHandle[];
}

export interface PagefindModule {
	init: () => Promise<void>;
	search: (query: string) => Promise<PagefindSearchResponse>;
}

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
};

export function decodeBasicHtmlEntities(value: string): string {
	return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
		if (body.startsWith('#x') || body.startsWith('#X')) {
			const code = Number.parseInt(body.slice(2), 16);
			return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
		}
		if (body.startsWith('#')) {
			const code = Number.parseInt(body.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
		}
		return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
	});
}

export function parseExcerptHtml(html: string): SearchSnippet {
	if (!html) return { text: '', ranges: [] };

	const chunks: string[] = [];
	const rawRanges: SearchRange[] = [];
	let cursor = 0;
	let offset = 0;
	let inMark = false;
	const tagPattern = /<\/?([a-zA-Z][a-zA-Z0-9-]*)[^>]*>/g;

	for (const match of html.matchAll(tagPattern)) {
		const index = match.index ?? 0;
		if (index > cursor) {
			const decoded = decodeBasicHtmlEntities(html.slice(cursor, index));
			if (decoded) {
				chunks.push(decoded);
				if (inMark) rawRanges.push([offset, offset + decoded.length - 1]);
				offset += decoded.length;
			}
		}

		const fullTag = match[0];
		const tagName = match[1].toLowerCase();
		if (tagName === 'mark') {
			inMark = !fullTag.startsWith('</');
		}
		cursor = index + fullTag.length;
	}

	if (cursor < html.length) {
		const decoded = decodeBasicHtmlEntities(html.slice(cursor));
		if (decoded) {
			chunks.push(decoded);
			if (inMark) rawRanges.push([offset, offset + decoded.length - 1]);
		}
	}

	return {
		text: chunks.join(''),
		ranges: mergeSearchRanges(rawRanges),
	};
}

export function findTitleRanges(title: string, query: string): SearchRange[] {
	const trimmed = query.trim();
	if (!title || !trimmed) return [];

	const lowerTitle = title.toLocaleLowerCase();
	const terms = Array.from(new Set(trimmed.toLocaleLowerCase().split(/\s+/u).filter(Boolean)));
	const ranges: SearchRange[] = [];

	for (const term of terms) {
		let from = 0;
		while (from < lowerTitle.length) {
			const found = lowerTitle.indexOf(term, from);
			if (found < 0) break;
			ranges.push([found, found + term.length - 1]);
			from = found + term.length;
		}
	}

	return mergeSearchRanges(ranges);
}

export function buildSearchHitHref(rawUrl: string, query: string): string {
	const url = new URL(rawUrl, 'https://search.local');
	const trimmed = query.trim();
	if (trimmed) url.searchParams.set('search', trimmed);
	return `${url.pathname}${url.search}${url.hash}`;
}

export function extractPostIdFromUrl(rawUrl: string): string {
	const { pathname } = new URL(rawUrl, 'https://search.local');
	let decoded = pathname;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		decoded = pathname;
	}
	return decoded.replace(/^\/blog\//, '').replace(/\/(?:index\.html)?$/, '').replace(/\/+$/, '');
}

function fragmentToSearchHit(fragment: PagefindFragment, query: string): SearchHit {
	const anchoredSub = fragment.sub_results?.find((sub) => sub.url.includes('#') && sub.excerpt.trim());
	const firstSub = fragment.sub_results?.[0];
	const targetUrl = anchoredSub?.url || fragment.url;
	const rawExcerpt = anchoredSub?.excerpt || fragment.excerpt || firstSub?.excerpt || '';
	const title =
		fragment.meta?.title?.trim() ||
		firstSub?.title?.trim() ||
		fragment.url;

	return {
		id: extractPostIdFromUrl(fragment.url),
		title,
		url: targetUrl,
		href: buildSearchHitHref(targetUrl, query),
		titleRanges: findTitleRanges(title, query),
		snippet: parseExcerptHtml(rawExcerpt),
	};
}

export class PagefindClient {
	private module: PagefindModule | null = null;
	private initPromise: Promise<PagefindModule> | null = null;

	constructor(private readonly endpoint = '/pagefind/pagefind.js') {}

	async init(options: { retry?: boolean } = {}): Promise<void> {
		if (options.retry) {
			this.module = null;
			this.initPromise = null;
		}
		if (this.module) return;
		if (!this.initPromise) {
			this.initPromise = (async () => {
				const loaded = (await import(/* @vite-ignore */ this.endpoint)) as PagefindModule;
				await loaded.init();
				this.module = loaded;
				return loaded;
			})().catch((error: unknown) => {
				this.initPromise = null;
				const detail = error instanceof Error ? error.message : String(error);
				throw new Error(`搜索索引加载失败（${detail}）`);
			});
		}
		await this.initPromise;
	}

	async search(query: string, limit = 12): Promise<SearchHit[]> {
		const trimmed = query.trim();
		if (!trimmed) return [];
		await this.init();
		if (!this.module) return [];

		const response = await this.module.search(trimmed);
		const topResults = response.results.slice(0, limit);
		const fragments = await Promise.all(topResults.map((result) => result.data()));
		return fragments.map((fragment) => fragmentToSearchHit(fragment, trimmed));
	}
}
