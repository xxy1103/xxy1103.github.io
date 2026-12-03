const DESKTOP_RAIL_BREAKPOINT = 1200;
const MOBILE_BREAKPOINT = 900;
const RAIL_PILL_HEIGHT = 32;
const RAIL_INDICATOR_DURATION_MS = 460;

let headerController: AbortController | null = null;
let navResizeObserver: ResizeObserver | null = null;
let activeAnimation: number | null = null;
let pendingRecalc = false;
let boundMainContent: HTMLElement | null = null;
let boundPathname = '';

function isDesktopRailViewport(): boolean {
	return window.innerWidth >= DESKTOP_RAIL_BREAKPOINT;
}

function isMobileViewport(): boolean {
	return window.innerWidth <= MOBILE_BREAKPOINT;
}

function getNormalizedPathname(): string {
	return window.location.pathname.replace(/\/$/, '') || '/';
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

function getRailPillEdges(el: HTMLElement, containerRect: DOMRect) {
	const pill = el.querySelector<HTMLElement>('.nav-pill') ?? el;
	const rect = pill.getBoundingClientRect();
	const top = rect.top - containerRect.top;
	const height = rect.height || RAIL_PILL_HEIGHT;
	return { top, bottom: top + height, height };
}

function snapRailIndicator(indicator: HTMLElement, top: number, height: number) {
	indicator.style.top = `${top}px`;
	indicator.style.height = `${height}px`;
}

function animateRailIndicator(
	indicator: HTMLElement,
	fromTop: number,
	fromBottom: number,
	toTop: number,
	toBottom: number,
	movingDown: boolean,
) {
	if (activeAnimation !== null) cancelAnimationFrame(activeAnimation);

	const startTime = performance.now();
	const finalTop = toTop;
	const finalBottom = toBottom;
	const finalHeight = Math.max(finalBottom - finalTop, RAIL_PILL_HEIGHT);
	const expandedTop = movingDown
		? fromTop + (toTop - fromTop) * easeEmphasizedAccel(1)
		: fromTop + (toTop - fromTop) * easeEmphasizedDecel(1);
	const expandedBottom = movingDown
		? fromBottom + (toBottom - fromBottom) * easeEmphasizedDecel(1)
		: fromBottom + (toBottom - fromBottom) * easeEmphasizedAccel(1);

	const tick = (now: number) => {
		const rawT = Math.min((now - startTime) / RAIL_INDICATOR_DURATION_MS, 1);
		let currentTop: number;
		let currentBottom: number;

		if (rawT < 0.55) {
			const phaseT = rawT / 0.55;
			const leadingProgress = easeEmphasizedDecel(phaseT);
			const trailingProgress = easeEmphasizedAccel(phaseT);

			if (movingDown) {
				currentBottom = fromBottom + (toBottom - fromBottom) * leadingProgress;
				currentTop = fromTop + (toTop - fromTop) * trailingProgress;
			} else {
				currentTop = fromTop + (toTop - fromTop) * leadingProgress;
				currentBottom = fromBottom + (toBottom - fromBottom) * trailingProgress;
			}
		} else {
			const phaseT = (rawT - 0.55) / 0.45;
			const springT = easeSpringSettle(phaseT);
			currentTop = expandedTop + (finalTop - expandedTop) * springT;
			currentBottom = expandedBottom + (finalBottom - expandedBottom) * springT;
		}

		indicator.style.top = `${currentTop}px`;
		indicator.style.height = `${Math.max(currentBottom - currentTop, RAIL_PILL_HEIGHT)}px`;

		if (rawT < 1) {
			activeAnimation = requestAnimationFrame(tick);
			return;
		}

		snapRailIndicator(indicator, finalTop, finalHeight);
		activeAnimation = null;
		if (pendingRecalc) {
			pendingRecalc = false;
			requestAnimationFrame(() => syncHeaderState(false));
		}
	};

	activeAnimation = requestAnimationFrame(tick);
}

function syncHeaderState(allowAnimate = true) {
	const header = document.querySelector('header');
	if (!header) return;

	const pathname = getNormalizedPathname();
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
	const linksContainer = indicator?.parentElement ?? document.querySelector<HTMLElement>('.internal-links');
	if (!indicator || !linksContainer || desktopLinks.length === 0 || !isDesktopRailViewport() || !current) {
		linksContainer?.classList.remove('has-rail-indicator');
		if (activeAnimation !== null) {
			cancelAnimationFrame(activeAnimation);
			activeAnimation = null;
		}
		if (indicator) indicator.style.opacity = '0';
		return;
	}

	linksContainer.classList.add('has-rail-indicator');
	indicator.style.left = '';
	indicator.style.width = '';
	indicator.style.borderRadius = '';
	indicator.style.opacity = '1';

	const containerRect = linksContainer.getBoundingClientRect();
	const targetEdges = getRailPillEdges(current, containerRect);
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	if (allowAnimate && !reducedMotion && previous && previous !== current) {
		const oldEdges = getRailPillEdges(previous, containerRect);
		pendingRecalc = false;
		animateRailIndicator(
			indicator,
			oldEdges.top,
			oldEdges.bottom,
			targetEdges.top,
			targetEdges.bottom,
			targetEdges.top > oldEdges.top,
		);
	} else if (activeAnimation !== null) {
		pendingRecalc = true;
	} else {
		pendingRecalc = false;
		snapRailIndicator(indicator, targetEdges.top, targetEdges.height);
	}
}

function bindStickyHeader(header: HTMLElement, mainContent: HTMLElement | null, signal: AbortSignal) {
	if (!header.classList.contains('transparent') || !mainContent) return;
	const onScroll = () => {
		header.classList.toggle('scrolled', mainContent.scrollTop > 50);
	};
	onScroll();
	mainContent.addEventListener('scroll', onScroll, { passive: true, signal });
	document.addEventListener('astro:before-swap', () => {
		header.classList.remove('scrolled');
	}, { signal });
}

function bindThemeToggle(signal: AbortSignal) {
	const toggle = document.getElementById('theme-toggle');
	if (!toggle) return;

	toggle.addEventListener('click', () => {
		const html = document.documentElement;
		const applyTheme = () => {
			const current = html.getAttribute('data-theme') || 'light';
			const next = current === 'dark' ? 'light' : 'dark';
			html.setAttribute('data-theme', next);
			localStorage.setItem('theme', next);
		};

		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const startViewTransition = (document as Document & {
			startViewTransition?: (updateCallback: () => void) => { finished: Promise<void> };
		}).startViewTransition?.bind(document);

		if (!startViewTransition || reducedMotion) {
			applyTheme();
			return;
		}

		html.setAttribute('data-theme-transition', 'true');
		try {
			const transition = startViewTransition(applyTheme);
			void transition.finished.finally(() => {
				html.removeAttribute('data-theme-transition');
			});
		} catch {
			html.removeAttribute('data-theme-transition');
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
	document.addEventListener('astro:before-preparation', () => {
		if (header.classList.contains('mobile-menu-open')) {
			header.classList.add('mobile-menu-instant');
			setOpen(false);
		}
	}, { signal });
	document.addEventListener('astro:after-swap', () => {
		requestAnimationFrame(() => header.classList.remove('mobile-menu-instant'));
	}, { signal });

	setOpen(false);
	requestAnimationFrame(() => header.classList.remove('mobile-menu-instant'));
}

function setupHeader() {
	const header = document.querySelector('header');
	if (!header) return;

	const mainContent = document.getElementById('main-content');
	const pathname = getNormalizedPathname();
	if (mainContent === boundMainContent && pathname === boundPathname && headerController) {
		return;
	}

	headerController?.abort();
	headerController = new AbortController();
	const { signal } = headerController;
	boundMainContent = mainContent;
	boundPathname = pathname;

	bindThemeToggle(signal);
	bindMobileMenu(header, signal);
	bindStickyHeader(header, mainContent, signal);
	syncHeaderState(true);

	const reposition = () => requestAnimationFrame(() => syncHeaderState(false));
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

document.addEventListener('astro:page-load', setupHeader);
setupHeader();
