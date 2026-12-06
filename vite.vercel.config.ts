// The Sites build goes through the Cloudflare plugin and produces a Worker.
// Vercel serves the client bundle from its CDN and runs the API as a function,
// so this build is the same React app without the Worker step.
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist-vercel', emptyOutDir: true },
})
