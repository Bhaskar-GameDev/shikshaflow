/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',
        ink: { DEFAULT: '#1E3A8A', dark: '#172E6E', soft: '#E0E7FF' },
        // Each DEFAULT carries white button text and is used as text on white, so it must reach 4.5:1 (WCAG AA).
        // confirm and warn were #059669 (3.8:1) and #D97706 (3.2:1); each moved one shade darker (SF-42).
        confirm: { DEFAULT: '#047857', dark: '#065F46', soft: '#D1FAE5' },
        warn: { DEFAULT: '#B45309', dark: '#92400E', soft: '#FEF3C7' },
        danger: { DEFAULT: '#DC2626', dark: '#B91C1C', soft: '#FEE2E2' },
      },
      fontFamily: {
        sans: [
          'Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Noto Sans',
          'Noto Sans Devanagari', 'Noto Sans Telugu', 'Nirmala UI', 'sans-serif',
        ],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      keyframes: {
        cellCommit: {
          '0%': { backgroundColor: '#6EE7B7' },
          '60%': { backgroundColor: '#A7F3D0' },
          '100%': { backgroundColor: 'transparent' },
        },
        cellUndo: {
          '0%': { backgroundColor: '#FCA5A5' },
          '100%': { backgroundColor: 'transparent' },
        },
        micRing: {
          '0%': { transform: 'scale(1)', opacity: '0.55' },
          '100%': { transform: 'scale(1.7)', opacity: '0' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '25%': { transform: 'translateX(-6px)' },
          '75%': { transform: 'translateX(6px)' },
        },
        slideUp: {
          '0%': { transform: 'translateY(8px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
      },
      animation: {
        cellCommit: 'cellCommit 2.6s ease-out 1',
        cellUndo: 'cellUndo 2.2s ease-out 1',
        micRing: 'micRing 1.3s ease-out infinite',
        slideUp: 'slideUp 0.22s ease-out 1',
      },
    },
  },
  plugins: [],
};
