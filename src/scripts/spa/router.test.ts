import { describe, expect, it } from 'vitest';
import { type AnchorLike, type ClickEventLike, shouldInterceptClick } from './router';
import { inferRouteKind } from './skeleton';

function makeEvent(overrides: Partial<ClickEventLike> = {}): ClickEventLike {
	return {
		defaultPrevented: false,
		button: 0,
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		...overrides,
	};
}

function makeAnchor(rawHref: string, attrs: { target?: string; download?: boolean; ignore?: boolean } = {}): AnchorLike {
	const currentBase = 'https://blog.example.com/blog/';
	return {
		target: attrs.target ?? '',
		href: new URL(rawHref, currentBase).href,
		getAttribute(name: string) {
			if (name === 'href') return rawHref;
			return null;
		},
		hasAttribute(name: string) {
			if (name === 'download') return Boolean(attrs.download);
			if (name === 'data-spa-ignore') return Boolean(attrs.ignore);
			return false;
		},
	};
}

describe('shouldInterceptClick', () => {
	const current = new URL('https://blog.example.com/blog/');

	it('intercepts ordinary same-origin page navigations', () => {
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/blog/hello-world/'), current)).toBe(true);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/tags/'), current)).toBe(true);
	});

	it('ignores modifier clicks, non-primary button, prevented events, downloads, and opt-outs', () => {
		const anchor = makeAnchor('/about/');
		expect(shouldInterceptClick(makeEvent({ metaKey: true }), anchor, current)).toBe(false);
		expect(shouldInterceptClick(makeEvent({ ctrlKey: true }), anchor, current)).toBe(false);
		expect(shouldInterceptClick(makeEvent({ shiftKey: true }), anchor, current)).toBe(false);
		expect(shouldInterceptClick(makeEvent({ button: 1 }), anchor, current)).toBe(false);
		expect(shouldInterceptClick(makeEvent({ defaultPrevented: true }), anchor, current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/about/', { target: '_blank' }), current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/about/', { download: true }), current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/about/', { ignore: true }), current)).toBe(false);
	});

	it('ignores external origins, non-HTML extensions, protocols, and same-page hashes', () => {
		expect(shouldInterceptClick(makeEvent(), makeAnchor('https://github.com/xxy1103'), current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/rss.xml'), current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/image/pic.png'), current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('#section-1'), current)).toBe(false);
		expect(shouldInterceptClick(makeEvent(), makeAnchor('/blog/#top'), current)).toBe(false);
		expect(
			shouldInterceptClick(makeEvent(), {
				target: '',
				href: 'mailto:test@example.com',
				getAttribute: () => 'mailto:test@example.com',
				hasAttribute: () => false,
			}, current),
		).toBe(false);
	});
});

describe('inferRouteKind', () => {
	it('classifies blog routes accurately for skeleton matching', () => {
		expect(inferRouteKind('/')).toBe('home');
		expect(inferRouteKind('/about/')).toBe('about');
		expect(inferRouteKind('/blog/')).toBe('blog-list');
		expect(inferRouteKind('/blog/page/2/')).toBe('blog-list');
		expect(inferRouteKind('/blog/vllm-pcp/')).toBe('post');
		expect(inferRouteKind('/tags/')).toBe('tags-index');
		expect(inferRouteKind('/tags/gpu/')).toBe('tag-detail');
	});
});
