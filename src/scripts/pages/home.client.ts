import { setupParallax } from './parallax';

let cleanupHomeCountUp: (() => void) | null = null;

function setupCountUp() {
	cleanupHomeCountUp?.();
	cleanupHomeCountUp = null;

	const statValues = document.querySelectorAll('.stat-value');
	if (statValues.length === 0) return;

	const activeRafs = new Set<number>();
	let disposed = false;

	const countUpObserver = new IntersectionObserver(
		(entries) => {
			if (disposed) return;
			for (const entry of entries) {
				if (!entry.isIntersecting) continue;

				const target = entry.target as HTMLElement;
				const originalText = target.innerText;
				const match = originalText.match(/([\d.]+)(.*)/);
				if (!match) continue;

				const numberPart = Number.parseFloat(match[1]);
				const suffix = match[2];
				const isFloat = match[1].includes('.');

				const duration = 1500;
				const startTime = performance.now();

				const update = (currentTime: number) => {
					if (disposed || !target.isConnected) return;
					const elapsed = currentTime - startTime;
					const progress = Math.min(elapsed / duration, 1);
					const ease = 1 - Math.pow(1 - progress, 3);
					const current = numberPart * ease;
					const formatted = isFloat ? current.toFixed(2) : Math.floor(current).toString();
					target.innerText = formatted + suffix;

					if (progress < 1) {
						const id = requestAnimationFrame(update);
						activeRafs.add(id);
					} else {
						target.innerText = originalText;
					}
				};

				const id = requestAnimationFrame(update);
				activeRafs.add(id);
				countUpObserver.unobserve(target);
			}
		},
		{ threshold: 0.5 },
	);

	for (const el of statValues) countUpObserver.observe(el);

	const cleanup = () => {
		disposed = true;
		countUpObserver.disconnect();
		for (const id of activeRafs) cancelAnimationFrame(id);
		activeRafs.clear();
		if (cleanupHomeCountUp === cleanup) cleanupHomeCountUp = null;
	};

	document.addEventListener('spa:before-swap', cleanup, { once: true });
	cleanupHomeCountUp = cleanup;
}

export function initHomePage() {
	setupParallax({
		desktopRise: 100,
		coarsePointerRise: 48,
		startAtHeroBottom: true,
		revealTarget: true,
	});
	setupCountUp();
}

