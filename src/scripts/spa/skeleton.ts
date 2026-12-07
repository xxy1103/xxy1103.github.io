import type { SpaRouteKind } from './events';

export function inferRouteKind(pathname: string): SpaRouteKind {
	const normalized = pathname.replace(/\/+$/, '') || '/';
	if (normalized === '/') return 'home';
	if (normalized === '/about') return 'about';
	if (normalized === '/blog' || /^\/blog\/page\/\d+$/.test(normalized)) return 'blog-list';
	if (normalized.startsWith('/blog/')) return 'post';
	if (normalized === '/tags') return 'tags-index';
	if (normalized.startsWith('/tags/')) return 'tag-detail';
	return 'generic';
}

function buildPostSkeleton(): string {
	return `
<div class="spa-skeleton spa-skeleton--post" aria-busy="true" aria-label="正在加载文章内容">
	<div class="spa-skeleton-surface spa-sk-post-layout">
		<span class="spa-sk-pill"></span>
		<div class="spa-sk-title"></div>
		<div class="spa-sk-paragraph">
			<div class="spa-sk-line"></div>
			<div class="spa-sk-line spa-sk-line--medium"></div>
			<div class="spa-sk-line spa-sk-line--short"></div>
		</div>
		<div class="spa-sk-card spa-sk-code"></div>
		<div class="spa-sk-paragraph">
			<div class="spa-sk-line"></div>
			<div class="spa-sk-line spa-sk-line--medium"></div>
			<div class="spa-sk-line"></div>
			<div class="spa-sk-line spa-sk-line--short"></div>
		</div>
	</div>
</div>`;
}

function buildListSkeleton(): string {
	return `
<div class="spa-skeleton spa-skeleton--list" aria-busy="true" aria-label="正在加载列表">
	<div class="spa-skeleton-surface">
		<span class="spa-sk-pill"></span>
		<div class="spa-sk-title"></div>
		<div class="spa-sk-sub"></div>
		<div class="spa-sk-grid">
			<div class="spa-sk-card"></div>
			<div class="spa-sk-card"></div>
			<div class="spa-sk-card"></div>
			<div class="spa-sk-card"></div>
		</div>
	</div>
</div>`;
}

export function renderRouteSkeleton(container: HTMLElement, kind: SpaRouteKind): void {
	container.innerHTML = kind === 'post' ? buildPostSkeleton() : buildListSkeleton();
}
