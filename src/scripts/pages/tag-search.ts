import { getTagPath } from '../../lib/content/tag-path';
import type { SearchHit, SearchRange } from '../../lib/search/types';
import { PagefindClient } from '../search/pagefind';

const SEARCH_DEBOUNCE_MS = 100;
const RESULT_LIMIT = 20;
const PAGE_SIZE = 15;
const DEFAULT_VISIBLE_TAGS = 12;
const SHARED_AXIS_EXIT_MS = 105;
const SHARED_AXIS_ENTER_MS = 245;
const EASE_EMPHASIZED_ACCELERATE = 'cubic-bezier(0.3, 0, 0.8, 0.15)';
const EASE_EMPHASIZED_DECELERATE = 'cubic-bezier(0.05, 0.7, 0.1, 1)';

type HistoryRecord = Record<string, unknown>;

function isHistoryRecord(value: unknown): value is HistoryRecord {
	return typeof value === 'object' && value !== null;
}

export function createTagFilterHistoryUpdate(state: unknown, tag: string | null) {
	return {
		state: { ...(isHistoryRecord(state) ? state : {}) },
		url: tag ? getTagPath(tag) : '/tags/',
	};
}

interface CardState {
	card: HTMLElement;
	id: string;
	tags: string[];
	title: HTMLElement;
	link: HTMLAnchorElement;
	excerpt: HTMLElement | null;
	originalTitle: string;
	originalHref: string;
	originalExcerpt: string;
	hadExcerpt: boolean;
}

function appendHighlightedText(container: HTMLElement, text: string, ranges: readonly SearchRange[] = []) {
	container.replaceChildren();
	let cursor = 0;
	for (const [start, end] of ranges) {
		if (start > cursor) container.append(document.createTextNode(text.slice(cursor, start)));
		const highlight = document.createElement('span');
		highlight.className = 'search-highlight';
		highlight.textContent = text.slice(start, end + 1);
		container.append(highlight);
		cursor = end + 1;
	}
	if (cursor < text.length) container.append(document.createTextNode(text.slice(cursor)));
}

function highlightTagName(pill: HTMLElement, query: string) {
	const tagName = pill.querySelector<HTMLElement>('.tag-name');
	if (!tagName) return;
	const label = tagName.dataset.label ?? tagName.textContent ?? '';
	tagName.dataset.label = label;
	const matchIndex = query ? label.toLowerCase().indexOf(query.toLowerCase()) : -1;
	if (matchIndex < 0) {
		tagName.textContent = label;
		return;
	}
	tagName.replaceChildren(document.createTextNode(label.slice(0, matchIndex)));
	const match = document.createElement('mark');
	match.textContent = label.slice(matchIndex, matchIndex + query.length);
	tagName.append(match, document.createTextNode(label.slice(matchIndex + query.length)));
}

export function filterTagSearchHits(hits: SearchHit[], allowedPostIds: ReadonlySet<string>, limit = RESULT_LIMIT) {
	return hits.filter((hit) => allowedPostIds.has(hit.id)).slice(0, limit);
}

export class TagSearchController {
	private readonly abortController = new AbortController();
	private readonly client = new PagefindClient();
	private readonly input: HTMLInputElement;
	private readonly tagPills: HTMLElement[];
	private readonly cards: CardState[];
	private readonly cardsById: Map<string, CardState>;
	private readonly list: HTMLElement;
	private readonly tagStatus: HTMLElement | null;
	private readonly articleStatus: HTMLElement | null;
	private readonly postsCount: HTMLElement | null;
	private readonly emptyState: HTMLElement | null;
	private readonly emptyMessage: HTMLElement | null;
	private readonly activeTagTitle: HTMLElement | null;
	private readonly pagination: HTMLElement | null;
	private readonly pageNumbers: HTMLElement | null;
	private readonly prevPageButton: HTMLButtonElement | null;
	private readonly nextPageButton: HTMLButtonElement | null;
	private readonly expandTagsButton: HTMLButtonElement | null;
	private readonly transitionTarget: HTMLElement;
	private readonly originalPostIds: Set<string>;
	private visibleCards: CardState[] = [];
	private currentPage = 1;
	private tagsExpanded = false;
	private activeTag: string | null = null;
	private query = '';
	private timer: number | null = null;
	private transitionToken = 0;
	private exitTimer: number | null = null;
	private enterTimer: number | null = null;
	private enterRaf: number | null = null;
	private squishPill: HTMLElement | null = null;
	private squishNeighbors: HTMLElement[] = [];
	private squishReleaseTimer: number | null = null;
	private squishStartedAt = 0;

