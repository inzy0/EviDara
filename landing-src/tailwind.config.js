/** @type {import('tailwindcss').Config} */
// Evidara · night reading room. One warm neutral ramp (unslop "warm" dark), one accent: Evidara coral.
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        coral: { DEFAULT: '#E8573B', ink: '#F07A62', deep: '#C2402A' },
        page: { 0: '#12110f', DEFAULT: '#161513', 1: '#1c1a18', 2: '#262421' },
        tx: { DEFAULT: '#efe9de', 2: '#aaa398', 3: '#8a847a' },
        pos: '#4cc38a',
      },
      fontFamily: {
        sans: ['Geist', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    },
  },
  plugins: [],
};
