import { setupCodeBlocks } from '../code-block';
import { setupLightbox } from '../lightbox';
import { setupMermaid } from '../mermaid';
import { setupSearchLanding } from '../search/landing';
import { setupToc } from '../toc';
import { initAboutPage } from './about.client';
import { initBlogListPage } from './blog-list.client';
import { initHomePage } from './home.client';
import { cleanupParallax } from './parallax';
import { initTagDetailPage } from './tag-detail.client';
import { initTagsIndexPage } from './tags-index.client';

export type PageEnhancementId =
	| 'home'
	| 'about'
	| 'blog-list'
	| 'tags-index'
	| 'tag-detail'
	| 'post';
type PageEnhancementHandler = () => void;

function initPostPage() {
	setupCodeBlocks();
	const articleNavigation = setupToc() ?? null;
	setupLightbox();
	setupSearchLanding(articleNavigation);
	// Render Mermaid diagrams asynchronously so code copy, TOC, and lightbox stay immediately interactive
	void setupMermaid();
}

const handlers: Record<PageEnhancementId, PageEnhancementHandler> = {
	home: initHomePage,
	about: initAboutPage,
	'blog-list': initBlogListPage,
	'tags-index': initTagsIndexPage,
	'tag-detail': initTagDetailPage,
	post: initPostPage,
};

let cleanupBound = false;

function ensureBeforeSwapCleanup() {
	if (cleanupBound) return;
	cleanupBound = true;
	document.addEventListener('spa:before-swap', () => {
		cleanupParallax();
	});
}

function getCurrentPageId(): PageEnhancementId | undefined {
	const pageId = document.body.dataset.pageId;
	if (!pageId) return undefined;
	if (pageId in handlers) {
		return pageId as PageEnhancementId;
	}
	return undefined;
}

export function runCurrentPageEnhancements() {
	ensureBeforeSwapCleanup();
	cleanupParallax();
	const pageId = getCurrentPageId();
	if (!pageId) return;
	handlers[pageId]();
}
