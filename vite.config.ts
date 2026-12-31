import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: shot: https://cdn.modrinth.com; font-src 'self' data:; connect-src https://api.modrinth.com; base-uri 'none'; form-action 'none'"

export default defineConfig({ base: './', plugins: [react(), { name: 'csp', apply: 'build', transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }] }], server: { port: 5196, strictPort: true } })
