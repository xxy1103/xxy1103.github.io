import type { SpaPageId } from './events';

export interface SpaHeroMeta {
	text: string;
	subtitle: string;
	eyebrow?: string;
	variant?: 'home' | 'compact';
	compact: boolean;
	interactive: boolean;
	backgroundImage: string;
}

export interface SpaPageMetaJson {
	pageId: SpaPageId | null;
	hasMath: boolean;
	transparentHeader: boolean;
	hero: SpaHeroMeta | null;
}

export interface ParsedPagePayload {
	routeKey: string;
	url: string;
	title: string;
	description: string;
	canonical: string;
	pageId: SpaPageId | null;
	hasMath: boolean;
	transparentHeader: boolean;
	hero: SpaHeroMeta | null;
	heroMetaHtml: string;
	viewHtml: string;
	stylesheets: string[];
	moduleScripts: string[];
}

const DEFAULT_MAX_ENTRIES = 24;
const DEFAULT_MAX_PREFETCH_CONCURRENCY = 2;

export function toRouteKey(input: string | URL, baseHref = 'https://local.invalid'): string {
	const url = typeof input === 'string' ? new URL(input, baseHref) : new URL(input.href);
	const normalizedPath = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '') || '/';
	return `${normalizedPath}${url.search}`;
}

function normalizeAssetUrl(rawHref: string | null, baseUrl: string): string | null {
	if (!rawHref) return null;
	try {
		const resolved = new URL(rawHref, baseUrl);
		return `${resolved.pathname}${resolved.search}`;
	} catch {
		return null;
	}
}

export function parseDocumentToPayload(doc: Document, pageUrl: string): ParsedPagePayload | null {
	const appView = doc.getElementById('app-view');
	const metaScript = doc.getElementById('spa-page-meta');
	if (!appView || !metaScript?.textContent) return null;

	let parsedMeta: SpaPageMetaJson;
	try {
		parsedMeta = JSON.parse(metaScript.textContent) as SpaPageMetaJson;
	} catch {
		return null;
	}

	const heroMetaSlot = doc.getElementById('app-hero-meta');
	const description =
		doc.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? '';
	const canonical =
		doc.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href') ?? pageUrl;

	const stylesheets: string[] = [];
	doc.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"]').forEach((link) => {
		if (link.hasAttribute('data-katex-css')) return;
		const normalized = normalizeAssetUrl(link.getAttribute('href'), pageUrl);
		if (normalized && !stylesheets.includes(normalized)) {
			stylesheets.push(normalized);
		}
	});

	const moduleScripts: string[] = [];
	doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]').forEach((script) => {
		const normalized = normalizeAssetUrl(script.getAttribute('src'), pageUrl);
		if (normalized && !moduleScripts.includes(normalized)) {
			moduleScripts.push(normalized);
		}
	});

	return {
		routeKey: toRouteKey(pageUrl),
		url: pageUrl,
		title: doc.title,
		description,
		canonical,
		pageId: parsedMeta.pageId ?? null,
		hasMath: Boolean(parsedMeta.hasMath),
		transparentHeader: parsedMeta.transparentHeader ?? true,
		hero: parsedMeta.hero ?? null,
		heroMetaHtml: heroMetaSlot?.innerHTML ?? '',
		viewHtml: appView.innerHTML,
		stylesheets,
		moduleScripts,
	};
}

export function parseHtmlToPayload(html: string, pageUrl: string): ParsedPagePayload | null {
	const parser = new DOMParser();
	const doc = parser.parseFromString(html, 'text/html');
	return parseDocumentToPayload(doc, pageUrl);
}

export interface SpaPageCacheOptions {
	maxEntries?: number;
	maxPrefetchConcurrency?: number;
	fetcher?: typeof fetch;
	parser?: (html: string, pageUrl: string) => ParsedPagePayload | null;
}

export class SpaPageCache {
	private readonly entries = new Map<string, ParsedPagePayload>();
	private readonly inFlight = new Map<string, Promise<ParsedPagePayload | null>>();
	private readonly maxEntries: number;
	private readonly maxPrefetchConcurrency: number;
	private readonly fetcher: typeof fetch;
	private readonly parser: (html: string, pageUrl: string) => ParsedPagePayload | null;
	private activePrefetches = 0;

