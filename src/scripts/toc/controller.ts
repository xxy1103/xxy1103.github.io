import { createActiveHeadingTracker } from './active-heading';
import {
	createArticleScrollNavigator,
	type ScrollNavigationOptions,
	type ScrollNavigationResult,
} from './scroll-navigator';

export interface ArticleNavigationController {
	navigate(target: HTMLElement, options: ScrollNavigationOptions): Promise<ScrollNavigationResult>;
	cancel(): void;
	destroy(): void;
}

const WAVY_RING_CX = 28;
const WAVY_RING_CY = 28;
const WAVY_RING_RADIUS = 22;
const WAVY_RING_WAVES = 10;
const WAVY_RING_MAX_AMP = 2.1;

function buildWavyRingPath(progress: number, phase: number, reducedMotion: boolean): string {
	if (progress <= 0.005) return '';
	const clamped = Math.min(1, Math.max(0, progress));
	const endFade = clamped > 0.92 ? Math.max(0, (1 - clamped) / 0.08) : 1;
	const startFade = clamped < 0.05 ? clamped / 0.05 : 1;
	const amp = reducedMotion ? 0 : WAVY_RING_MAX_AMP * Math.min(endFade, startFade);
	const sweep = clamped * Math.PI * 2;
	const steps = Math.max(8, Math.ceil(clamped * 120));
	let d = '';
	for (let i = 0; i <= steps; i += 1) {
		const angle = -Math.PI / 2 + (i / steps) * sweep;
		const r = WAVY_RING_RADIUS + Math.sin(angle * WAVY_RING_WAVES - phase) * amp;
		const x = WAVY_RING_CX + r * Math.cos(angle);
		const y = WAVY_RING_CY + r * Math.sin(angle);
		d += i === 0 ? `M ${x.toFixed(2)} ${y.toFixed(2)}` : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
	}
	return d;
}

let cleanupCurrentController: (() => void) | null = null;

function decodeHash(hash: string) {
	if (!hash.startsWith('#') || hash.length < 2) return '';
	try {
		return decodeURIComponent(hash.slice(1));
	} catch {
		return hash.slice(1);
	}
}