	constructor(private readonly root: Document) {
		const input = root.querySelector<HTMLInputElement>('#tag-search');
		const list = root.querySelector<HTMLElement>('#posts-list');
		if (!input || !list) throw new Error('标签搜索界面结构不完整');
		this.input = input;
		this.list = list;
		this.transitionTarget = root.querySelector<HTMLElement>('.posts-explorer') ?? list;
		this.tagPills = Array.from(root.querySelectorAll<HTMLElement>('.tag-pill'));
		this.tagStatus = root.querySelector<HTMLElement>('#tag-search-status');
		this.articleStatus = root.querySelector<HTMLElement>('#article-search-status');
		this.postsCount = root.querySelector<HTMLElement>('#active-posts-count');
		this.emptyState = root.querySelector<HTMLElement>('#empty-state');
		this.emptyMessage = root.querySelector<HTMLElement>('#empty-state-message');
		this.activeTagTitle = root.querySelector<HTMLElement>('#active-tag-title');
		this.pagination = root.querySelector<HTMLElement>('#tag-pagination');
		this.pageNumbers = root.querySelector<HTMLElement>('#tag-page-numbers');
		this.prevPageButton = root.querySelector<HTMLButtonElement>('#tag-prev-page');
		this.nextPageButton = root.querySelector<HTMLButtonElement>('#tag-next-page');
		this.expandTagsButton = root.querySelector<HTMLButtonElement>('#toggle-tags-expand');
		this.cards = Array.from(root.querySelectorAll<HTMLElement>('.post-card-wrapper')).flatMap((card) => {
			const id = card.dataset.postId;
			const title = card.querySelector<HTMLElement>('.tag-post-title');
			const link = title?.querySelector<HTMLAnchorElement>('a');
			if (!id || !title || !link) return [];
			const excerpt = card.querySelector<HTMLElement>('.tag-post-excerpt');
			return [{
				card,
				id,
				tags: (card.dataset.tags ?? '').split(',').filter(Boolean),
				title,
				link,
				excerpt,
				originalTitle: title.textContent ?? '',
				originalHref: link.getAttribute('href') ?? '',
				originalExcerpt: excerpt?.textContent ?? '',
				hadExcerpt: Boolean(excerpt),
			}];
		});
		this.cardsById = new Map(this.cards.map((card) => [card.id, card]));
		this.originalPostIds = new Set(this.cards.map((card) => card.id));
		this.bindEvents();
		this.syncActiveTagFromHash();
	}

	destroy() {
		this.abortController.abort();
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.clearPillSquish();
		this.cancelTransition(true);
	}

	private startPillSquish(pill: HTMLElement) {
		if (this.prefersReducedMotion()) return;
		this.clearPillSquish();
		const visiblePills = this.tagPills.filter((item) => item.style.display !== 'none' && item.offsetParent !== null);
		const index = visiblePills.indexOf(pill);
		if (index !== -1) {
			const pillTop = pill.offsetTop;
			const prev = visiblePills[index - 1];
			if (prev && Math.abs(prev.offsetTop - pillTop) <= 6) {
				prev.classList.add('is-neighbor-left');
				this.squishNeighbors.push(prev);
			}
			const next = visiblePills[index + 1];
			if (next && Math.abs(next.offsetTop - pillTop) <= 6) {
				next.classList.add('is-neighbor-right');
				this.squishNeighbors.push(next);
			}
		}
		pill.classList.add('is-squishing');
		this.squishPill = pill;
		this.squishStartedAt = performance.now();
	}

