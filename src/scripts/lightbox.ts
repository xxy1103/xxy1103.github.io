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
		if (closeTimer !== undefined) {
			window.clearTimeout(closeTimer);
			closeTimer = undefined;
		}
		lightboxImg.src = sourceImg.currentSrc || sourceImg.src;
		const altText = sourceImg.alt.trim();
		lightboxImg.alt = altText || 'Lightbox';
		if (captionEl) captionEl.textContent = altText;

		lightbox.classList.add('active');
		lightbox.setAttribute('aria-hidden', 'false');
		document.body.classList.add('lightbox-open');
		resetZoom();
	};

	const closeLightbox = () => {
		isDragging = false;
		lightbox.classList.remove('active');
		lightbox.setAttribute('aria-hidden', 'true');
		document.body.classList.remove('lightbox-open');
		renderTransform();
		closeTimer = window.setTimeout(() => {
			if (!lightbox.classList.contains('active')) {
				lightboxImg.src = '';
				if (captionEl) captionEl.textContent = '';
			}
			closeTimer = undefined;
		}, 260);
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

	runtimeDoc.__lightboxCleanup = () => {
		if (closeTimer !== undefined) window.clearTimeout(closeTimer);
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
