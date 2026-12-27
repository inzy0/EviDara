/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        coral: { DEFAULT: '#E8573B', soft: '#FF8A6B', deep: '#B8391F' },
        violet: { DEFAULT: '#7C5CFF', soft: '#B69CFF', deep: '#3B2A7A' },
        ink: { DEFAULT: '#0B0A12', 2: '#13111D', 3: '#1C1930' },
        bone: '#F2EFE8', mute: '#A9A4BC',
      },
      fontFamily: {
        display: ['Unbounded', 'system-ui', 'sans-serif'],
        serif: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: { '4xl': '2rem', '5xl': '2.75rem' },
    },
  },
  plugins: [],
};
