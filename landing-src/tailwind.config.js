/** @type {import('tailwindcss').Config} */
// Evidara · Studio glass (Mac-style, matches the app): frosted panels, one blue accent, system font. The colours are CSS
// variables (src/index.css) so the page follows the device: dark by default, light under prefers-color-scheme: light.
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        accent: { DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)', ink: 'rgb(var(--c-accent-ink) / <alpha-value>)' },
        bad: 'rgb(var(--c-bad) / <alpha-value>)',
        warn: 'rgb(var(--c-warn) / <alpha-value>)',
        page: { 0: 'var(--c-page-0)', DEFAULT: 'rgb(var(--c-page) / <alpha-value>)', 1: 'var(--c-page-1)', 2: 'var(--c-page-2)' },
        tx: { DEFAULT: 'rgb(var(--c-tx) / <alpha-value>)', 2: 'rgb(var(--c-tx-2) / <alpha-value>)', 3: 'rgb(var(--c-tx-3) / <alpha-value>)' },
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
