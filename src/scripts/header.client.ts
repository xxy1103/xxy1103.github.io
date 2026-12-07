import type { SpaEventMap } from './spa/events';

const MOBILE_BREAKPOINT = 900;
const DOT_SIZE = 4;
const INDICATOR_DURATION_MS = 700;

let headerController: AbortController | null = null;
let navResizeObserver: ResizeObserver | null = null;
let activeAnimation: number | null = null;
let pendingRecalc = false;
let boundMainContent: HTMLElement | null = null;
let activeNavTargetPathname: string | null = null;

function isMobileViewport(): boolean {
	return window.innerWidth <= MOBILE_BREAKPOINT;
}

function normalizePathname(rawPathname: string): string {
	return rawPathname.replace(/\/$/, '') || '/';
}

function getNormalizedPathname(): string {
	return normalizePathname(window.location.pathname);
}

function sampleCurve(p1: number, p2: number, t: number): number {
	return ((1 - 3 * p2 + 3 * p1) * t + (3 * p2 - 6 * p1)) * t * t + 3 * p1 * t;
}

function sampleCurveDerivative(p1: number, p2: number, t: number): number {
	return 3 * (1 - 3 * p2 + 3 * p1) * t * t + 2 * (3 * p2 - 6 * p1) * t + 3 * p1;
}

function cubicBezier(p1x: number, p1y: number, p2x: number, p2y: number, t: number): number {
	let guessT = t;
	for (let i = 0; i < 8; i++) {
		const x = sampleCurve(p1x, p2x, guessT) - t;
		if (Math.abs(x) < 1e-6) break;
		const dx = sampleCurveDerivative(p1x, p2x, guessT);
		if (Math.abs(dx) < 1e-6) break;
		guessT -= x / dx;
	}
	return sampleCurve(p1y, p2y, guessT);
}

function easeEmphasizedDecel(t: number): number {
	return cubicBezier(0.05, 0.7, 0.1, 1.0, t);
}

function easeEmphasizedAccel(t: number): number {
	return cubicBezier(0.3, 0.0, 0.8, 0.15, t);
}

function easeSpringSettle(t: number): number {
	return 1 - Math.exp(-6 * t) * Math.cos(4 * Math.PI * t);
}

function getIndicatorEdges(el: HTMLElement, containerRect: DOMRect) {
	const rect = el.getBoundingClientRect();
	const center = rect.left + rect.width / 2 - containerRect.left;
	return { left: center - DOT_SIZE / 2, right: center + DOT_SIZE / 2 };
}

function snapIndicator(indicator: HTMLElement, left: number) {
	indicator.style.left = `${left}px`;
	indicator.style.width = `${DOT_SIZE}px`;
	indicator.style.borderRadius = `${DOT_SIZE}px`;
}

function animateIndicator(
	indicator: HTMLElement,
	fromLeft: number,
	fromRight: number,
	toLeft: number,
	toRight: number,
	movingRight: boolean,
) {
	if (activeAnimation !== null) cancelAnimationFrame(activeAnimation);

	const startTime = performance.now();
	const finalLeft = (toLeft + toRight) / 2 - DOT_SIZE / 2;
	const finalRight = finalLeft + DOT_SIZE;
	const expandedLeft = movingRight
		? fromLeft + (toLeft - fromLeft) * easeEmphasizedAccel(1)
		: fromLeft + (toLeft - fromLeft) * easeEmphasizedDecel(1);
	const expandedRight = movingRight
		? fromRight + (toRight - fromRight) * easeEmphasizedDecel(1)
		: fromRight + (toRight - fromRight) * easeEmphasizedAccel(1);

	const tick = (now: number) => {
		const rawT = Math.min((now - startTime) / INDICATOR_DURATION_MS, 1);
		let currentLeft: number;
		let currentRight: number;
		let radius: number;

		if (rawT < 0.55) {
			const phaseT = rawT / 0.55;
			const leadingProgress = easeEmphasizedDecel(phaseT);
			const trailingProgress = easeEmphasizedAccel(phaseT);

			if (movingRight) {
				currentRight = fromRight + (toRight - fromRight) * leadingProgress;
				currentLeft = fromLeft + (toLeft - fromLeft) * trailingProgress;
			} else {
				currentLeft = fromLeft + (toLeft - fromLeft) * leadingProgress;
				currentRight = fromRight + (toRight - fromRight) * trailingProgress;
			}

			const width = currentRight - currentLeft;
			const maxWidth = movingRight ? Math.abs(toRight - fromLeft) : Math.abs(fromRight - toLeft);
			const stretch = Math.min(width / DOT_SIZE, maxWidth / DOT_SIZE);
			radius = Math.max(2, DOT_SIZE / 2 / Math.pow(stretch, 0.3));
		} else {
			const phaseT = (rawT - 0.55) / 0.45;
			const springT = easeSpringSettle(phaseT);
			currentLeft = expandedLeft + (finalLeft - expandedLeft) * springT;
			currentRight = expandedRight + (finalRight - expandedRight) * springT;
			radius = 2 + (DOT_SIZE / 2 - 2) * springT;
		}

		indicator.style.left = `${currentLeft}px`;
		indicator.style.width = `${Math.max(currentRight - currentLeft, 2)}px`;
		indicator.style.borderRadius = `${radius}px`;

		if (rawT < 1) {
			activeAnimation = requestAnimationFrame(tick);
			return;
		}

		snapIndicator(indicator, finalLeft);
		activeAnimation = null;
		if (pendingRecalc) {
			pendingRecalc = false;
			requestAnimationFrame(() => syncHeaderState(false));
		}
	};

	activeAnimation = requestAnimationFrame(tick);
}

