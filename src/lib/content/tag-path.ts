/**
 * Build the canonical tag filter URL on the `/tags/` archive page.
 *
 * All tag links resolve to `/tags/#<encoded-tag>` (or `/tags/` if empty) so
 * filtering happens consistently via the client-side hash state on `/tags/`.
 */
export function getTagPath(tag: string): string {
	const normalized = tag.trim();
	return normalized ? `/tags/#${encodeURIComponent(normalized)}` : '/tags/';
}