	private schedulePillSquishRelease(minHoldMs = 130) {
		if (!this.squishPill) return;
		if (this.squishReleaseTimer !== null) {
			window.clearTimeout(this.squishReleaseTimer);
			this.squishReleaseTimer = null;
		}
		const elapsed = performance.now() - this.squishStartedAt;
		const remaining = Math.max(0, minHoldMs - elapsed);
		if (remaining === 0) {
			this.clearPillSquish();
			return;
		}
		this.squishReleaseTimer = window.setTimeout(() => this.clearPillSquish(), remaining);
	}

	private clearPillSquish() {
		if (this.squishReleaseTimer !== null) {
			window.clearTimeout(this.squishReleaseTimer);
			this.squishReleaseTimer = null;
		}
		this.squishPill?.classList.remove('is-squishing');
		this.squishNeighbors.forEach((neighbor) => {
			neighbor.classList.remove('is-neighbor-left', 'is-neighbor-right');
		});
		this.squishPill = null;
		this.squishNeighbors = [];
	}

	private prefersReducedMotion(): boolean {
		return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	private cancelTransition(resetStyles = false) {
		this.transitionToken += 1;
		if (this.exitTimer !== null) {
			window.clearTimeout(this.exitTimer);
			this.exitTimer = null;
		}
		if (this.enterTimer !== null) {
			window.clearTimeout(this.enterTimer);
			this.enterTimer = null;
		}
		if (this.enterRaf !== null) {
			window.cancelAnimationFrame(this.enterRaf);
			this.enterRaf = null;
		}
		if (resetStyles) {
			this.transitionTarget.classList.remove('is-transitioning');
			this.transitionTarget.style.transition = '';
			this.transitionTarget.style.opacity = '';
			this.transitionTarget.style.transform = '';
		}
	}

	private runSharedAxisTransition(updateDom: () => void) {
		this.cancelTransition(false);
		const token = this.transitionToken;
		if (this.prefersReducedMotion()) {
			this.transitionTarget.classList.remove('is-transitioning');
			this.transitionTarget.style.transition = '';
			this.transitionTarget.style.opacity = '';
			this.transitionTarget.style.transform = '';
			updateDom();
			return;
		}

		this.transitionTarget.classList.add('is-transitioning');
		this.transitionTarget.style.transition =
			`opacity ${SHARED_AXIS_EXIT_MS}ms ${EASE_EMPHASIZED_ACCELERATE}, transform ${SHARED_AXIS_EXIT_MS}ms ${EASE_EMPHASIZED_ACCELERATE}`;
		this.transitionTarget.style.opacity = '0';
		this.transitionTarget.style.transform = 'translateY(-8px)';

		this.exitTimer = window.setTimeout(() => {
			this.exitTimer = null;
			if (token !== this.transitionToken) return;

			this.transitionTarget.style.transition = 'none';
			updateDom();
			this.transitionTarget.style.opacity = '0';
			this.transitionTarget.style.transform = 'translateY(14px)';
			void this.transitionTarget.offsetWidth;

			this.enterRaf = window.requestAnimationFrame(() => {
				this.enterRaf = null;
				if (token !== this.transitionToken) return;
				this.transitionTarget.style.transition =
					`opacity ${SHARED_AXIS_ENTER_MS}ms ${EASE_EMPHASIZED_DECELERATE}, transform ${SHARED_AXIS_ENTER_MS}ms ${EASE_EMPHASIZED_DECELERATE}`;
				this.transitionTarget.style.opacity = '1';
				this.transitionTarget.style.transform = 'translateY(0)';

				this.enterTimer = window.setTimeout(() => {
					this.enterTimer = null;
					if (token !== this.transitionToken) return;
					this.transitionTarget.classList.remove('is-transitioning');
					this.transitionTarget.style.transition = '';
					this.transitionTarget.style.opacity = '';
					this.transitionTarget.style.transform = '';
				}, SHARED_AXIS_ENTER_MS + 16);
			});
		}, SHARED_AXIS_EXIT_MS);
	}

	private bindEvents() {
		const { signal } = this.abortController;
		this.input.addEventListener('input', () => this.handleInput(), { signal });
		const clearBtn = this.root.querySelector<HTMLElement>('#clear-search');
		if (clearBtn) {
			clearBtn.addEventListener('click', () => {
				this.input.value = '';
				this.handleInput();
				this.input.focus();
			}, { signal });
		}
		this.prevPageButton?.addEventListener('click', () => this.goToPage(this.currentPage - 1), { signal });
		this.nextPageButton?.addEventListener('click', () => this.goToPage(this.currentPage + 1), { signal });
		this.pageNumbers?.addEventListener('click', (event) => {
			const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-page]');
			if (button) this.goToPage(Number(button.dataset.page));
		}, { signal });
		this.expandTagsButton?.addEventListener('click', () => {
			this.tagsExpanded = !this.tagsExpanded;
			this.renderTagMatches();
		}, { signal });
		this.tagPills.forEach((pill) => {
			pill.addEventListener('pointerdown', (event) => {
				if (event.button !== 0) return;
				this.startPillSquish(pill);
			}, { signal });
			pill.addEventListener('pointerup', () => this.schedulePillSquishRelease(130), { signal });
			pill.addEventListener('pointercancel', () => this.schedulePillSquishRelease(0), { signal });
			pill.addEventListener('pointerleave', () => this.schedulePillSquishRelease(0), { signal });
			pill.addEventListener('click', (event) => this.handleTagClick(event, pill), { signal });
		});
		window.addEventListener('hashchange', () => this.syncActiveTagFromHash(), { signal });
		document.addEventListener('spa:before-swap', () => this.destroy(), { once: true, signal });
	}