function syncHeaderState(allowAnimate = true, targetPathname?: string) {
	const header = document.querySelector('header');
	if (!header) return;

	const pathname = targetPathname ? normalizePathname(targetPathname) : getNormalizedPathname();
	const desktopLinks = document.querySelectorAll<HTMLAnchorElement>('.internal-links a');
	const mobileLinks = document.querySelectorAll<HTMLAnchorElement>('.mobile-nav-link');

	const syncLinks = (links: NodeListOf<HTMLAnchorElement>) => {
		let previous: HTMLAnchorElement | null = null;
		let current: HTMLAnchorElement | null = null;
		links.forEach((link) => {
			const href = link.getAttribute('href') || '';
			const isActive = href === '/'
				? pathname === '/'
				: pathname === href || pathname.startsWith(`${href}/`);
			if (link.classList.contains('active') && !isActive) previous = link;
			if (isActive) current = link;
			link.classList.toggle('active', isActive);
		});
		return { previous, current };
	};

	const { previous, current } = syncLinks(desktopLinks);
	syncLinks(mobileLinks);

	const indicator = document.getElementById('nav-indicator');
	if (!indicator || desktopLinks.length === 0 || window.innerWidth >= 1200 || isMobileViewport() || !current || !indicator.parentElement) {
		if (indicator) indicator.style.opacity = '0';
		return;
	}

	indicator.style.opacity = '1';
	const containerRect = indicator.parentElement.getBoundingClientRect();
	const targetEdges = getIndicatorEdges(current, containerRect);
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	if (allowAnimate && !reducedMotion && previous && previous !== current) {
		const oldEdges = getIndicatorEdges(previous, containerRect);
		pendingRecalc = false;
		animateIndicator(
			indicator,
			oldEdges.left,
			oldEdges.right,
			targetEdges.left,
			targetEdges.right,
			targetEdges.left > oldEdges.left,
		);
	} else if (activeAnimation !== null) {
		pendingRecalc = true;
	} else {
		pendingRecalc = false;
		snapIndicator(indicator, targetEdges.left);
	}
}

function bindStickyHeader(header: HTMLElement, mainContent: HTMLElement | null, signal: AbortSignal) {
	if (!header.classList.contains('transparent') || !mainContent) return;
	const onScroll = () => {
		header.classList.toggle('scrolled', mainContent.scrollTop > 50);
	};
	onScroll();
	mainContent.addEventListener('scroll', onScroll, { passive: true, signal });
	document.addEventListener('spa:before-swap', () => {
		header.classList.remove('scrolled');
	}, { signal });
	document.addEventListener('spa:after-swap', onScroll, { signal });
	document.addEventListener('spa:page-load', onScroll, { signal });
}

