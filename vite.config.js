import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// https://vitejs.dev/config/
export default defineConfig({
	// 使用相对路径，便于部署到 Tomcat / JBoss 的子路径（如 /impact-analysis/）
	base: './',
	server: {
		open: true,
		// 8080 留给 SOLVENT Insight 后端，本项目固定使用 5288，被占用时直接报错，不自动顺延
		port: 5288,
		strictPort: true,
		host: '0.0.0.0',
		// 影响分析接口（设计文档 09）：开发时转发到 P0 模拟服务 `npm run mock:impact`
		proxy: {
			'/api/impact': `http://localhost:${process.env.IMPACT_PORT || 5289}`
		}
	},
	plugins: [vue()],
	define: {
		// Disable Options API support
		// https://github.com/vuejs/core/tree/main/packages/vue#bundler-build-feature-flags
		__VUE_OPTIONS_API__: false
	},
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url))
		}
	},
	build: {
		chunkSizeWarningLimit: 750
	}
});
