import { setupHeader } from '../header.client';
import { setupNavigationFeedback } from '../navigation-feedback';
import { runCurrentPageEnhancements } from '../pages/registry';
import { setupMainScrollRestoration } from '../scroll-restoration';
import { setupSearch } from '../search';
import { seedLoadedAssets } from './assets';
import { SpaPageCache } from './cache';
import { dispatchSpaEvent, type SpaPageId } from './events';
import { heroController } from './hero-controller';
import { setupPrefetch } from './prefetch';
import { setupSpaRouter } from './router';

type SpaRuntimeWindow = Window & {
	__ulboSpaBooted?: boolean;
};

export function bootstrapSpaApp(): void {
	const runtimeWindow = window as SpaRuntimeWindow;
	if (runtimeWindow.__ulboSpaBooted) return;
	runtimeWindow.__ulboSpaBooted = true;

	seedLoadedAssets();

	const cache = new SpaPageCache();
	cache.seedFromDocument(document, window.location.href);

	setupMainScrollRestoration();
	setupNavigationFeedback();
	setupHeader();
	setupSearch();
	heroController.initInitialHero();
	setupSpaRouter(cache);
	setupPrefetch(cache);

	document.addEventListener('spa:page-load', () => {
		runCurrentPageEnhancements();
	});

	const initialPageId = (document.body.dataset.pageId as SpaPageId | undefined) ?? null;
	dispatchSpaEvent('spa:page-load', {
		url: new URL(window.location.href),
		pageId: initialPageId,
		navigationType: 'initial',
	});
}
