import type { SpaHeroMeta } from './cache';

export interface HeroPreviewOptions {
	text?: string;
	compact: boolean;
	interactive: boolean;
}

class SpaHeroController {
	private typeTimer: number | null = null;
	private currentSubtitle = '';

	initInitialHero(): void {
		this.currentSubtitle = document.getElementById('app-hero-subtitle')?.textContent ?? '';
		this.startTypewriterForCurrentTitle();
	}

	previewHero(preview: HeroPreviewOptions): void {
		const heroEl = document.getElementById('app-hero');
		if (!heroEl) return;

		this.cancelTypewriter();
		heroEl.classList.toggle('hero-compact', preview.compact);
		heroEl.classList.toggle('hero-interactive', preview.interactive);

		const scrollEl = document.getElementById('app-hero-scroll');
		if (scrollEl) {
			scrollEl.hidden = preview.compact;
		}

		if (preview.text) {
			const titleEl = document.getElementById('app-hero-title');
			if (titleEl) {
				this.startTypewriter(titleEl, preview.text);
			}
			const metaEl = document.getElementById('app-hero-meta');
			if (metaEl) metaEl.innerHTML = '';
		}
	}

	applyHeroState(hero: SpaHeroMeta | null, heroMetaHtml: string): void {
		const heroEl = document.getElementById('app-hero');
		if (!heroEl || !hero) return;

		this.cancelTypewriter();
		heroEl.classList.toggle('hero-compact', hero.compact);
		heroEl.classList.toggle('hero-interactive', hero.interactive);

		const scrollEl = document.getElementById('app-hero-scroll');
		if (scrollEl) {
			scrollEl.hidden = hero.compact;
		}

		// Only update background-image if a page explicitly defines a different Hero asset.
		if (hero.backgroundImage && heroEl.dataset.heroBg !== hero.backgroundImage) {
			const bgEl = heroEl.querySelector<HTMLElement>('.hero-bg');
			if (bgEl) {
				bgEl.style.backgroundImage = `url('${hero.backgroundImage}')`;
			}
			heroEl.dataset.heroBg = hero.backgroundImage;
		}

		const titleEl = document.getElementById('app-hero-title');
		if (titleEl) {
			this.startTypewriter(titleEl, hero.text);
		}

		const subtitleEl = document.getElementById('app-hero-subtitle');
		if (subtitleEl) {
			const nextSubtitle = hero.subtitle ?? '';
			subtitleEl.hidden = !nextSubtitle;
			if (nextSubtitle !== this.currentSubtitle) {
				subtitleEl.textContent = nextSubtitle;
				this.currentSubtitle = nextSubtitle;
				if (nextSubtitle) {
					subtitleEl.style.animation = 'none';
					void subtitleEl.offsetWidth;
					subtitleEl.style.animation = '';
				}
			}
		}

		const metaEl = document.getElementById('app-hero-meta');
		if (metaEl && metaEl.innerHTML !== heroMetaHtml) {
			metaEl.innerHTML = heroMetaHtml;
		}
	}

	startTypewriterForCurrentTitle(): void {
		const titleEl = document.getElementById('app-hero-title');
		if (!titleEl) return;
		const fullText = titleEl.getAttribute('data-text') ?? '';
		if (!fullText) return;
		this.startTypewriter(titleEl, fullText);
	}

	cancelTypewriter(): void {
		if (this.typeTimer !== null) {
			window.clearTimeout(this.typeTimer);
			this.typeTimer = null;
		}
	}

	private startTypewriter(titleEl: HTMLElement, fullText: string): void {
		this.cancelTypewriter();
		titleEl.setAttribute('data-text', fullText);

		const typedTextSpan = titleEl.querySelector<HTMLElement>('.typed-text');
		if (!typedTextSpan) return;

		if (
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches
		) {
			typedTextSpan.textContent = fullText;
			return;
		}

		typedTextSpan.textContent = '';
		let index = 0;

		const typeNext = () => {
			if (!titleEl.isConnected) {
				this.typeTimer = null;
				return;
			}
			if (index < fullText.length) {
				typedTextSpan.textContent += fullText.charAt(index);
				index += 1;
				const randomSpeed = Math.floor(Math.random() * 100) + 50;
				this.typeTimer = window.setTimeout(typeNext, randomSpeed);
			} else {
				this.typeTimer = null;
			}
		};

		this.typeTimer = window.setTimeout(typeNext, 300);
	}
}

export const heroController = new SpaHeroController();
