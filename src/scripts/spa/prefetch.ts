import { getKatexStylesheetHref } from './assets';
import type { SpaPageCache } from './cache';
import { shouldInterceptClick } from './router';

const HOVER_PREFETCH_DELAY_MS = 60;
const IDLE_CORE_ROUTES = ['/blog/', '/tags/', '/about/'];

interface NetworkInformationLike {
	saveData?: boolean;
	effectiveType?: string;
}

function shouldSkipPrefetch(): boolean {
	const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
	if (!connection) return false;
	if (connection.saveData) return true;
	return connection.effectiveType === '2g' || connection.effectiveType === 'slow-2g';
}

function warmKatexStylesheet(): void {
	const href = getKatexStylesheetHref();
	if (!href) return;
	if (document.head.querySelector(`link[href="${href}"]`)) return;

	const link = document.createElement('link');
	link.rel = 'prefetch';
	link.as = 'style';
	link.href = href;
	document.head.appendChild(link);
}

export function setupPrefetch(cache: SpaPageCache): void {
	if (shouldSkipPrefetch()) return;

	let hoverTimer: number | null = null;
	let hoveredAnchor: HTMLAnchorElement | null = null;

	const tryPrefetchAnchor = (anchor: HTMLAnchorElement | null) => {
		if (!anchor || shouldSkipPrefetch()) return;
		const syntheticClick = {
			defaultPrevented: false,
			button: 0,
			metaKey: false,
			ctrlKey: false,
			shiftKey: false,
			altKey: false,
		};
		const currentUrl = new URL(window.location.href);
		if (!shouldInterceptClick(syntheticClick, anchor, currentUrl)) return;
		cache.prefetch(anchor.href);
	};

	const clearHoverTimer = () => {
		if (hoverTimer !== null) {
			window.clearTimeout(hoverTimer);
			hoverTimer = null;
		}
		hoveredAnchor = null;
	};

	document.addEventListener(
		'pointerenter',
		(event) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			const anchor = target.closest<HTMLAnchorElement>('a[href]');
			if (!anchor || anchor === hoveredAnchor) return;

			clearHoverTimer();
			hoveredAnchor = anchor;
			hoverTimer = window.setTimeout(() => {
				tryPrefetchAnchor(anchor);
				hoverTimer = null;
			}, HOVER_PREFETCH_DELAY_MS);
		},
		{ capture: true, passive: true },
	);

	document.addEventListener(
		'pointerleave',
		(event) => {
			if (!hoveredAnchor || !(event.target instanceof Element)) return;
			if (event.target.closest('a[href]') === hoveredAnchor) {
				clearHoverTimer();
			}
		},
		{ capture: true, passive: true },
	);

	document.addEventListener(
		'focusin',
		(event) => {
			if (!(event.target instanceof Element)) return;
			tryPrefetchAnchor(event.target.closest<HTMLAnchorElement>('a[href]'));
		},
		{ passive: true },
	);

	document.addEventListener(
		'pointerdown',
		(event) => {
			if (!(event.target instanceof Element)) return;
			clearHoverTimer();
			tryPrefetchAnchor(event.target.closest<HTMLAnchorElement>('a[href]'));
		},
		{ capture: true, passive: true },
	);

	const runIdleWarmup = () => {
		if (shouldSkipPrefetch()) return;
		warmKatexStylesheet();
		const origin = window.location.origin;
		for (const route of IDLE_CORE_ROUTES) {
			cache.prefetch(new URL(route, origin).href);
		}
	};

	const idleWindow = window as Window & {
		requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
	};
	if (typeof idleWindow.requestIdleCallback === 'function') {
		idleWindow.requestIdleCallback(runIdleWarmup, { timeout: 2200 });
	} else {
		window.setTimeout(runIdleWarmup, 900);
	}
}
