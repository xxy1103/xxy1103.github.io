// @ts-check

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import remarkBlockquoteLineBreaks from './src/plugins/remark-blockquote-line-breaks.mjs';
import remarkHexoImages from './src/plugins/remark-hexo-images.mjs';
import remarkStripDuplicateTitle from './src/plugins/remark-strip-duplicate-title.mjs';
import remarkMath from 'remark-math';
import rehypeCodeBlocks from './src/plugins/rehype-code-blocks.mjs';
import rehypeImageCaptions from './src/plugins/rehype-image-captions.mjs';
import rehypeKatex from 'rehype-katex';
import rehypeLazyImages from './src/plugins/rehype-lazy-images.mjs';
import rehypeResponsiveTables from './src/plugins/rehype-responsive-tables.mjs';
import { siteUrl } from './src/config/site';

/** @type {Record<string, string>} */
const PAGEFIND_MIME_TYPES = {
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.wasm': 'application/wasm',
};

/** @returns {import('vite').Plugin} */
function servePagefindInDevPlugin() {
	const pagefindDir = path.resolve(process.cwd(), 'dist/pagefind');
	return {
		name: 'serve-pagefind-in-dev',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use('/pagefind', (req, res, next) => {
				if (req.method !== 'GET' && req.method !== 'HEAD') return next();
				let urlPath = '/';
				try {
					urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
				} catch {
					res.statusCode = 400;
					res.end();
					return;
				}
				const relPath = urlPath.replace(/^\/+/, '');
				const filePath = path.resolve(pagefindDir, relPath);
				if (!filePath.startsWith(pagefindDir + path.sep) && filePath !== pagefindDir) {
					res.statusCode = 403;
					res.end();
					return;
				}
				if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
					return next();
				}
				const ext = path.extname(filePath).toLowerCase();
				res.setHeader('Content-Type', PAGEFIND_MIME_TYPES[ext] ?? 'application/octet-stream');
				fs.createReadStream(filePath).pipe(res);
			});
		},
	};
}

/**
 * In Astro 6 / Vite 6 dev mode, invalidate client/environment virtual `?astro&` modules
 * when an `.astro` file changes so hard refreshes never serve stale `__vite__updateStyle` CSS.
 * @returns {import('vite').Plugin}
 */
function invalidateAstroStyleModulesPlugin() {
	return {
		name: 'invalidate-astro-style-modules',
		apply: 'serve',
		configureServer(server) {
			server.watcher.on('change', (file) => {
				if (!file.endsWith('.astro')) return;
				const normalizedFile = path.resolve(file).split(path.sep).join('/');
				const prefix = `${normalizedFile}?astro&`;
				const environments = /** @type {Record<string, { moduleGraph?: { idToModuleMap?: Map<string, any>; invalidateModule?: (mod: any) => void } }>} */ (
					/** @type {unknown} */ (server.environments ?? {})
				);

				for (const env of Object.values(environments)) {
					const moduleGraph = env?.moduleGraph;
					if (!moduleGraph?.idToModuleMap || !moduleGraph.invalidateModule) continue;
					for (const [id, mod] of moduleGraph.idToModuleMap) {
						if (id.startsWith(prefix)) {
							moduleGraph.invalidateModule(mod);
						}
					}
				}
			});
		},
	};
}

/** @returns {import('vite').Plugin} */
function patchKatexFontDisplayPlugin() {
	return {
		name: 'patch-katex-font-display',
		apply: 'build',
		/** @param {import('rollup').NormalizedOutputOptions} _options @param {Record<string, import('rollup').OutputAsset | import('rollup').OutputChunk>} bundle */
		generateBundle(_options, bundle) {
			let foundKatexCss = false;
			let replacedOccurrences = 0;

			for (const [fileName, output] of Object.entries(bundle)) {
				if (output.type !== 'asset' || !fileName.endsWith('.css')) continue;

				const css =
					typeof output.source === 'string'
						? output.source
						: new TextDecoder().decode(output.source);

				if (!css.includes('font-family:KaTeX_Main')) continue;
				foundKatexCss = true;

				const matches = css.match(/font-display:block/g);
				if (!matches) continue;

				replacedOccurrences += matches.length;
				output.source = css.replaceAll('font-display:block', 'font-display:swap');
			}

			if (foundKatexCss && replacedOccurrences === 0) {
				this.warn(
					'[patch-katex-font-display] Found KaTeX CSS, but no `font-display:block` was replaced. KaTeX upstream CSS format may have changed.',
				);
			}
		},
	};
}

/**
 * Hash all local Markdown remark/rehype plugin sources so Astro invalidates
 * its `.astro/data-store.json` cache automatically whenever a plugin changes.
 * @returns {string}
 */
function computeMarkdownPluginsDigest() {
	const pluginsDir = fileURLToPath(new URL('./src/plugins', import.meta.url));
	const pluginFiles = fs
		.readdirSync(pluginsDir)
		.filter((name) => name.endsWith('.mjs'))
		.sort();
	const hash = crypto.createHash('sha256');
	for (const fileName of pluginFiles) {
		hash.update(fileName);
		hash.update('\0');
		hash.update(fs.readFileSync(path.join(pluginsDir, fileName)));
		hash.update('\0');
	}
	return hash.digest('hex').slice(0, 12);
}

const markdownPluginsDigest = computeMarkdownPluginsDigest();

// https://astro.build/config
export default defineConfig({
	site: siteUrl,
	integrations: [
		mdx({ gfm: true }),
		sitemap({
			filter: (page) => {
				const pathname = new URL(page).pathname;
				if (pathname === '/tags/' || pathname.startsWith('/tags/')) return false;
				if (/^\/blog\/page\/\d+\/?$/.test(pathname)) return false;
				return true;
			},
		}),
	],
	markdown: {
		// 支持 Hexo 相对图片路径 image/xxx/ 自动转换为 /image/xxx/，并移除正文重复的一级标题
		remarkPlugins: [remarkStripDuplicateTitle, remarkHexoImages, remarkMath, remarkBlockquoteLineBreaks],
		// 使用 KaTeX 渲染数学公式，代码框包装，图片懒加载
		rehypePlugins: [
			rehypeKatex,
			[rehypeCodeBlocks, { cacheKey: markdownPluginsDigest }],
			rehypeLazyImages,
			rehypeImageCaptions,
			rehypeResponsiveTables,
		],
		// 使用双主题支持代码高亮
		shikiConfig: {
			themes: {
				light: 'github-light',
				dark: 'github-dark',
			},
			wrap: true,
		},
	},
	vite: {
		plugins: [
			patchKatexFontDisplayPlugin(),
			servePagefindInDevPlugin(),
			invalidateAstroStyleModulesPlugin(),
		],
	},
});

