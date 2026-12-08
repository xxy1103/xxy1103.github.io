const MORE_MARKERS = ['<!-- more -->', '{/* more */}'] as const;

function sliceBeforeMore(source: string): string {
	let earliest = -1;
	for (const marker of MORE_MARKERS) {
		const idx = source.indexOf(marker);
		if (idx >= 0 && (earliest < 0 || idx < earliest)) {
			earliest = idx;
		}
	}
	return earliest >= 0 ? source.slice(0, earliest) : source;
}

function trimToLength(text: string, maxLength: number): string {
	if (text.length <= maxLength) return text;
	const sliced = text.slice(0, Math.max(0, maxLength - 1)).trimEnd();
	return `${sliced}…`;
}

export function stripMarkdownAndHtml(text: string): string {
	return text
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
		.replace(/^[ \t]*import\s+(?:[\s\S]*?\s+from\s+)?['"][^'"]+['"];?[ \t]*$/gm, ' ')
		.replace(/^[ \t]*export\s+(?:default\s+|const\s+|let\s+|var\s+|function\s+|type\s+|interface\s+|\{)[^\n]*$/gm, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/^#{1,6}\s+/gm, '')
		.replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/`{1,3}[^`]*`{1,3}/g, ' ')
		.replace(/\*\*([^*]+)\*\*/g, '$1')
		.replace(/\*([^*]+)\*/g, '$1')
		.replace(/__([^_]+)__/g, '$1')
		.replace(/_([^_]+)_/g, '$1')
		.replace(/~~([^~]+)~~/g, '$1')
		.replace(/^\s*[-*+]\s+/gm, '')
		.replace(/^\s*>\s?/gm, '')
		.replace(/\s+/g, ' ')
		.trim();
}

export function extractExcerpt(body: string, maxLength = 150): string {
	const source = body || '';
	const beforeMore = sliceBeforeMore(source);
	const cleaned = stripMarkdownAndHtml(beforeMore);
	if (!cleaned) return '';
	return trimToLength(cleaned, maxLength);
}

export function extractSeoDescription(body: string, maxLength = 160): string {
	return extractExcerpt(body, maxLength);
}

