const M3_RIPPLE_SELECTOR = [
	'.search-btn',
	'.theme-toggle-btn',
	'.mobile-menu-btn',
	'.nav-pill',
	'.tag-pill',
	'.page-btn',
	'.blog-link',
	'.back-link',
	'.post-nav-btn',
	'.action-pill',
	'.topic-chip',
	'.snapshot-link',
	'.home-post-item',
	'.blog-post-item',
	'.tag-post-item',
	'.stat-item',
].join(', ');

let initialized = false;

export function setupM3Ripple() {
	if (initialized || typeof document === 'undefined') return;
	initialized = true;

	document.addEventListener(
		'pointerdown',
		(event) => {
			if (event.pointerType === 'mouse' && event.button !== 0) return;
			if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

			const origin = event.target as Element | null;
			const host = origin?.closest<HTMLElement>(M3_RIPPLE_SELECTOR);
			if (!host || host.hasAttribute('disabled') || host.classList.contains('disabled')) return;

			const rect = host.getBoundingClientRect();
			if (rect.width === 0 || rect.height === 0) return;

			const size = Math.max(rect.width, rect.height) * 2.2;
			const x = event.clientX ? event.clientX - rect.left : rect.width / 2;
			const y = event.clientY ? event.clientY - rect.top : rect.height / 2;

			const wave = document.createElement('span');
			wave.className = 'm3-ripple-wave';
			wave.style.width = `${size}px`;
			wave.style.height = `${size}px`;
			wave.style.left = `${x - size / 2}px`;
			wave.style.top = `${y - size / 2}px`;
			wave.setAttribute('aria-hidden', 'true');

			const removeWave = () => wave.remove();
			wave.addEventListener('animationend', removeWave, { once: true });
			window.setTimeout(removeWave, 650);

			host.appendChild(wave);
		},
		{ passive: true },
	);
}