	private handleInput() {
		this.cancelTransition(true);
		this.query = this.input.value.trim();
		const clearBtn = this.root.querySelector<HTMLElement>('#clear-search');
		if (clearBtn) {
			clearBtn.style.display = this.query ? 'flex' : 'none';
		}
		this.renderTagMatches();
		if (this.timer !== null) window.clearTimeout(this.timer);
		if (!this.query) {
			this.renderInitialCards(true);
			return;
		}
		this.articleStatus && (this.articleStatus.textContent = '正在搜索文章…');
		this.timer = window.setTimeout(() => void this.searchArticles(this.query), SEARCH_DEBOUNCE_MS);
	}

	private async searchArticles(query: string) {
		try {
			const allHits = await this.client.search(query, Number.MAX_SAFE_INTEGER);
			if (query !== this.query) return;
			const hits = filterTagSearchHits(allHits, this.getAllowedPostIds());
			this.renderHits(hits);
		} catch (error) {
			if (query !== this.query) return;
			this.renderSearchError(error);
		}
	}

	private getAllowedPostIds() {
		if (!this.activeTag) return this.originalPostIds;
		return new Set(this.cards.filter((card) => card.tags.includes(this.activeTag!)).map((card) => card.id));
	}

	private renderHits(hits: SearchHit[]) {
		this.currentPage = 1;
		hits.forEach((hit) => {
			const card = this.cardsById.get(hit.id);
			if (!card) return;
			this.renderHitCard(card, hit);
		});
		this.renderCardPage(hits.flatMap((hit) => {
			const card = this.cardsById.get(hit.id);
			return card ? [card] : [];
		}));
		this.updateArticleState(hits.length, true);
	}

	private renderHitCard(card: CardState, hit: SearchHit) {
		appendHighlightedText(card.link, hit.title, hit.titleRanges);
		card.link.setAttribute('href', hit.href);
		const excerpt = card.excerpt ?? this.createExcerpt(card);
		appendHighlightedText(excerpt, hit.snippet.text, hit.snippet.ranges);
		excerpt.hidden = false;
	}

	private renderInitialCards(resetPage = false) {
		if (resetPage) this.currentPage = 1;
		const allowedPostIds = this.getAllowedPostIds();
		const visibleCards = this.cards.filter((card) => {
			if (allowedPostIds.has(card.id)) {
				this.restoreCard(card);
				return true;
			}
			return false;
		});
		this.renderCardPage(visibleCards);
		this.updateArticleState(visibleCards.length, false);
	}

