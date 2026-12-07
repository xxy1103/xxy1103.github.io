import { activateViewInlineScripts, ensureKatexStylesheet, ensurePageAssets } from './assets';
import { type ParsedPagePayload, type SpaPageCache, toRouteKey } from './cache';
import { dispatchSpaEvent, type SpaNavigationType, type SpaRouteKind } from './events';
import { heroController } from './hero-controller';
import { inferRouteKind, renderRouteSkeleton } from './skeleton';

const SKELETON_DELAY_MS = 300;

const NON_HTML_EXTENSIONS = new Set([
	'.xml',
	'.json',
	'.txt',
	'.pdf',
	'.png',
	'.jpg',
	'.jpeg',
	'.webp',
	'.gif',
	'.svg',
	'.ico',
	'.zip',
	'.gz',
]);

interface ViewTransitionLike {
	updateCallbackDone: Promise<void>;
	finished: Promise<void>;
	skipTransition(): void;
}

type DocumentWithViewTransition = Document & {
	startViewTransition?: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
};

export interface ClickEventLike {
	defaultPrevented: boolean;
	button: number;
	metaKey: boolean;
	ctrlKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
}

export interface AnchorLike {
	getAttribute(name: string): string | null;
	hasAttribute(name: string): boolean;
	target: string;
	href: string;
}

export function shouldInterceptClick(
	event: ClickEventLike,
	anchor: AnchorLike,
	currentLocation: URL,
): boolean {
	if (event.defaultPrevented || event.button !== 0) return false;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
	if (anchor.hasAttribute('download') || anchor.hasAttribute('data-spa-ignore')) return false;

	const targetAttr = (anchor.target || '').trim().toLowerCase();
	if (targetAttr && targetAttr !== '_self') return false;

	const rawHref = anchor.getAttribute('href')?.trim();
	if (!rawHref || rawHref.startsWith('#')) return false;
	if (/^(mailto|tel|javascript|data|blob):/i.test(rawHref)) return false;

	let resolved: URL;
	try {
		resolved = new URL(anchor.href, currentLocation.href);
	} catch {
		return false;
	}

	if (resolved.origin !== currentLocation.origin) return false;

	const lowerPath = resolved.pathname.toLowerCase();
	for (const ext of NON_HTML_EXTENSIONS) {
		if (lowerPath.endsWith(ext)) return false;
	}

	// Same route + hash-only navigation is handled by the browser / page widgets (e.g. TOC, /tags/#tag)
	if (toRouteKey(resolved) === toRouteKey(currentLocation) && resolved.hash) {
		return false;
	}

	return true;
}

export type SpaNavTransitionType =
	| 'fade-through'
	| 'drill-in'
	| 'drill-out'
	| 'page-next'
	| 'page-prev';

function extractBlogPageNumber(pathname: string): number {
	const match = pathname.replace(/\/+$/, '').match(/^\/blog\/page\/(\d+)$/);
	return match ? Number.parseInt(match[1], 10) : 1;
}

export function classifyNavTransition(fromUrl: URL, toUrl: URL): SpaNavTransitionType {
	const fromKind = inferRouteKind(fromUrl.pathname);
	const toKind = inferRouteKind(toUrl.pathname);

	if (fromKind === 'blog-list' && toKind === 'blog-list') {
		const fromPage = extractBlogPageNumber(fromUrl.pathname);
		const toPage = extractBlogPageNumber(toUrl.pathname);
		if (toPage > fromPage) return 'page-next';
		if (toPage < fromPage) return 'page-prev';
		return 'fade-through';
	}

	if (fromKind !== 'post' && toKind === 'post') return 'drill-in';
	if (fromKind === 'post' && toKind !== 'post') return 'drill-out';
	return 'fade-through';
}

function prefersReducedMotion(): boolean {
	return (
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(prefers-reduced-motion: reduce)').matches
	);
}

function syncHeadMetadata(payload: ParsedPagePayload): void {
	document.title = payload.title;

	const descMeta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
	if (descMeta) descMeta.content = payload.description;

	const canonicalLink = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
	if (canonicalLink) canonicalLink.href = payload.canonical;
}

