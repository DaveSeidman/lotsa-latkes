import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/lotsa-latkes/' : '/',
  plugins: [
    react(),
    {
      name: 'latke-poll',
      async configureServer(server) {
        const { createPollHandler } = await import('./server/poll.mjs');
        server.middlewares.use(createPollHandler());
      },
      async configurePreviewServer(server) {
        const { createPollHandler } = await import('./server/poll.mjs');
        server.middlewares.use(createPollHandler());
      },
    },
  ],
}));
