// Remark 插件：自动移除正文中与 frontmatter.title 重复的首个一级标题（# Title）
// 避免文章页顶部 Editorial Header 与正文出现双标题，同时防止该标题重复进入右侧目录。

function extractNodeText(node) {
	if (!node) return '';
	if (typeof node.value === 'string') return node.value;
	if (Array.isArray(node.children)) {
		return node.children.map(extractNodeText).join('');
	}
	return '';
}

function normalizeTitle(text) {
	return String(text || '')
		.replace(/\s+/g, '')
		.trim()
		.toLowerCase();
}

export function remarkStripDuplicateTitle() {
	return (tree, file) => {
		const rawTitle = file?.data?.astro?.frontmatter?.title;
		const normalizedFrontmatterTitle = normalizeTitle(rawTitle);
		if (!normalizedFrontmatterTitle || !Array.isArray(tree?.children)) {
			return;
		}

		for (let i = 0; i < tree.children.length; i += 1) {
			const node = tree.children[i];
			if (node?.type !== 'heading' || node.depth !== 1) {
				continue;
			}
			const headingText = normalizeTitle(extractNodeText(node));
			if (headingText === normalizedFrontmatterTitle) {
				tree.children.splice(i, 1);
			}
			break;
		}
	};
}

export default remarkStripDuplicateTitle;
