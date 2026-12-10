import { builtinModules } from 'node:module'
import { defineConfig } from 'vite'

// The node half, as one ESM file. An installed plugin is a bare directory with no node_modules, so
// everything but Node's own builtins is inlined. There are no runtime dependencies today; the config
// stays this shape so adding one does not quietly ship a bare import.
export default defineConfig({
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: false,
    minify: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: 'src/node/index.ts',
      external: (id) => builtinModules.includes(id.replace(/^node:/, '')),
      output: { format: 'es', entryFileNames: 'node.js', codeSplitting: false },
    },
  },
})