	private renderCardPage(cards: CardState[]) {
		this.visibleCards = cards;
		const lastPage = Math.max(1, Math.ceil(cards.length / PAGE_SIZE));
		this.currentPage = Math.min(this.currentPage, lastPage);
		const start = (this.currentPage - 1) * PAGE_SIZE;
		const pageCards = new Set(cards.slice(start, start + PAGE_SIZE));
		this.cards.forEach((card) => {
			card.card.style.display = pageCards.has(card) ? 'block' : 'none';
		});
		cards.slice(start, start + PAGE_SIZE).forEach((card) => this.list.append(card.card));
		this.renderPagination(lastPage);
	}

	private goToPage(page: number) {
		const lastPage = Math.max(1, Math.ceil(this.visibleCards.length / PAGE_SIZE));
		if (!Number.isInteger(page) || page < 1 || page > lastPage || page === this.currentPage) return;
		if (this.transitionTarget.getBoundingClientRect().top < 80) {
			this.transitionTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
		}
		this.runSharedAxisTransition(() => {
			this.currentPage = page;
			this.renderCardPage(this.visibleCards);
		});
	}

	private renderPagination(lastPage: number) {
		if (!this.pagination || !this.pageNumbers || !this.prevPageButton || !this.nextPageButton) return;
		this.pagination.hidden = lastPage <= 1;
		this.prevPageButton.disabled = this.currentPage === 1;
		this.nextPageButton.disabled = this.currentPage === lastPage;
		this.prevPageButton.classList.toggle('disabled', this.prevPageButton.disabled);
		this.nextPageButton.classList.toggle('disabled', this.nextPageButton.disabled);
		this.pageNumbers.replaceChildren();
		const pages: Array<number | '...'> = [];
		const rangeStart = Math.max(2, this.currentPage - 2);
		const rangeEnd = Math.min(lastPage - 1, this.currentPage + 2);
		pages.push(1);
		if (rangeStart > 2) pages.push('...');
		for (let page = rangeStart; page <= rangeEnd; page += 1) pages.push(page);
		if (rangeEnd < lastPage - 1) pages.push('...');
		if (lastPage > 1) pages.push(lastPage);
		pages.forEach((page) => {
			if (page === '...') {
				const ellipsis = this.root.createElement('span');
				ellipsis.className = 'page-ellipsis';
				ellipsis.textContent = '...';
				this.applyPaginationScope(ellipsis);
				this.pageNumbers!.append(ellipsis);
				return;
			}
			const button = this.root.createElement('button');
			button.type = 'button';
			button.className = `page-btn ${page === this.currentPage ? 'active' : ''}`;
			button.dataset.page = String(page);
			button.textContent = String(page);
			button.setAttribute('aria-label', `第 ${page} 页`);
			button.setAttribute('aria-current', page === this.currentPage ? 'page' : 'false');
			this.applyPaginationScope(button);
			this.pageNumbers!.append(button);
		});
	}

	private applyPaginationScope(element: HTMLElement) {
		this.prevPageButton?.getAttributeNames()
			.filter((name) => name.startsWith('data-astro-cid-'))
			.forEach((name) => element.setAttribute(name, this.prevPageButton?.getAttribute(name) ?? ''));
	}

	private restoreCard(card: CardState) {
		card.link.textContent = card.originalTitle;
		card.link.setAttribute('href', card.originalHref);
		if (!card.excerpt) return;
		card.excerpt.textContent = card.originalExcerpt;
		card.excerpt.hidden = !card.hadExcerpt;
	}

	private createExcerpt(card: CardState) {
		const excerpt = this.root.createElement('p');
		excerpt.className = 'tag-post-excerpt';
		card.card.querySelector('.tag-post-meta')?.before(excerpt);
		card.excerpt = excerpt;
		return excerpt;
	}

	private updateArticleState(count: number, isSearch: boolean) {
		if (this.postsCount) this.postsCount.textContent = isSearch ? `找到 ${count} 篇相关文章` : `共 ${count} 篇`;
		if (this.articleStatus) this.articleStatus.textContent = isSearch ? `已按相关度排序` : '';
		if (this.emptyState) this.emptyState.style.display = count === 0 ? 'flex' : 'none';
		if (this.emptyMessage) this.emptyMessage.textContent = isSearch ? '未找到相关文章' : '暂无匹配文章';
	}

