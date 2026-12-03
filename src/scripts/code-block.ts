/*
 * Code block wrappers and line numbers are generated at build time via rehype-code-blocks.
 * This script only handles click-to-copy delegation.
 */

let cleanupCurrentCodeBlocks: (() => void) | null = null;

export function setupCodeBlocks() {
	cleanupCurrentCodeBlocks?.();
	cleanupCurrentCodeBlocks = null;

	const article = document.querySelector<HTMLElement>('article .prose');
	if (!article) return;

	const resetTimers = new Map<HTMLButtonElement, number>();
	const lifecycleController = new AbortController();

	const onClick = async (event: Event) => {
		const button = (event.target as Element | null)?.closest<HTMLButtonElement>('.code-copy-btn');
		if (!button || !article.contains(button)) return;
		const code = button.closest('.code-block-wrapper')?.querySelector('pre code');
		if (!code) return;

		try {
			await navigator.clipboard.writeText(code.textContent ?? '');
			button.classList.add('copied');
			const copyIcon = button.querySelector<HTMLElement>('.icon-copy');
			const checkIcon = button.querySelector<HTMLElement>('.icon-check');
			if (copyIcon) copyIcon.style.display = 'none';
			if (checkIcon) checkIcon.style.display = 'block';

			const previousTimer = resetTimers.get(button);
			if (previousTimer !== undefined) window.clearTimeout(previousTimer);
			const timer = window.setTimeout(() => {
				resetTimers.delete(button);
				button.classList.remove('copied');
				if (copyIcon) copyIcon.style.display = 'block';
				if (checkIcon) checkIcon.style.display = 'none';
			}, 2000);
			resetTimers.set(button, timer);
		} catch (error) {
			console.error('Failed to copy:', error);
		}
	};

	article.addEventListener('click', onClick, { signal: lifecycleController.signal });

	const cleanup = () => {
		lifecycleController.abort();
		for (const timer of resetTimers.values()) window.clearTimeout(timer);
		resetTimers.clear();
		if (cleanupCurrentCodeBlocks === cleanup) cleanupCurrentCodeBlocks = null;
	};
	document.addEventListener('astro:before-swap', cleanup, {
		once: true,
		signal: lifecycleController.signal,
	});
	cleanupCurrentCodeBlocks = cleanup;
}
