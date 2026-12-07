const loadedStylesheets = new Set<string>();
const pendingStylesheets = new Map<string, Promise<void>>();
const loadedScripts = new Set<string>();
const pendingScripts = new Map<string, Promise<void>>();
const executedInlineScripts = new Set<string>();

let seededInitialAssets = false;

function hashScriptText(text: string): string {
	let hash = 2166136261;
	for (let i = 0; i < text.length; i += 1) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return `${text.length}:${hash >>> 0}`;
}

function isExecutableScriptType(typeAttr: string | null): boolean {
	if (!typeAttr) return true;
	const normalized = typeAttr.trim().toLowerCase();
	return (
		normalized === 'module' ||
		normalized === 'text/javascript' ||
		normalized === 'application/javascript'
	);
}

function normalizePathnameSearch(rawUrl: string): string | null {
	try {
		const resolved = new URL(rawUrl, window.location.origin);
		return `${resolved.pathname}${resolved.search}`;
	} catch {
		return null;
	}
}

export function seedLoadedAssets(): void {
	if (seededInitialAssets) return;
	seededInitialAssets = true;

	document.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"]').forEach((link) => {
		const key = normalizePathnameSearch(link.getAttribute('href') ?? '');
		if (key) loadedStylesheets.add(key);
	});

	document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]').forEach((script) => {
		const key = normalizePathnameSearch(script.getAttribute('src') ?? '');
		if (key) loadedScripts.add(key);
	});

	const appView = document.getElementById('app-view');
	appView?.querySelectorAll<HTMLScriptElement>('script').forEach((script) => {
		if (script.src || !isExecutableScriptType(script.getAttribute('type'))) return;
		const code = script.textContent?.trim();
		if (code) executedInlineScripts.add(hashScriptText(code));
	});
}

export function activateViewInlineScripts(container: HTMLElement): void {
	seedLoadedAssets();
	container.querySelectorAll<HTMLScriptElement>('script').forEach((oldScript) => {
		if (oldScript.src || !isExecutableScriptType(oldScript.getAttribute('type'))) return;
		const code = oldScript.textContent?.trim();
		if (!code) return;

		const key = hashScriptText(code);
		if (executedInlineScripts.has(key)) {
			oldScript.remove();
			return;
		}

		executedInlineScripts.add(key);
		const freshScript = document.createElement('script');
		for (const attr of Array.from(oldScript.attributes)) {
			freshScript.setAttribute(attr.name, attr.value);
		}
		freshScript.textContent = oldScript.textContent;
		oldScript.replaceWith(freshScript);
	});
}

function loadStylesheetOnce(hrefPath: string, extraAttr?: Record<string, string>): Promise<void> {
	seedLoadedAssets();
	if (loadedStylesheets.has(hrefPath)) return Promise.resolve();

	const existing = pendingStylesheets.get(hrefPath);
	if (existing) return existing;

	const promise = new Promise<void>((resolve) => {
		const link = document.createElement('link');
		link.rel = 'stylesheet';
		link.href = hrefPath;
		if (extraAttr) {
			for (const [k, v] of Object.entries(extraAttr)) {
				link.setAttribute(k, v);
			}
		}

		const finish = () => {
			loadedStylesheets.add(hrefPath);
			pendingStylesheets.delete(hrefPath);
			resolve();
		};

		link.addEventListener('load', finish, { once: true });
		link.addEventListener('error', finish, { once: true });
		document.head.appendChild(link);
	});

	pendingStylesheets.set(hrefPath, promise);
	return promise;
}

function loadModuleScriptOnce(srcPath: string): Promise<void> {
	seedLoadedAssets();
	if (loadedScripts.has(srcPath)) return Promise.resolve();

	const existing = pendingScripts.get(srcPath);
	if (existing) return existing;

	const promise = import(/* @vite-ignore */ srcPath)
		.then(() => {
			loadedScripts.add(srcPath);
			pendingScripts.delete(srcPath);
		})
		.catch(() => {
			pendingScripts.delete(srcPath);
		});

	pendingScripts.set(srcPath, promise);
	return promise;
}

export function getKatexStylesheetHref(): string | null {
	const meta = document.querySelector<HTMLMetaElement>('meta[name="ulbo-katex-css"]');
	const content = meta?.content?.trim();
	return content ? normalizePathnameSearch(content) : null;
}

export async function ensureKatexStylesheet(): Promise<void> {
	const href = getKatexStylesheetHref();
	if (!href) return;
	await loadStylesheetOnce(href, { 'data-katex-css': 'true' });
}

export async function ensurePageAssets(
	stylesheets: readonly string[],
	moduleScripts: readonly string[],
): Promise<void> {
	const tasks: Promise<void>[] = [];
	for (const href of stylesheets) {
		tasks.push(loadStylesheetOnce(href));
	}
	for (const src of moduleScripts) {
		tasks.push(loadModuleScriptOnce(src));
	}
	if (tasks.length > 0) {
		await Promise.all(tasks);
	}
}