function preferredBehavior(): ScrollNavigationOptions['behavior'] {
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

function padChapterNumber(num: number): string {
	return String(num).padStart(2, '0');
}

async function copyCurrentUrl(): Promise<boolean> {
	if (!navigator.clipboard?.writeText) return false;
	try {
		await navigator.clipboard.writeText(window.location.href);
		return true;
	} catch {
		return false;
	}
}

export function setupToc(): ArticleNavigationController | null {
	cleanupCurrentController?.();
	cleanupCurrentController = null;

	const tocRoot = document.getElementById('toc-root');
	const scroller = document.getElementById('main-content');
	const article = document.querySelector<HTMLElement>('article .prose');
	if (!tocRoot || !scroller || !article) return null;

	const headings = Array.from(
		article.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]'),
	);
	const tocLinks = Array.from(tocRoot.querySelectorAll<HTMLAnchorElement>('.toc-link'));
	if (headings.length === 0 || tocLinks.length === 0) return null;

	const abortController = new AbortController();
	const { signal } = abortController;
	const linksById = new Map<string, HTMLAnchorElement>();
	for (const link of tocLinks) {
		const id = decodeHash(link.hash);
		if (id) linksById.set(id, link);
	}

	const resolvedTocIdByHeadingId = new Map<string, string>();
	const headingStack: HTMLElement[] = [];
	for (const heading of headings) {
		const depth = Number.parseInt(heading.tagName.slice(1), 10);
		while (headingStack.length > 0) {
			const previousDepth = Number.parseInt(headingStack.at(-1)?.tagName.slice(1) ?? '0', 10);
			if (previousDepth < depth) break;
			headingStack.pop();
		}
		headingStack.push(heading);
		for (let index = headingStack.length - 1; index >= 0; index -= 1) {
			const candidateId = headingStack[index].id;
			if (linksById.has(candidateId)) {
				resolvedTocIdByHeadingId.set(heading.id, candidateId);
				break;
			}
		}
	}

	const dockRoot = document.querySelector<HTMLElement>('.sticky-toc-dock');
	const cornerWatermark = document.getElementById('toc-corner-watermark') as SVGSVGElement | null;
	const progressRing = document.getElementById('toc-progress-ring') as SVGPathElement | null;
	const progressPctEl = document.getElementById('toc-progress-pct');
	const chapterCounterEl = document.getElementById('toc-chapter-counter');
	const readingStatusEl = document.getElementById('toc-reading-status');
	const currentChapterEl = document.getElementById('toc-current-chapter');
	const backTopBtn = document.getElementById('toc-back-top') as HTMLButtonElement | null;
	const copyLinkBtn = document.getElementById('toc-copy-link') as HTMLButtonElement | null;
	const copyLabelEl = copyLinkBtn?.querySelector<HTMLElement>('.toc-copy-label') ?? null;

	const floatingDock = document.getElementById('post-floating-dock');
	const floatingScrim = document.getElementById('post-floating-scrim');
	const floatingToc = document.getElementById('post-floating-toc');
	const floatingTocToggle = document.getElementById('floating-toc-toggle') as HTMLButtonElement | null;
	const floatingTocPct = document.getElementById('floating-toc-pct');
	const floatingTocMeta = document.getElementById('floating-toc-meta');
	const floatingCopyBtn = document.getElementById('floating-copy-link') as HTMLButtonElement | null;
	const floatingCopyLabel = floatingCopyBtn?.querySelector<HTMLElement>('.floating-copy-label') ?? null;
	const floatingBackTopBtn = document.getElementById('floating-back-top') as HTMLButtonElement | null;
	const floatingChapterLinks = Array.from(
		document.querySelectorAll<HTMLAnchorElement>('[data-floating-chapter-index]'),
	);

	const topItems = Array.from(tocRoot.children).filter(
		(child): child is HTMLLIElement => child instanceof HTMLLIElement && child.classList.contains('toc-item'),
	);
	const rawReadingMinutes = Number.parseInt(dockRoot?.dataset.readingTime ?? '', 10);
	const totalReadingMinutes = Number.isFinite(rawReadingMinutes) && rawReadingMinutes > 0
		? rawReadingMinutes
		: 0;

	const header = document.querySelector<HTMLElement>('header');
	const isDesktopRail = () => window.innerWidth >= 1200;
	const updateHeaderHeight = () => {
		const height = isDesktopRail() ? 0 : (header?.getBoundingClientRect().height || 64);
		document.documentElement.style.setProperty('--header-height', `${Math.round(height)}px`);
	};
	const getBaseOffset = () => {
		const headerHeight = isDesktopRail() ? 0 : (header?.getBoundingClientRect().height || 64);
		const gap = Number.parseFloat(
			getComputedStyle(document.documentElement).getPropertyValue('--anchor-gap'),
		) || 16;
		return headerHeight + gap;
	};
	const getActivationOffset = () => Math.max(
		getBaseOffset(),
		Math.min(Math.round(scroller.clientHeight * 0.36), 360),
	);
	updateHeaderHeight();

	let navigationSequence = 0;
	let layoutFrame: number | null = null;
	let progressFrame: number | null = null;
	let waveDecayFrame: number | null = null;
	let initialFrame: number | null = null;
	let copyTimer: number | null = null;
	let lastProgress = 0;
	let lastScrollTop = scroller.scrollTop;
	let scrollDownAccum = 0;
	let scrollUpAccum = 0;
	let wavePhase = 0;
	let waveEnergy = 0;
	let floatingCopyTimer: number | null = null;
	let cleanedUp = false;

	const setFloatingDrawerOpen = (open: boolean) => {
		if (!floatingDock || !floatingToc || !floatingTocToggle) return;
		floatingDock.classList.toggle('is-drawer-open', open);
		floatingTocToggle.classList.toggle('is-active', open);
		floatingTocToggle.setAttribute('aria-expanded', String(open));
		floatingToc.setAttribute('aria-hidden', String(!open));
		if (open) {
			floatingDock.classList.remove('is-retracted');
			const activeLink = floatingToc.querySelector<HTMLElement>('.post-floating-toc-item.is-active');
			activeLink?.scrollIntoView({ block: 'nearest' });
		}
	};

	const renderWavyRing = (progress: number, reducedMotion: boolean) => {
		if (!progressRing) return;
		progressRing.setAttribute('d', buildWavyRingPath(progress, wavePhase, reducedMotion));
	};

	const tickWaveDecay = () => {
		waveDecayFrame = null;
		if (cleanedUp || waveEnergy <= 0.015) {
			waveEnergy = 0;
			return;
		}
		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (reducedMotion) {
			waveEnergy = 0;
			return;
		}
		wavePhase += 0.11 * waveEnergy;
		waveEnergy *= 0.91;
		renderWavyRing(lastProgress, false);
		waveDecayFrame = requestAnimationFrame(tickWaveDecay);
	};

	const updateProgressIndicator = () => {
		progressFrame = null;
		if (cleanedUp) return;

		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
		const progress = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll));
		const delta = Math.abs(progress - lastProgress);
		lastProgress = progress;
		const pct = Math.round(progress * 100);

		if (!reducedMotion && delta > 0.0004) {
			wavePhase += Math.min(0.28, delta * 14);
			waveEnergy = Math.min(1, waveEnergy + Math.min(0.6, delta * 18));
			if (waveDecayFrame === null) {
				waveDecayFrame = requestAnimationFrame(tickWaveDecay);
			}
		}

		renderWavyRing(progress, reducedMotion);
		if (cornerWatermark && !reducedMotion) {
			cornerWatermark.style.transform = `rotate(${(-progress * 90).toFixed(1)}deg)`;
		}
		if (progressPctEl) {
			progressPctEl.textContent = `${pct}%`;
		}
		if (floatingTocPct) {
			floatingTocPct.textContent = `${pct}%`;
		}
		if (floatingBackTopBtn) {
			floatingBackTopBtn.classList.toggle('is-hidden', scroller.scrollTop < 220);
		}
		if (floatingDock && !floatingDock.classList.contains('is-drawer-open')) {
			const currentTop = scroller.scrollTop;
			const scrollDelta = currentTop - lastScrollTop;
			lastScrollTop = currentTop;

			if (currentTop < 160 || progress >= 0.96) {
				scrollDownAccum = 0;
				scrollUpAccum = 0;
				floatingDock.classList.remove('is-retracted');
			} else if (scrollDelta > 0) {
				scrollDownAccum += scrollDelta;
				scrollUpAccum = 0;
				if (scrollDownAccum > 32) {
					floatingDock.classList.add('is-retracted');
				}
			} else if (scrollDelta < 0) {
				scrollUpAccum += -scrollDelta;
				scrollDownAccum = 0;
				if (scrollUpAccum > 14) {
					floatingDock.classList.remove('is-retracted');
				}
			}
		}
		if (readingStatusEl && totalReadingMinutes > 0) {
			if (progress >= 0.98) {
				readingStatusEl.textContent = `已读完 · 全文 ${totalReadingMinutes} 分钟`;
				if (floatingTocMeta) floatingTocMeta.textContent = `已读完 · ${topItems.length} 章节`;
			} else {
				const remainMinutes = Math.max(1, Math.round(totalReadingMinutes * (1 - progress)));
				readingStatusEl.textContent = `阅读进度 · 剩余约 ${remainMinutes} 分钟`;
				if (floatingTocMeta) floatingTocMeta.textContent = `剩余约 ${remainMinutes} 分钟 · ${topItems.length} 章节`;
			}
		}
	};

	const scheduleProgressUpdate = () => {
		if (cleanedUp || progressFrame !== null) return;
		progressFrame = requestAnimationFrame(updateProgressIndicator);
	};

	const syncActiveChapterDock = (_id: string, activeLink: HTMLAnchorElement | null) => {
		if (topItems.length === 0) return;
		let activeChapterIdx = 0;

		if (activeLink) {
			const matchedIdx = topItems.findIndex((item) => item.contains(activeLink));
			if (matchedIdx >= 0) {
				activeChapterIdx = matchedIdx;
			}
		}

		topItems.forEach((item, index) => {
			item.classList.toggle('is-active-chapter', index === activeChapterIdx);
			item.classList.toggle('passed', index < activeChapterIdx);
		});
		floatingChapterLinks.forEach((link, index) => {
			link.classList.toggle('is-active', index === activeChapterIdx);
		});

		const activeItem = topItems[activeChapterIdx];
		if (chapterCounterEl) {
			chapterCounterEl.textContent = `Chapter ${padChapterNumber(activeChapterIdx + 1)} / ${padChapterNumber(topItems.length)}`;
		}
		if (currentChapterEl && activeItem) {
			const chapterTitle =
				activeItem.dataset.chapterTitle ??
				activeItem.querySelector<HTMLElement>('.toc-text')?.textContent ??
				'';
			currentChapterEl.textContent = chapterTitle;
			currentChapterEl.title = chapterTitle;
		}
	};

	const navigator = createArticleScrollNavigator(scroller, getBaseOffset);
	const tracker = createActiveHeadingTracker({
		headings,
		linksById,
		resolveTocId: (id) => resolvedTocIdByHeadingId.get(id) ?? id,
		scroller,
		tocContainer: document.getElementById('toc'),
		getActivationOffset,
		onActiveChange: syncActiveChapterDock,
	});

	const scheduleLayoutRefresh = () => {
		if (cleanedUp || layoutFrame !== null) return;
		layoutFrame = requestAnimationFrame(() => {
			layoutFrame = null;
			tracker.refreshLayout();
			updateProgressIndicator();
		});
	};

	const controller: ArticleNavigationController = {
		async navigate(target, options) {
			if (cleanedUp) return 'interrupted';
			const sequence = ++navigationSequence;
			const activeId = tracker.resolveIdForTarget(target);
			if (activeId) tracker.lock(activeId);
			const result = await navigator.navigate(target, options);
			if (sequence === navigationSequence && result !== 'superseded') {
				tracker.unlock();
				tracker.refreshLayout();
				tracker.refreshActive();
				scheduleProgressUpdate();
			}
			return result;
		},
		cancel() {
			navigator.cancel('interrupted');
		},
		destroy() {
			cleanup();
		},
	};

	const navigateToId = (id: string, behavior: ScrollNavigationOptions['behavior']) => {
		const target = document.getElementById(id);
		if (target) void controller.navigate(target, { behavior });
	};

	tocRoot.addEventListener('click', (event) => {
		const link = (event.target as Element).closest<HTMLAnchorElement>('.toc-link');
		if (!link) return;
		const id = decodeHash(link.hash);
		if (!id) return;
		event.preventDefault();
		if (location.hash !== link.hash) history.replaceState({ ...history.state }, '', link.hash);
		navigateToId(id, preferredBehavior());
	}, { signal });

	backTopBtn?.addEventListener('click', () => {
		controller.cancel();
		scroller.scrollTo({ top: 0, behavior: preferredBehavior() });
	}, { signal });

	copyLinkBtn?.addEventListener('click', async () => {
		const copied = await copyCurrentUrl();
		if (!copied || cleanedUp) return;

		if (copyTimer !== null) window.clearTimeout(copyTimer);
		copyLinkBtn.classList.add('is-copied');
		if (copyLabelEl) copyLabelEl.textContent = '已复制 ✓';
		copyTimer = window.setTimeout(() => {
			copyTimer = null;
			if (cleanedUp) return;
			copyLinkBtn.classList.remove('is-copied');
			if (copyLabelEl) copyLabelEl.textContent = '复制链接';
		}, 1500);
	}, { signal });

	floatingTocToggle?.addEventListener('click', () => {
		const isOpen = floatingDock?.classList.contains('is-drawer-open') ?? false;
		setFloatingDrawerOpen(!isOpen);
	}, { signal });

	floatingScrim?.addEventListener('click', () => {
		setFloatingDrawerOpen(false);
	}, { signal });

	floatingToc?.addEventListener('click', (event) => {
		const link = (event.target as Element).closest<HTMLAnchorElement>('.post-floating-toc-item');
		if (!link) return;
		const id = decodeHash(link.hash);
		if (!id) return;
		event.preventDefault();
		setFloatingDrawerOpen(false);
		if (location.hash !== link.hash) history.replaceState({ ...history.state }, '', link.hash);
		navigateToId(id, preferredBehavior());
	}, { signal });

	floatingBackTopBtn?.addEventListener('click', () => {
		setFloatingDrawerOpen(false);
		controller.cancel();
		scroller.scrollTo({ top: 0, behavior: preferredBehavior() });
	}, { signal });

	floatingCopyBtn?.addEventListener('click', async () => {
		const copied = await copyCurrentUrl();
		if (!copied || cleanedUp) return;

		if (floatingCopyTimer !== null) window.clearTimeout(floatingCopyTimer);
		floatingCopyBtn.classList.add('is-copied');
		if (floatingCopyLabel) floatingCopyLabel.textContent = '已复制 ✓';
		floatingCopyTimer = window.setTimeout(() => {
			floatingCopyTimer = null;
			if (cleanedUp) return;
			floatingCopyBtn.classList.remove('is-copied');
			if (floatingCopyLabel) floatingCopyLabel.textContent = '复制';
		}, 1500);
	}, { signal });

	window.addEventListener('hashchange', () => {
		const id = decodeHash(location.hash);
		if (id) navigateToId(id, preferredBehavior());
	}, { signal });

	scroller.addEventListener('scroll', scheduleProgressUpdate, { passive: true, signal });

	const cancelOnUserInput = () => controller.cancel();
	scroller.addEventListener('wheel', cancelOnUserInput, { passive: true, signal });
	scroller.addEventListener('touchstart', cancelOnUserInput, { passive: true, signal });
	scroller.addEventListener('pointerdown', cancelOnUserInput, { passive: true, signal });
	window.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && floatingDock?.classList.contains('is-drawer-open')) {
			setFloatingDrawerOpen(false);
			return;
		}
		if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
			controller.cancel();
		}
	}, { signal });

	article.addEventListener('load', scheduleLayoutRefresh, { capture: true, signal });
	window.addEventListener('resize', () => {
		updateHeaderHeight();
		scheduleLayoutRefresh();
	}, { signal });
	const articleObserver = new ResizeObserver(scheduleLayoutRefresh);
	articleObserver.observe(article);
	const headerObserver = header ? new ResizeObserver(() => {
		updateHeaderHeight();
		scheduleLayoutRefresh();
	}) : null;
	headerObserver?.observe(header as HTMLElement);
	void document.fonts?.ready.then(scheduleLayoutRefresh).catch(() => {});

	// Sync initial chapter dock & reading progress right away
	syncActiveChapterDock('', null);
	updateProgressIndicator();

	initialFrame = requestAnimationFrame(() => {
		initialFrame = null;
		if (cleanedUp) return;
		const hasSearchLanding = new URLSearchParams(location.search).has('block');
		const initialId = hasSearchLanding ? '' : decodeHash(location.hash);
		if (initialId) navigateToId(initialId, 'instant');
		else tracker.refreshActive();
		updateProgressIndicator();
	});

	function cleanup() {
		if (cleanedUp) return;
		cleanedUp = true;
		navigationSequence += 1;
		abortController.abort();
		articleObserver.disconnect();
		headerObserver?.disconnect();
		if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
		if (progressFrame !== null) cancelAnimationFrame(progressFrame);
		if (waveDecayFrame !== null) cancelAnimationFrame(waveDecayFrame);
		if (initialFrame !== null) cancelAnimationFrame(initialFrame);
		if (copyTimer !== null) window.clearTimeout(copyTimer);
		if (floatingCopyTimer !== null) window.clearTimeout(floatingCopyTimer);
		navigator.destroy();
		tracker.destroy();
		if (cleanupCurrentController === cleanup) cleanupCurrentController = null;
	}

	document.addEventListener('spa:before-swap', cleanup, { once: true, signal });
	cleanupCurrentController = cleanup;
	return controller;
}
