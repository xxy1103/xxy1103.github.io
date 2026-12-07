import type { SpaHeroMeta } from './cache';

export interface HeroPreviewOptions {
	text?: string;
	compact: boolean;
	interactive: boolean;
	hidden?: boolean;
}

function replayReveal(el: HTMLElement | null): void {
	if (!el) return;
	el.style.animation = 'none';
	void el.offsetWidth;
	el.style.animation = '';
}

class SpaHeroController {
	initInitialHero(): void {
		const heroEl = document.getElementById('app-hero');
		heroEl?.classList.remove('is-vt-swap');
	}

	previewHero(preview: HeroPreviewOptions): void {
		const heroEl = document.getElementById('app-hero');
		if (!heroEl) return;

		if (preview.hidden) {
			heroEl.hidden = true;
			return;
		}

		const variant: 'home' | 'compact' = preview.compact ? 'compact' : 'home';
		heroEl.hidden = false;
		heroEl.dataset.heroVariant = variant;
		heroEl.classList.toggle('m3-hero--home', variant === 'home');
		heroEl.classList.toggle('m3-hero--compact', variant === 'compact');

		const actionsEl = document.getElementById('app-hero-actions');
		if (actionsEl) {
			actionsEl.hidden = variant !== 'home';
		}

		if (preview.text) {
			const titleEl = document.getElementById('app-hero-title');
			const titleSpan = titleEl?.querySelector<HTMLElement>('.m3-reveal-text');
			if (titleEl) titleEl.setAttribute('data-text', preview.text);
			if (titleSpan) titleSpan.textContent = preview.text;

			const metaEl = document.getElementById('app-hero-meta');
			if (metaEl) metaEl.innerHTML = '';
		}
	}

	applyHeroState(
		hero: SpaHeroMeta | null,
		heroMetaHtml: string,
		usedViewTransition = false,
	): void {
		const heroEl = document.getElementById('app-hero');
		if (!heroEl) return;

		if (!hero) {
			heroEl.hidden = true;
			const metaEl = document.getElementById('app-hero-meta');
			if (metaEl) metaEl.innerHTML = '';
			return;
		}

		const variant: 'home' | 'compact' =
			hero.variant ?? (hero.compact ? 'compact' : 'home');
		const wasHidden = heroEl.hidden;

		heroEl.hidden = false;
		heroEl.dataset.heroVariant = variant;
		heroEl.classList.toggle('m3-hero--home', variant === 'home');
		heroEl.classList.toggle('m3-hero--compact', variant === 'compact');
		heroEl.classList.toggle('is-vt-swap', usedViewTransition);

		const eyebrowWrap = document.getElementById('app-hero-eyebrow-wrap');
		const eyebrowText = heroEl.querySelector<HTMLElement>('.m3-hero-eyebrow-text');
		const nextEyebrow = hero.eyebrow ?? '';
		if (eyebrowWrap) eyebrowWrap.hidden = !nextEyebrow;
		if (eyebrowText) eyebrowText.textContent = nextEyebrow;

		const titleEl = document.getElementById('app-hero-title');
		const titleSpan = titleEl?.querySelector<HTMLElement>('.m3-reveal-text') ?? null;
		const titleChanged = titleEl?.getAttribute('data-text') !== hero.text;
		if (titleEl) titleEl.setAttribute('data-text', hero.text);
		if (titleSpan) {
			titleSpan.textContent = hero.text;
			if (!usedViewTransition && (titleChanged || wasHidden)) {
				replayReveal(titleSpan);
			}
		}

		const subtitleEl = document.getElementById('app-hero-subtitle');
		const subtitleSpan = subtitleEl?.querySelector<HTMLElement>('.m3-reveal-text') ?? null;
		const nextSubtitle = hero.subtitle ?? '';
		if (subtitleEl) {
			subtitleEl.hidden = !nextSubtitle;
			if (subtitleSpan) {
				const subtitleChanged = subtitleSpan.textContent !== nextSubtitle;
				subtitleSpan.textContent = nextSubtitle;
				if (!usedViewTransition && nextSubtitle && (subtitleChanged || wasHidden)) {
					replayReveal(subtitleSpan);
				}
			}
		}

		const actionsEl = document.getElementById('app-hero-actions');
		if (actionsEl) {
			actionsEl.hidden = variant !== 'home';
		}

		const metaEl = document.getElementById('app-hero-meta');
		if (metaEl && metaEl.innerHTML !== heroMetaHtml) {
			metaEl.innerHTML = heroMetaHtml;
		}
	}
}

export const heroController = new SpaHeroController();
