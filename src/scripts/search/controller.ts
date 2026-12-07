import { reduceSearchState, type SearchState } from '../../lib/search/types';
import { SearchDialog } from './dialog';
import { PagefindClient } from './pagefind';
import { SearchView } from './view';

const SEARCH_DEBOUNCE_MS = 100;

export class SearchController {
	private readonly abortController = new AbortController();
	private readonly client = new PagefindClient();
	private readonly view: SearchView;
	private readonly dialog: SearchDialog;
	private ready = false;
	private state: SearchState = { status: 'idle' };
	private selectedIndex = -1;
	private searchTimer: number | null = null;
	private searchSeq = 0;
	private destroyed = false;

	constructor(private readonly root: HTMLElement) {
		this.view = new SearchView(root);
		this.dialog = new SearchDialog(root, this.view.input, () => this.resetAfterClose());
		this.bindEvents();
		this.render();
	}

	open(trigger?: HTMLElement | null) {
		this.dialog.open(trigger);
		if (this.ready) {
			void this.runSearch(this.view.input.value.trim());
			return;
		}
		void this.loadIndex();
	}

	destroy() {
		this.destroyed = true;
		this.searchSeq += 1;
		this.abortController.abort();
		if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
		this.dialog.destroy();
	}

	private bindEvents() {
		const { signal } = this.abortController;
		this.root.querySelector('#search-close')?.addEventListener('click', () => this.dialog.close(), { signal });
		this.root.querySelector('#search-clear')?.addEventListener('click', () => {
			if (this.searchTimer !== null) {
				window.clearTimeout(this.searchTimer);
				this.searchTimer = null;
			}
			this.view.input.value = '';
			this.view.syncClearButton();
			this.view.input.focus();
			this.handleInput();
		}, { signal });
		this.root.querySelector('.search-overlay')?.addEventListener('click', () => this.dialog.close(), { signal });
		this.view.input.addEventListener('input', () => this.handleInput(), { signal });
		this.view.input.addEventListener('keydown', (event) => this.handleInputKeydown(event), { signal });
		this.view.results.addEventListener('click', (event) => {
			const target = event.target as Element;
			const quickChip = target.closest<HTMLElement>('[data-search-quick]');
			if (quickChip) {
				const quickQuery = quickChip.dataset.searchQuick?.trim() ?? '';
				if (!quickQuery) return;
				if (this.searchTimer !== null) {
					window.clearTimeout(this.searchTimer);
					this.searchTimer = null;
				}
				this.view.input.value = quickQuery;
				this.view.syncClearButton();
				this.view.input.focus();
				this.state = reduceSearchState(this.state, { type: 'query-change', query: quickQuery });
				this.selectedIndex = -1;
				this.view.input.removeAttribute('aria-activedescendant');
				void this.runSearch(quickQuery);
				return;
			}
			if (target.closest('.search-result-item')) this.dialog.close('navigate');
		}, { signal });
		document.addEventListener('click', (event) => {
			const trigger = (event.target as Element).closest<HTMLElement>('#search-btn');
			if (trigger) this.open(trigger);
		}, { signal });
		document.addEventListener('keydown', (event) => this.handleDocumentKeydown(event), { signal });
	}

	private handleInput() {
		this.view.syncClearButton();
		const query = this.view.input.value.trim();
		this.state = reduceSearchState(this.state, { type: 'query-change', query });
		this.selectedIndex = -1;
		this.view.input.removeAttribute('aria-activedescendant');
		if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
		this.searchTimer = window.setTimeout(() => void this.runSearch(query), SEARCH_DEBOUNCE_MS);
	}

	private handleInputKeydown(event: KeyboardEvent) {
		const links = this.view.getResultLinks();
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			this.selectedIndex = links.length === 0 ? -1 : Math.min(this.selectedIndex + 1, links.length - 1);
			this.view.setActiveResult(this.selectedIndex);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			this.selectedIndex = links.length === 0
				? -1
				: this.selectedIndex < 0 ? links.length - 1 : Math.max(this.selectedIndex - 1, 0);
			this.view.setActiveResult(this.selectedIndex);
		} else if (event.key === 'Enter' && this.selectedIndex >= 0) {
			event.preventDefault();
			links[this.selectedIndex]?.click();
		}
	}

	private handleDocumentKeydown(event: KeyboardEvent) {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			if (this.dialog.isOpen) this.dialog.close();
			else this.open(document.getElementById('search-btn'));
			return;
		}
		if (!this.dialog.isOpen) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			this.dialog.close();
		} else if (event.key === 'Tab') {
			this.dialog.trapTab(event);
		}
	}

	private async loadIndex(retry = false) {
		const seq = ++this.searchSeq;
		const query = this.view.input.value.trim();
		this.state = reduceSearchState(this.state, { type: 'load-start', query });
		this.render();
		try {
			await this.client.init({ retry });
			if (this.destroyed || seq !== this.searchSeq) return;
			this.ready = true;
			const latestQuery = this.view.input.value.trim();
			const hits = latestQuery ? await this.client.search(latestQuery) : [];
			if (this.destroyed || seq !== this.searchSeq) return;
			this.state = reduceSearchState(this.state, { type: 'load-success', query: latestQuery, hits });
		} catch (error) {
			if (this.destroyed || seq !== this.searchSeq) return;
			const message = error instanceof Error ? error.message : '搜索索引加载失败';
			this.state = reduceSearchState(this.state, { type: 'load-error', query: this.view.input.value.trim(), message });
		}
		this.selectedIndex = -1;
		this.render();
	}

	private async runSearch(query: string) {
		if (!this.ready) {
			if (this.state.status !== 'loading' && this.state.status !== 'error') void this.loadIndex();
			return;
		}
		const seq = ++this.searchSeq;
		if (!query) {
			this.state = reduceSearchState(this.state, { type: 'search-complete', query: '', hits: [] });
			this.selectedIndex = -1;
			this.render();
			return;
		}
		try {
			const hits = await this.client.search(query);
			if (this.destroyed || seq !== this.searchSeq) return;
			this.state = reduceSearchState(this.state, { type: 'search-complete', query, hits });
		} catch (error) {
			if (this.destroyed || seq !== this.searchSeq) return;
			const message = error instanceof Error ? error.message : '搜索查询失败';
			this.state = reduceSearchState(this.state, { type: 'load-error', query, message });
		}
		this.selectedIndex = -1;
		this.render();
	}

	private render() {
		this.view.render(this.state, () => void this.loadIndex(true));
	}

	private resetAfterClose() {
		this.searchSeq += 1;
		this.state = reduceSearchState(this.state, { type: 'reset' });
		this.selectedIndex = -1;
		this.view.reset();
	}
}