function bindThemeToggle(signal: AbortSignal) {
	const toggle = document.getElementById('theme-toggle');
	if (!toggle) return;

	const syncAriaLabel = (theme: string) => {
		toggle.setAttribute('aria-label', theme === 'dark' ? '切换浅色模式' : '切换深色模式');
	};
	syncAriaLabel(document.documentElement.getAttribute('data-theme') || 'light');

	let transitionToken = 0;

	toggle.addEventListener('click', (event: MouseEvent) => {
		const html = document.documentElement;
		const applyTheme = () => {
			const current = html.getAttribute('data-theme') || 'light';
			const next = current === 'dark' ? 'light' : 'dark';
			html.setAttribute('data-theme', next);
			localStorage.setItem('theme', next);
			syncAriaLabel(next);
		};

		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const startViewTransition = (document as Document & {
			startViewTransition?: (updateCallback: () => void) => {
				ready: Promise<void>;
				finished: Promise<void>;
			};
		}).startViewTransition?.bind(document);

		if (!startViewTransition || reducedMotion) {
			applyTheme();
			return;
		}

		const rect = toggle.getBoundingClientRect();
		const fallbackX = rect.left + rect.width / 2;
		const fallbackY = rect.top + rect.height / 2;
		const hasPointerCoords = event.clientX > 0 || event.clientY > 0;
		const x = hasPointerCoords ? event.clientX : fallbackX;
		const y = hasPointerCoords ? event.clientY : fallbackY;
		const endRadius = Math.hypot(
			Math.max(x, window.innerWidth - x),
			Math.max(y, window.innerHeight - y),
		);

		transitionToken += 1;
		const token = transitionToken;
		html.setAttribute('data-theme-transition', 'true');

		try {
			const transition = startViewTransition(applyTheme);
			void transition.ready.then(() => {
				if (token !== transitionToken) return;
				document.documentElement.animate(
					{
						clipPath: [
							`circle(0px at ${x}px ${y}px)`,
							`circle(${endRadius}px at ${x}px ${y}px)`,
						],
					},
					{
						duration: 520,
						easing: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
						pseudoElement: '::view-transition-new(root)',
					},
				);
			}, () => {});
			void transition.finished.finally(() => {
				if (token === transitionToken) {
					html.removeAttribute('data-theme-transition');
				}
			});
		} catch {
			if (token === transitionToken) {
				html.removeAttribute('data-theme-transition');
			}
			applyTheme();
		}
	}, { signal });
}

function bindMobileMenu(header: HTMLElement, signal: AbortSignal) {
	const menuBtn = document.getElementById('mobile-menu-btn') as HTMLButtonElement | null;
	const overlay = document.getElementById('mobile-nav-overlay');
	const drawer = document.getElementById('mobile-nav-drawer');
	if (!menuBtn || !overlay || !drawer) return;

	const setOpen = (open: boolean) => {
		const nextOpen = open && isMobileViewport();
		header.classList.toggle('mobile-menu-open', nextOpen);
		document.body.classList.toggle('mobile-menu-open', nextOpen);
		menuBtn.setAttribute('aria-expanded', String(nextOpen));
		overlay.setAttribute('aria-hidden', String(!nextOpen));
		drawer.setAttribute('aria-hidden', String(!nextOpen));
	};

	menuBtn.addEventListener('click', () => setOpen(!header.classList.contains('mobile-menu-open')), { signal });
	overlay.addEventListener('click', () => setOpen(false), { signal });
	window.addEventListener('resize', () => {
		if (!isMobileViewport()) setOpen(false);
	}, { signal });
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') setOpen(false);
	}, { signal });
	document.querySelectorAll<HTMLAnchorElement>('.mobile-nav-link').forEach((link) => {
		link.addEventListener('click', () => {
			header.classList.add('mobile-menu-instant');
			setOpen(false);
		}, { signal });
	});
	document.addEventListener('spa:before-navigate', ((event: SpaEventMap['spa:before-navigate']) => {
		if (header.classList.contains('mobile-menu-open')) {
			header.classList.add('mobile-menu-instant');
			setOpen(false);
		}
		activeNavTargetPathname = normalizePathname(event.detail.to.pathname);
		syncHeaderState(true, activeNavTargetPathname);
	}) as EventListener, { signal });
	document.addEventListener('spa:after-swap', () => {
		requestAnimationFrame(() => header.classList.remove('mobile-menu-instant'));
	}, { signal });
	document.addEventListener('spa:page-load', () => {
		activeNavTargetPathname = null;
		syncHeaderState(false);
	}, { signal });

	setOpen(false);
	requestAnimationFrame(() => header.classList.remove('mobile-menu-instant'));
}

export function setupHeader() {
	const header = document.querySelector('header');
	if (!header) return;

	const mainContent = document.getElementById('main-content');
	if (mainContent === boundMainContent && headerController) {
		syncHeaderState(false, activeNavTargetPathname ?? undefined);
		return;
	}

	headerController?.abort();
	headerController = new AbortController();
	const { signal } = headerController;
	boundMainContent = mainContent;

	bindThemeToggle(signal);
	bindMobileMenu(header, signal);
	bindStickyHeader(header, mainContent, signal);
	syncHeaderState(false);

	const reposition = () => requestAnimationFrame(() => syncHeaderState(false, activeNavTargetPathname ?? undefined));
	window.addEventListener('resize', reposition, { signal });

	if ('fonts' in document) {
		void document.fonts.ready.then(() => {
			if (!signal.aborted) reposition();
		});
	}

	navResizeObserver?.disconnect();
	navResizeObserver = null;
	const linksContainer = document.querySelector('.internal-links');
	if (linksContainer && 'ResizeObserver' in window) {
		navResizeObserver = new ResizeObserver(reposition);
		navResizeObserver.observe(linksContainer);
	}
}