	constructor(options: SpaPageCacheOptions = {}) {
		this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
		this.maxPrefetchConcurrency = options.maxPrefetchConcurrency ?? DEFAULT_MAX_PREFETCH_CONCURRENCY;
		this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
		this.parser = options.parser ?? parseHtmlToPayload;
	}

	get size(): number {
		return this.entries.size;
	}

	has(routeKey: string): boolean {
		return this.entries.has(routeKey);
	}

	get(routeKey: string): ParsedPagePayload | undefined {
		const existing = this.entries.get(routeKey);
		if (!existing) return undefined;
		// Refresh LRU recency
		this.entries.delete(routeKey);
		this.entries.set(routeKey, existing);
		return existing;
	}

	set(payload: ParsedPagePayload): void {
		if (this.entries.has(payload.routeKey)) {
			this.entries.delete(payload.routeKey);
		}
		this.entries.set(payload.routeKey, payload);
		while (this.entries.size > this.maxEntries) {
			const oldestKey = this.entries.keys().next().value;
			if (oldestKey === undefined) break;
			this.entries.delete(oldestKey);
		}
	}

	seedFromDocument(doc: Document, pageUrl: string): ParsedPagePayload | null {
		const payload = parseDocumentToPayload(doc, pageUrl);
		if (payload) {
			this.set(payload);
		}
		return payload;
	}

	async load(targetUrl: string, signal?: AbortSignal): Promise<ParsedPagePayload | null> {
		const key = toRouteKey(targetUrl);
		const cached = this.get(key);
		if (cached) return cached;

		const existingRequest = this.inFlight.get(key);
		if (existingRequest) {
			if (!signal) return existingRequest;
			return this.raceWithAbort(existingRequest, signal);
		}

		// Background fetches are shared across callers; navigation abort shouldn't cancel a shared prefetch
		const request = this.fetchAndParse(targetUrl, key)
			.finally(() => {
				this.inFlight.delete(key);
			});

		this.inFlight.set(key, request);
		if (!signal) return request;
		return this.raceWithAbort(request, signal);
	}

	prefetch(targetUrl: string): void {
		const key = toRouteKey(targetUrl);
		if (this.has(key) || this.inFlight.has(key)) return;
		if (this.activePrefetches >= this.maxPrefetchConcurrency) return;

		this.activePrefetches += 1;
		void this.load(targetUrl)
			.catch(() => null)
			.finally(() => {
				this.activePrefetches = Math.max(0, this.activePrefetches - 1);
			});
	}

	private async fetchAndParse(targetUrl: string, key: string): Promise<ParsedPagePayload | null> {
		const response = await this.fetcher(targetUrl, {
			headers: { Accept: 'text/html' },
			credentials: 'same-origin',
		});

		if (!response.ok) {
			throw new Error(`HTTP ${response.status} for ${targetUrl}`);
		}

		const contentType = response.headers.get('content-type') ?? '';
		if (contentType && !contentType.includes('text/html')) {
			return null;
		}

		const html = await response.text();
		const finalUrl = response.url || targetUrl;
		const payload = this.parser(html, finalUrl);
		if (payload) {
			// Also store under requested key in case of trailing slash normalization
			if (payload.routeKey !== key) {
				this.set({ ...payload, routeKey: key });
			}
			this.set(payload);
		}
		return payload;
	}

	private raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
		if (signal.aborted) {
			return Promise.reject(new DOMException('Navigation aborted', 'AbortError'));
		}
		return new Promise<T>((resolve, reject) => {
			const onAbort = () => {
				reject(new DOMException('Navigation aborted', 'AbortError'));
			};
			signal.addEventListener('abort', onAbort, { once: true });
			promise.then(
				(value) => {
					signal.removeEventListener('abort', onAbort);
					resolve(value);
				},
				(err) => {
					signal.removeEventListener('abort', onAbort);
					reject(err);
				},
			);
		});
	}
}
