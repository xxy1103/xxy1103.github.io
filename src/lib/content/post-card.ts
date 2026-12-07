import type { BlogPost } from './blog';
import { stripMarkdownAndHtml } from './text';

export type PostCardTone = 'indigo' | 'lilac' | 'slate';

const CARD_TONES: readonly PostCardTone[] = ['indigo', 'lilac', 'slate'];

export function formatCompactDate(date: Date): string {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()} · ${month}.${day}`;
}

export function estimateReadingMinutes(body: string): number {
	const plain = stripMarkdownAndHtml(body || '');
	const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
	const latin = plain
		.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ')
		.trim()
		.split(/\s+/)
		.filter(Boolean).length;
	return Math.max(1, Math.ceil((cjk + latin) / 300));
}

export function getPrimaryLabel(post: BlogPost): string {
	const firstCategory = post.data.categories?.[0]?.trim();
	if (firstCategory) {
		return firstCategory;
	}
	const firstTag = post.data.tags?.[0]?.trim();
	if (firstTag) {
		return firstTag;
	}
	return '随笔';
}

function hashLabel(label: string): number {
	let hash = 0;
	for (let i = 0; i < label.length; i += 1) {
		hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
	}
	return hash;
}

export function getCardTone(label: string): PostCardTone {
	return CARD_TONES[hashLabel(label) % CARD_TONES.length];
}
