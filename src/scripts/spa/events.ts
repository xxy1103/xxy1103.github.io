export type SpaNavigationType = 'push' | 'replace' | 'traverse';

export type SpaPageId = 'home' | 'about' | 'blog-list' | 'tags-index' | 'tag-detail' | 'post';

export type SpaRouteKind = SpaPageId | 'generic';

export interface SpaBeforeNavigateDetail {
	from: URL;
	to: URL;
	navigationType: SpaNavigationType;
	sourceElement: Element | null;
	previewTitle?: string;
	previewKind: SpaRouteKind;
}

export interface SpaBeforeSwapDetail {
	from: URL;
	to: URL;
	navigationType: SpaNavigationType;
	nextPageId: SpaPageId | null;
}

export interface SpaAfterSwapDetail {
	from: URL;
	to: URL;
	navigationType: SpaNavigationType;
	pageId: SpaPageId | null;
}

export interface SpaPageLoadDetail {
	url: URL;
	pageId: SpaPageId | null;
	navigationType: SpaNavigationType | 'initial';
}

export type SpaEventMap = {
	'spa:before-navigate': CustomEvent<SpaBeforeNavigateDetail>;
	'spa:before-swap': CustomEvent<SpaBeforeSwapDetail>;
	'spa:after-swap': CustomEvent<SpaAfterSwapDetail>;
	'spa:page-load': CustomEvent<SpaPageLoadDetail>;
};

export function dispatchSpaEvent<K extends keyof SpaEventMap>(
	name: K,
	detail: SpaEventMap[K]['detail'],
): void {
	document.dispatchEvent(new CustomEvent(name, { detail }));
}
