/*
 * Lightbox Logic
 * Handles image preview, wheel/button/double-click zooming, drag panning, and scroll lock.
 */

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
const ZOOM_STEP = 0.25;

export function setupLightbox() {
	const runtimeDoc = document as Document & {
		__lightboxCleanup?: () => void;
	};
	if (runtimeDoc.__lightboxCleanup) {
		runtimeDoc.__lightboxCleanup();
		runtimeDoc.__lightboxCleanup = undefined;
	}

	const lightbox = document.getElementById('lightbox');
	if (!lightbox) return;

	const lightboxImg = lightbox.querySelector<HTMLImageElement>('.lightbox-image');
	const stage = lightbox.querySelector<HTMLElement>('.lightbox-stage');
	const closeBtn = lightbox.querySelector<HTMLButtonElement>('.lightbox-close');
	const captionEl = lightbox.querySelector<HTMLElement>('.lightbox-caption');
	const zoomLevelEl = lightbox.querySelector<HTMLElement>('.lightbox-zoom-level');
	const zoomOutBtn = lightbox.querySelector<HTMLButtonElement>('[data-lightbox-action="zoom-out"]');
	const zoomInBtn = lightbox.querySelector<HTMLButtonElement>('[data-lightbox-action="zoom-in"]');
	const resetBtn = lightbox.querySelector<HTMLButtonElement>('[data-lightbox-action="reset"]');

	if (!lightboxImg || !stage || !closeBtn) return;

	const ENTER_TRANSITION = 'transform 380ms cubic-bezier(0.05, 0.7, 0.1, 1)';
	const EXIT_TRANSITION = 'transform 280ms cubic-bezier(0.3, 0, 0.8, 0.15)';
	const MORPH_ENTER_MS = 380;
	const MORPH_EXIT_MS = 280;

	let scale = 1;
	let tx = 0;
	let ty = 0;
	let isDragging = false;
	let didDrag = false;
	let dragStartX = 0;
	let dragStartY = 0;
	let dragOriginTx = 0;
	let dragOriginTy = 0;
	let closeTimer: number | undefined;
	let openTimer: number | undefined;
	let openRafId: number | undefined;
	let closeRafId: number | undefined;
	let morphToken = 0;
	let activeSourceImg: HTMLImageElement | null = null;
	let pendingLoadListener: (() => void) | null = null;

	const prefersReducedMotion = () =>
		typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	const restoreSourceImg = () => {
		if (activeSourceImg) {
			activeSourceImg.style.visibility = '';
		}
	};

	const clearImageLoadListener = () => {
		if (pendingLoadListener) {
			lightboxImg.removeEventListener('load', pendingLoadListener);
			pendingLoadListener = null;
		}
	};

	const cancelPendingMotion = () => {
		morphToken += 1;
		if (openTimer !== undefined) {
			window.clearTimeout(openTimer);
			openTimer = undefined;
		}
		if (closeTimer !== undefined) {
			window.clearTimeout(closeTimer);
			closeTimer = undefined;
		}
		if (openRafId !== undefined) {
			window.cancelAnimationFrame(openRafId);
			openRafId = undefined;
		}
		if (closeRafId !== undefined) {
			window.cancelAnimationFrame(closeRafId);
			closeRafId = undefined;
		}
		clearImageLoadListener();
		lightboxImg.style.opacity = '';
	};

	const computeMorphDelta = (sourceRect: DOMRect, targetRect: DOMRect) => {
		if (sourceRect.width <= 0 || sourceRect.height <= 0 || targetRect.width <= 0 || targetRect.height <= 0) {
			return null;
		}
		const scaleX = sourceRect.width / targetRect.width;
		const scaleY = sourceRect.height / targetRect.height;
		const morphScale = Math.min(scaleX, scaleY);
		if (!Number.isFinite(morphScale) || morphScale <= 0) {
			return null;
		}
		const dx = sourceRect.left + sourceRect.width / 2 - (targetRect.left + targetRect.width / 2);
		const dy = sourceRect.top + sourceRect.height / 2 - (targetRect.top + targetRect.height / 2);
		if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
			return null;
		}
		return { dx, dy, scale: morphScale };
	};

	const clampScale = (value: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));

	const clampTranslation = (nextTx: number, nextTy: number, targetScale: number) => {
		if (targetScale <= 1) return { x: 0, y: 0 };
		const halfW = (lightboxImg.offsetWidth * targetScale) / 2;
		const halfH = (lightboxImg.offsetHeight * targetScale) / 2;
		return {
			x: Math.min(halfW, Math.max(-halfW, nextTx)),
			y: Math.min(halfH, Math.max(-halfH, nextTy)),
		};
	};

	const renderTransform = () => {
		const isActive = lightbox.classList.contains('active');
		if (!isActive) {
			lightboxImg.style.transform = '';
			lightboxImg.classList.remove('is-zoomed', 'is-dragging');
			return;
		}
		lightboxImg.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
		lightboxImg.classList.toggle('is-zoomed', scale > 1);
		lightboxImg.classList.toggle('is-dragging', isDragging);
		if (zoomLevelEl) zoomLevelEl.textContent = `${Math.round(scale * 100)}%`;
		if (zoomOutBtn) zoomOutBtn.disabled = scale <= MIN_SCALE;
		if (zoomInBtn) zoomInBtn.disabled = scale >= MAX_SCALE;
		if (resetBtn) resetBtn.disabled = Math.abs(scale - 1) < 0.001 && tx === 0 && ty === 0;
	};

	const setZoom = (nextScale: number, anchorX?: number, anchorY?: number) => {
		const prevScale = scale;
		const clampedScale = clampScale(nextScale);
		if (clampedScale <= 1) {
			scale = clampedScale;
			tx = 0;
			ty = 0;
			renderTransform();
			return;
		}

		let nextTx = tx;
		let nextTy = ty;
		if (anchorX !== undefined && anchorY !== undefined && prevScale > 0) {
			const rect = lightboxImg.getBoundingClientRect();
			const centerX = rect.left + rect.width / 2;
			const centerY = rect.top + rect.height / 2;
			const ratio = clampedScale / prevScale;
			nextTx = tx + (anchorX - centerX) * (1 - ratio);
			nextTy = ty + (anchorY - centerY) * (1 - ratio);
		}

		const clamped = clampTranslation(nextTx, nextTy, clampedScale);
		scale = clampedScale;
		tx = clamped.x;
		ty = clamped.y;
		renderTransform();
	};

	const resetZoom = () => {
		scale = 1;
		tx = 0;
		ty = 0;
		isDragging = false;
		didDrag = false;
		renderTransform();
	};

	const openLightbox = (sourceImg: HTMLImageElement) => {
		cancelPendingMotion();
		restoreSourceImg();
		activeSourceImg = sourceImg;
		const token = morphToken;

		const sourceRect = sourceImg.getBoundingClientRect();
		lightboxImg.src = sourceImg.currentSrc || sourceImg.src;
		const altText = sourceImg.alt.trim();
		lightboxImg.alt = altText || 'Lightbox';
		if (captionEl) captionEl.textContent = altText;

		lightbox.classList.remove('closing', 'closing-fade', 'is-morphing');
		lightbox.classList.add('active');
		lightbox.setAttribute('aria-hidden', 'false');
		document.body.classList.add('lightbox-open');
		resetZoom();

		if (prefersReducedMotion() || sourceRect.width <= 0 || sourceRect.height <= 0) {
			lightboxImg.style.transition = '';
			return;
		}

		const runOpenFlip = () => {
			if (token !== morphToken || !lightbox.classList.contains('active')) return;
			lightboxImg.style.transition = 'none';
			lightboxImg.style.transform = 'none';
			const targetRect = lightboxImg.getBoundingClientRect();
			const delta = computeMorphDelta(sourceRect, targetRect);
			if (!delta) {
				lightboxImg.style.transition = '';
				renderTransform();
				return;
			}

			lightbox.classList.add('is-morphing');
			sourceImg.style.visibility = 'hidden';
			lightboxImg.style.transform = `translate3d(${delta.dx}px, ${delta.dy}px, 0) scale(${delta.scale})`;
			void lightboxImg.offsetWidth;

			openRafId = window.requestAnimationFrame(() => {
				openRafId = undefined;
				if (token !== morphToken || !lightbox.classList.contains('active')) return;
				lightboxImg.style.transition = ENTER_TRANSITION;
				renderTransform();
				openTimer = window.setTimeout(() => {
					openTimer = undefined;
					if (token !== morphToken) return;
					lightboxImg.style.transition = '';
					lightbox.classList.remove('is-morphing');
				}, MORPH_ENTER_MS + 20);
			});
		};

		if (lightboxImg.complete && lightboxImg.naturalWidth > 0) {
			runOpenFlip();
			return;
		}

		lightboxImg.style.opacity = '0';
		const onLoad = () => {
			clearImageLoadListener();
			lightboxImg.style.opacity = '';
			runOpenFlip();
		};
		pendingLoadListener = onLoad;
		lightboxImg.addEventListener('load', onLoad, { once: true });
	};

	const closeLightbox = () => {
		if (!lightbox.classList.contains('active')) return;
		cancelPendingMotion();
		const token = morphToken;
		isDragging = false;
		lightbox.classList.remove('is-morphing');

		const fallbackClose = () => {
			restoreSourceImg();
			activeSourceImg = null;
			lightboxImg.style.transition = '';
			lightbox.classList.remove('active', 'closing', 'is-morphing');
			lightbox.classList.add('closing-fade');
			lightbox.setAttribute('aria-hidden', 'true');
			document.body.classList.remove('lightbox-open');
			renderTransform();
			closeTimer = window.setTimeout(() => {
				closeTimer = undefined;
				if (token !== morphToken) return;
				if (!lightbox.classList.contains('active') && !lightbox.classList.contains('closing')) {
					lightbox.classList.remove('closing-fade');
					lightboxImg.alt = '';
					lightboxImg.removeAttribute('src');
					if (captionEl) captionEl.textContent = '';
				}
			}, 220);
		};

		const canMorphOut =
			activeSourceImg !== null &&
			activeSourceImg.isConnected &&
			!prefersReducedMotion() &&
			lightboxImg.complete &&
			lightboxImg.naturalWidth > 0;

		if (!canMorphOut || !activeSourceImg) {
			fallbackClose();
			return;
		}

		const sourceRect = activeSourceImg.getBoundingClientRect();
		const inViewport =
			sourceRect.width > 0 &&
			sourceRect.height > 0 &&
			sourceRect.bottom > -40 &&
			sourceRect.top < window.innerHeight + 40 &&
			sourceRect.right > -40 &&
			sourceRect.left < window.innerWidth + 40;

		if (!inViewport) {
			fallbackClose();
			return;
		}

		const currentTransform = lightboxImg.style.transform || `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
		lightboxImg.style.transition = 'none';
		lightboxImg.style.transform = 'none';
		const targetRect = lightboxImg.getBoundingClientRect();
		lightboxImg.style.transform = currentTransform;

		const delta = computeMorphDelta(sourceRect, targetRect);
		if (!delta) {
			fallbackClose();
			return;
		}

		void lightboxImg.offsetWidth;
		lightbox.classList.remove('active');
		lightbox.classList.add('closing', 'is-morphing');
		lightbox.setAttribute('aria-hidden', 'true');
		document.body.classList.remove('lightbox-open');
		lightboxImg.classList.remove('is-zoomed', 'is-dragging');

		closeRafId = window.requestAnimationFrame(() => {
			closeRafId = undefined;
			if (token !== morphToken) return;
			lightboxImg.style.transition = EXIT_TRANSITION;
			lightboxImg.style.transform = `translate3d(${delta.dx}px, ${delta.dy}px, 0) scale(${delta.scale})`;
			closeTimer = window.setTimeout(() => {
				closeTimer = undefined;
				if (token !== morphToken) return;
				restoreSourceImg();
				activeSourceImg = null;
				lightbox.classList.remove('closing', 'closing-fade', 'is-morphing');
				lightboxImg.style.transition = '';
				lightboxImg.style.transform = '';
				lightboxImg.alt = '';
				lightboxImg.removeAttribute('src');
				if (captionEl) captionEl.textContent = '';
			}, MORPH_EXIT_MS);
		});
	};

	const onDocumentClick = (e: MouseEvent) => {
		const target = e.target as HTMLElement | null;
		if (!target) return;
		const img = target.closest<HTMLImageElement>('.prose img');
		if (!img) return;
		openLightbox(img);
	};

	const onLightboxClick = (e: MouseEvent) => {
		if (didDrag) {
			didDrag = false;
			return;
		}
		if (e.target === lightbox || e.target === stage) {
			closeLightbox();
		}
	};

	const onWheel = (e: WheelEvent) => {
		if (!lightbox.classList.contains('active')) return;
		e.preventDefault();
		const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
		setZoom(scale * factor, e.clientX, e.clientY);
	};

	const onImageDoubleClick = (e: MouseEvent) => {
		e.stopPropagation();
		if (scale > 1.05) {
			resetZoom();
		} else {
			setZoom(2, e.clientX, e.clientY);
		}
	};

	const onPointerDown = (e: PointerEvent) => {
		if (scale <= 1 || e.button !== 0) return;
		e.preventDefault();
		isDragging = true;
		didDrag = false;
		dragStartX = e.clientX;
		dragStartY = e.clientY;
		dragOriginTx = tx;
		dragOriginTy = ty;
		lightboxImg.setPointerCapture(e.pointerId);
		renderTransform();
	};

	const onPointerMove = (e: PointerEvent) => {
		if (!isDragging) return;
		const dx = e.clientX - dragStartX;
		const dy = e.clientY - dragStartY;
		if (Math.hypot(dx, dy) > 3) didDrag = true;
		const clamped = clampTranslation(dragOriginTx + dx, dragOriginTy + dy, scale);
		tx = clamped.x;
		ty = clamped.y;
		renderTransform();
	};

	const onPointerUp = (e: PointerEvent) => {
		if (!isDragging) return;
		isDragging = false;
		if (lightboxImg.hasPointerCapture(e.pointerId)) {
			lightboxImg.releasePointerCapture(e.pointerId);
		}
		renderTransform();
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (!lightbox.classList.contains('active')) return;
		if (e.key === 'Escape') {
			closeLightbox();
		} else if (e.key === '+' || e.key === '=') {
			e.preventDefault();
			setZoom(scale + ZOOM_STEP);
		} else if (e.key === '-' || e.key === '_') {
			e.preventDefault();
			setZoom(scale - ZOOM_STEP);
		} else if (e.key === '0') {
			e.preventDefault();
			resetZoom();
		}
	};

	const onZoomOut = () => setZoom(scale - ZOOM_STEP);
	const onZoomIn = () => setZoom(scale + ZOOM_STEP);

	document.addEventListener('click', onDocumentClick);
	document.addEventListener('keydown', onKeyDown);
	lightbox.addEventListener('click', onLightboxClick);
	lightbox.addEventListener('wheel', onWheel, { passive: false });
	closeBtn.addEventListener('click', closeLightbox);
	lightboxImg.addEventListener('dblclick', onImageDoubleClick);
	lightboxImg.addEventListener('pointerdown', onPointerDown);
	lightboxImg.addEventListener('pointermove', onPointerMove);
	lightboxImg.addEventListener('pointerup', onPointerUp);
	lightboxImg.addEventListener('pointercancel', onPointerUp);
	zoomOutBtn?.addEventListener('click', onZoomOut);
	zoomInBtn?.addEventListener('click', onZoomIn);
	resetBtn?.addEventListener('click', resetZoom);

	const handleBeforeSwap = () => {
		runtimeDoc.__lightboxCleanup?.();
	};
	document.addEventListener('spa:before-swap', handleBeforeSwap, { once: true });

	runtimeDoc.__lightboxCleanup = () => {
		document.removeEventListener('spa:before-swap', handleBeforeSwap);
		cancelPendingMotion();
		restoreSourceImg();
		activeSourceImg = null;
		lightboxImg.style.transition = '';
		lightboxImg.style.transform = '';
		lightbox.classList.remove('active', 'closing', 'closing-fade', 'is-morphing');
		document.body.classList.remove('lightbox-open');
		document.removeEventListener('click', onDocumentClick);
		document.removeEventListener('keydown', onKeyDown);
		lightbox.removeEventListener('click', onLightboxClick);
		lightbox.removeEventListener('wheel', onWheel);
		closeBtn.removeEventListener('click', closeLightbox);
		lightboxImg.removeEventListener('dblclick', onImageDoubleClick);
		lightboxImg.removeEventListener('pointerdown', onPointerDown);
		lightboxImg.removeEventListener('pointermove', onPointerMove);
		lightboxImg.removeEventListener('pointerup', onPointerUp);
		lightboxImg.removeEventListener('pointercancel', onPointerUp);
		zoomOutBtn?.removeEventListener('click', onZoomOut);
		zoomInBtn?.removeEventListener('click', onZoomIn);
		resetBtn?.removeEventListener('click', resetZoom);
	};

	// Hint browser for offscreen images without blocking entrance animation
	const hintImages = () => {
		document.querySelectorAll<HTMLImageElement>('.prose img').forEach((img) => {
			if (!img.loading) img.loading = 'lazy';
			img.decoding = 'async';
		});
	};

	if ('requestIdleCallback' in window) {
		(window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(
			hintImages,
			{ timeout: 1000 },
		);
	} else {
		setTimeout(hintImages, 0);
	}
}