	private renderSearchError(error: unknown) {
		this.renderInitialCards();
		const message = error instanceof Error ? error.message : '全文搜索暂不可用';
		if (this.articleStatus) this.articleStatus.textContent = `${message}，请重试`;
	}

	private renderTagMatches() {
		const query = this.query.toLowerCase();
		const totalNamedTags = this.tagPills.filter((pill) => pill.dataset.tag !== 'all').length;
		let visibleCount = 0;
		let namedTagIndex = 0;

		this.tagPills.forEach((pill) => {
			const tag = pill.dataset.tag ?? '';
			if (tag === 'all') {
				pill.style.display = 'inline-flex';
				return;
			}
			const isSelected = pill.classList.contains('active-tag') || tag === this.activeTag;
			const matchesQuery = query
				? tag.toLowerCase().includes(query)
				: this.tagsExpanded || namedTagIndex < DEFAULT_VISIBLE_TAGS || isSelected;
			pill.style.display = matchesQuery ? 'inline-flex' : 'none';
			if (query && matchesQuery) visibleCount += 1;
			highlightTagName(pill, query);
			namedTagIndex += 1;
		});

		if (this.expandTagsButton) {
			const canCollapse = !query && totalNamedTags > DEFAULT_VISIBLE_TAGS;
			this.expandTagsButton.hidden = !canCollapse;
			this.expandTagsButton.setAttribute('aria-expanded', String(this.tagsExpanded));
			this.expandTagsButton.textContent = this.tagsExpanded
				? '收起标签 ▴'
				: `展开全部 ${totalNamedTags} 个标签 ▾`;
		}

		if (this.tagStatus) this.tagStatus.textContent = query ? (visibleCount ? `匹配 ${visibleCount} 个标签` : '未找到匹配的标签') : '';
	}

	private handleTagClick(event: Event, pill: HTMLElement) {
		event.preventDefault();
		const tag = pill.dataset.tag;
		if (!tag) return;
		const nextTag = tag === 'all' ? null : this.activeTag === tag ? null : tag;
		if (nextTag === this.activeTag) return;
		this.activeTag = nextTag;
		const historyUpdate = createTagFilterHistoryUpdate(window.history.state, this.activeTag);
		window.history.replaceState(historyUpdate.state, '', historyUpdate.url);
		this.syncActiveTagPills();
		if (this.query) {
			this.syncActiveTagTitle();
			void this.searchArticles(this.query);
			return;
		}
		this.runSharedAxisTransition(() => {
			this.syncActiveTagTitle();
			this.renderInitialCards(true);
		});
	}

	private getHashTag() {
		const raw = window.location.hash.slice(1);
		if (!raw) return null;
		try {
			return decodeURIComponent(raw);
		} catch {
			return raw;
		}
	}

	private syncActiveTagFromHash() {
		const candidate = this.getHashTag();
		this.activeTag = this.tagPills.some((pill) => pill.dataset.tag === candidate && candidate !== 'all') ? candidate : null;
		this.syncActiveTagUI();
		this.renderTagMatches();
		if (this.query) void this.searchArticles(this.query);
		else this.renderInitialCards(true);
	}

	private syncActiveTagPills() {
		this.tagPills.forEach((pill) => {
			const isAll = pill.dataset.tag === 'all';
			const isActive = isAll ? !this.activeTag : pill.dataset.tag === this.activeTag;
			pill.classList.toggle('active-tag', isActive);
		});
	}

	private syncActiveTagTitle() {
		if (this.activeTagTitle) this.activeTagTitle.textContent = this.activeTag ? `# ${this.activeTag}` : '所有文章';
	}

	private syncActiveTagUI() {
		this.syncActiveTagPills();
		this.syncActiveTagTitle();
	}
}

export function initTagSearch() {
	const root = document as Document & { __tagSearchController?: TagSearchController };
	root.__tagSearchController?.destroy();
	if (!root.querySelector('#tag-search') || !root.querySelector('#posts-list')) return;
	root.__tagSearchController = new TagSearchController(root);
}
