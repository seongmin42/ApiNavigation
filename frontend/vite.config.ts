import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_API_MODE=http 이면 /api 요청을 2단계 백엔드(Spring Boot, :8080)로 프록시한다.
export default defineConfig({
  plugins: [react()],
  preview: { port: 5181 },
  server: {
    port: 5180,
    proxy: { '/api': 'http://localhost:8080' },
  },
});
