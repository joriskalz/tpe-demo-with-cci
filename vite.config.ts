import { defineConfig } from 'vite'
export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'redirect.html', 'architektur/index.html', 'architektur/details/index.html'] } }
})
