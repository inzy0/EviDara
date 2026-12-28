/** @type {import('tailwindcss').Config} */
// Evidara · Studio glass (Mac-style, matches the app's default theme): deep navy, frosted panels, one blue accent, system font.
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        accent: { DEFAULT: '#3d8bff', ink: '#8dbbff', deep: '#2a6fe0' },
        bad: '#ff6b6b',
        page: { 0: 'rgba(9,13,30,.5)', DEFAULT: '#0c1124', 1: 'rgba(30,34,56,.62)', 2: 'rgba(255,255,255,.1)' },
        tx: { DEFAULT: '#f4f5f9', 2: '#b8bfcf', 3: '#8b93a7' },
        pos: '#4cc38a',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    },
  },
  plugins: [],
};
