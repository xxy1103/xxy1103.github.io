import { normalizeSearchText } from '../../lib/search/text';
import type { ArticleNavigationController } from '../toc/controller';

interface CharacterLocation {
	node: Text;
	start: number;
	end: number;
}

interface NormalizedTextMap {
	text: string;
	locations: CharacterLocation[];
}

let cleanupCurrentLanding: (() => void) | null = null;

function isIgnoredTextNode(node: Text): boolean {
	const parent = node.parentElement;
	return Boolean(
		parent?.closest('script, style, button, .code-toolbar, .line-numbers, .last-updated-on, .pdf-print-heading'),
	);
}

function collectTextNodes(root: HTMLElement): Text[] {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	let current = walker.nextNode();
	while (current) {
		const text = current as Text;
		if (text.data && !isIgnoredTextNode(text)) nodes.push(text);
		current = walker.nextNode();
	}
	return nodes;
}

function appendNormalizedCharacter(
	output: string[],
	locations: CharacterLocation[],
	character: string,
	location: CharacterLocation,
) {
	if (/\s/u.test(character)) {
		if (output.length === 0 || output.at(-1) === ' ') return;
		output.push(' ');
		locations.push(location);
		return;
	}
	output.push(character.toLocaleLowerCase());
	locations.push(location);
}

function createNormalizedTextMap(nodes: Text[]): NormalizedTextMap {
	const output: string[] = [];
	const locations: CharacterLocation[] = [];
	for (const node of nodes) {
		for (let offset = 0; offset < node.data.length;) {
			const codePoint = node.data.codePointAt(offset);
			if (codePoint === undefined) break;
			const sourceCharacter = String.fromCodePoint(codePoint);
			const end = offset + sourceCharacter.length;
			for (const normalizedCharacter of sourceCharacter.normalize('NFKC')) {
				appendNormalizedCharacter(output, locations, normalizedCharacter, { node, start: offset, end });
			}
			offset = end;
		}
	}
	return { text: output.join(''), locations };
}

function highlightRange(map: NormalizedTextMap, start: number, length: number): HTMLElement[] {
	const selected = map.locations.slice(start, start + length);
	const groups = new Map<Text, { start: number; end: number }>();
	for (const location of selected) {
		const group = groups.get(location.node);
		if (group) {
			group.start = Math.min(group.start, location.start);
			group.end = Math.max(group.end, location.end);
		} else {
			groups.set(location.node, { start: location.start, end: location.end });
		}
	}

	const marks: HTMLElement[] = [];
	for (const [node, range] of Array.from(groups.entries()).reverse()) {
		if (!node.isConnected || range.start === range.end) continue;
		const selection = document.createRange();
		selection.setStart(node, range.start);
		selection.setEnd(node, range.end);
		const mark = document.createElement('mark');
		mark.className = 'search-landing-highlight';
		selection.surroundContents(mark);
		marks.push(mark);
	}
	return marks.reverse();
}

function removeMarks(marks: HTMLElement[]) {
	for (const mark of marks) {
		if (!mark.parentNode) continue;
		const parent = mark.parentNode;
		mark.replaceWith(document.createTextNode(mark.textContent ?? ''));
		parent.normalize();
	}
}

function prefersReducedMotion() {
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function findOffsetForHeading(map: NormalizedTextMap, heading: HTMLElement): number {
	const index = map.locations.findIndex((location) => {
		if (heading.contains(location.node)) return true;
		return Boolean(heading.compareDocumentPosition(location.node) & Node.DOCUMENT_POSITION_FOLLOWING);
	});
	return index >= 0 ? index : 0;
}

function findMatchInMap(map: NormalizedTextMap, candidates: string[], startOffset: number): { start: number; length: number } | null {
	for (const candidate of candidates) {
		const afterHash = startOffset > 0 ? map.text.indexOf(candidate, startOffset) : -1;
		if (afterHash >= 0) return { start: afterHash, length: candidate.length };
	}
	for (const candidate of candidates) {
		const fromTop = map.text.indexOf(candidate);
		if (fromTop >= 0) return { start: fromTop, length: candidate.length };
	}
	return null;
}

export function setupSearchLanding(navigation: ArticleNavigationController | null) {
	cleanupCurrentLanding?.();
	cleanupCurrentLanding = null;

	const params = new URLSearchParams(window.location.search);
	const rawQuery = (params.get('match') ?? params.get('search') ?? '').trim();
	if (!rawQuery || !navigation) return;

	const prose = document.querySelector<HTMLElement>('article .prose');
	if (!prose) return;

	let hashId = '';
	try {
		hashId = window.location.hash ? decodeURIComponent(window.location.hash.slice(1)) : '';
	} catch {
		hashId = '';
	}
	const headingEl = hashId ? document.getElementById(hashId) : null;
	const headingTarget = headingEl && prose.contains(headingEl) ? headingEl : null;

	const normalizedFull = normalizeSearchText(rawQuery).toLocaleLowerCase();
	const tokenCandidates = normalizedFull.split(/\s+/u).filter(Boolean).sort((a, b) => b.length - a.length);
	const candidates = Array.from(new Set([normalizedFull, ...tokenCandidates])).filter(Boolean);
	if (candidates.length === 0) return;

	const map = createNormalizedTextMap(collectTextNodes(prose));
	const startOffset = headingTarget ? findOffsetForHeading(map, headingTarget) : 0;
	const matched = findMatchInMap(map, candidates, startOffset);

	const marks = matched ? highlightRange(map, matched.start, matched.length) : [];
	const scrollTarget = marks[0] ?? headingTarget;
	if (!scrollTarget) return;

	const abortController = new AbortController();
	const behavior = prefersReducedMotion() ? 'instant' : 'smooth';
	const startFrame = requestAnimationFrame(() => void navigation.navigate(scrollTarget, { behavior }));
	const markTimer = window.setTimeout(() => removeMarks(marks), 4000);

	const cleanup = () => {
		abortController.abort();
		cancelAnimationFrame(startFrame);
		window.clearTimeout(markTimer);
		removeMarks(marks);
		if (cleanupCurrentLanding === cleanup) cleanupCurrentLanding = null;
	};
	document.addEventListener('astro:before-swap', cleanup, { once: true, signal: abortController.signal });
	cleanupCurrentLanding = cleanup;
}