function scrollToHashIfPresent(hash: string): void {
	if (!hash) return;
	const targetId = decodeURIComponent(hash.slice(1));
	if (!targetId) return;
	const el = document.getElementById(targetId);
	if (el) {
		el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
	}
}

export function setupSpaRouter(cache: SpaPageCache): void {
	let activeNavigationId = 0;
	let activeAbort: AbortController | null = null;
	let activeTransition: ViewTransitionLike | null = null;
	let currentUrl = new URL(window.location.href);
	let currentRouteKey = toRouteKey(currentUrl);

	const runViewTransition = (
		transitionType: SpaNavTransitionType,
		updateDom: (usingViewTransition: boolean) => void,
	): { updateDone: Promise<void>; finished: Promise<void> } => {
		if (activeTransition) {
			try {
				activeTransition.skipTransition();
			} catch {
				// Ignore already-finished transition
			}
			activeTransition = null;
		}

		const vtDoc = document as DocumentWithViewTransition;
		const canUseViewTransition =
			!prefersReducedMotion() &&
			typeof vtDoc.startViewTransition === 'function' &&
			!document.documentElement.hasAttribute('data-theme-transition');

		if (!canUseViewTransition) {
			delete document.documentElement.dataset.navTransition;
			updateDom(false);
			return {
				updateDone: Promise.resolve(),
				finished: Promise.resolve(),
			};
		}

		document.documentElement.dataset.navTransition = transitionType;
		const vt = vtDoc.startViewTransition!(() => updateDom(true));
		activeTransition = vt;
		const finished = vt.finished
			.catch(() => undefined)
			.finally(() => {
				if (activeTransition === vt) {
					activeTransition = null;
					delete document.documentElement.dataset.navTransition;
				}
			});
		const updateDone = vt.updateCallbackDone.catch(() => undefined);
		return { updateDone, finished };
	};

	const navigate = async (
		targetUrl: URL,
		options: {
			navigationType: SpaNavigationType;
			sourceElement: HTMLAnchorElement | null;
		},
	) => {
		const targetKey = toRouteKey(targetUrl);

		// Clicking the current page nav link smoothly scrolls back to top
		if (targetKey === currentRouteKey && options.navigationType === 'push' && !targetUrl.hash) {
			const mainContent = document.getElementById('main-content');
			mainContent?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
			return;
		}

		const appView = document.getElementById('app-view');
		if (!appView) {
			window.location.assign(targetUrl.href);
			return;
		}

		const navId = ++activeNavigationId;
		activeAbort?.abort();
		activeAbort = new AbortController();
		const { signal } = activeAbort;

		const fromUrl = new URL(currentUrl.href);
		const transitionType = classifyNavTransition(fromUrl, targetUrl);
		const previewKind: SpaRouteKind =
			(options.sourceElement?.dataset.spaKind as SpaRouteKind | undefined) ??
			inferRouteKind(targetUrl.pathname);
		const previewTitle = options.sourceElement?.dataset.spaTitle?.trim() || undefined;

		// Dispatch before pushState so scroll restoration saves the OLD page's scrollTop to the OLD history entry
		dispatchSpaEvent('spa:before-navigate', {
			from: fromUrl,
			to: targetUrl,
			navigationType: options.navigationType,
			sourceElement: options.sourceElement,
			previewTitle,
			previewKind,
		});

		if (options.navigationType === 'push') {
			history.pushState({}, '', targetUrl.href);
		} else if (options.navigationType === 'replace') {
			history.replaceState(history.state ?? {}, '', targetUrl.href);
		}

		currentUrl = new URL(targetUrl.href);
		currentRouteKey = targetKey;

		const payloadPromise = cache.load(targetUrl.href, signal);

		try {
			let skeletonTimer: number | null = null;
			const slowTimerPromise = new Promise<{ settled: false }>((resolve) => {
				skeletonTimer = window.setTimeout(() => resolve({ settled: false }), SKELETON_DELAY_MS);
			});

			const raceOutcome = await Promise.race([
				payloadPromise.then((payload) => {
					if (skeletonTimer !== null) window.clearTimeout(skeletonTimer);
					return { settled: true as const, payload };
				}),
				slowTimerPromise,
			]);

			if (navId !== activeNavigationId) return;

			let payload: ParsedPagePayload | null;
			if (!raceOutcome.settled) {
				// Slow network fallback: transition smoothly into M3 skeleton while download finishes
				const { updateDone } = runViewTransition(transitionType, () => {
					if (options.navigationType !== 'traverse') {
						const mainContent = document.getElementById('main-content');
						mainContent?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
					}
					heroController.previewHero({
						text: previewTitle,
						compact: previewKind !== 'home',
						interactive: previewKind === 'home',
						hidden: previewKind === 'post',
					});
					renderRouteSkeleton(appView, previewKind);
				});
				await updateDone;
				payload = await payloadPromise;
			} else {
				payload = raceOutcome.payload;
			}

			if (navId !== activeNavigationId) return;
			if (!payload) {
				window.location.assign(targetUrl.href);
				return;
			}

			const assetPromises: Promise<void>[] = [
				ensurePageAssets(payload.stylesheets, payload.moduleScripts),
			];
			if (payload.hasMath) {
				assetPromises.push(ensureKatexStylesheet());
			}
			await Promise.all(assetPromises);
			if (navId !== activeNavigationId) return;

			const { updateDone } = runViewTransition(transitionType, (usingViewTransition) => {
				dispatchSpaEvent('spa:before-swap', {
					from: fromUrl,
					to: targetUrl,
					navigationType: options.navigationType,
					nextPageId: payload.pageId,
				});

				appView.innerHTML = payload.viewHtml;
				activateViewInlineScripts(appView);
				appView.dataset.pageId = payload.pageId ?? '';
				appView.dataset.hasMath = payload.hasMath ? 'true' : 'false';
				document.body.dataset.pageId = payload.pageId ?? '';
				document.body.dataset.hasMath = payload.hasMath ? 'true' : 'false';

				const header = document.querySelector('header.site-header');
				header?.classList.toggle('transparent', payload.transparentHeader);

				syncHeadMetadata(payload);
				heroController.applyHeroState(payload.hero, payload.heroMetaHtml, usingViewTransition);

				dispatchSpaEvent('spa:after-swap', {
					from: fromUrl,
					to: targetUrl,
					navigationType: options.navigationType,
					pageId: payload.pageId,
				});

				// Run synchronous page enhancements (e.g. /tags/ pagination, TOC init) BEFORE the new View Transition snapshot is captured
				dispatchSpaEvent('spa:page-load', {
					url: targetUrl,
					pageId: payload.pageId,
					navigationType: options.navigationType,
				});
			});

			await updateDone;
			if (navId !== activeNavigationId) return;

			if (targetUrl.hash && payload.pageId !== 'tags-index' && payload.pageId !== 'post') {
				requestAnimationFrame(() => scrollToHashIfPresent(targetUrl.hash));
			}
		} catch (error) {
			if (navId !== activeNavigationId) return;
			if (error instanceof DOMException && error.name === 'AbortError') return;
			window.location.assign(targetUrl.href);
		}
	};

	document.addEventListener('click', (event) => {
		const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href]');
		if (!anchor) return;
		if (!shouldInterceptClick(event, anchor, currentUrl)) return;

		event.preventDefault();
		const targetUrl = new URL(anchor.href, currentUrl.href);
		void navigate(targetUrl, {
			navigationType: 'push',
			sourceElement: anchor,
		});
	});

	window.addEventListener('popstate', () => {
		const nextUrl = new URL(window.location.href);
		const nextKey = toRouteKey(nextUrl);

		// Hash-only history traversal (e.g. TOC anchor or /tags/#tag) should not reload the whole view
		if (nextKey === currentRouteKey) {
			currentUrl = nextUrl;
			return;
		}

		void navigate(nextUrl, {
			navigationType: 'traverse',
			sourceElement: null,
		});
	});
}
