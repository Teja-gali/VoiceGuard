/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: 'rgb(var(--vg-brand-50) / <alpha-value>)',
          100: 'rgb(var(--vg-brand-100) / <alpha-value>)',
          200: 'rgb(var(--vg-brand-200) / <alpha-value>)',
          300: 'rgb(var(--vg-brand-300) / <alpha-value>)',
          400: 'rgb(var(--vg-brand-400) / <alpha-value>)',
          500: 'rgb(var(--vg-brand-500) / <alpha-value>)',
          600: 'rgb(var(--vg-brand-600) / <alpha-value>)',
          700: 'rgb(var(--vg-brand-700) / <alpha-value>)',
          800: 'rgb(var(--vg-brand-800) / <alpha-value>)',
          900: 'rgb(var(--vg-brand-900) / <alpha-value>)',
          950: 'rgb(var(--vg-brand-950) / <alpha-value>)',
        },
        mint: 'rgb(var(--vg-brand-300) / <alpha-value>)',
        ink: {
          DEFAULT: 'rgb(var(--vg-ink) / <alpha-value>)',
          800: 'rgb(var(--vg-ink-800) / <alpha-value>)',
          700: 'rgb(var(--vg-ink-700) / <alpha-value>)',
          600: 'rgb(var(--vg-ink-600) / <alpha-value>)',
        },
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        logo: ['Orbitron', '"Space Grotesk"', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 24px rgb(var(--vg-brand-500) / 0.35)',
        'glow-lg': '0 0 48px rgb(var(--vg-brand-500) / 0.48)',
        card: '0 8px 30px rgba(0,0,0,0.28)',
      },
      backgroundImage: {
        'grid-dark':
          'linear-gradient(rgb(var(--vg-brand-500) / 0.06) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--vg-brand-500) / 0.06) 1px, transparent 1px)',
      },
      keyframes: {
        float: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        'pulse-glow': {
          '0%,100%': { opacity: '0.4' },
          '50%': { opacity: '0.9' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        float: 'float 6s ease-in-out infinite',
        'pulse-glow': 'pulse-glow 4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
