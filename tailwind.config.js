/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // The register-ledger palette from the UI flows: ink on ruled paper.
        canvas: '#F2F4FD', // --ledger: screen background
        paper: '#FFFFFF',
        rule: '#BFC5EE', // ledger ruling: hairlines, quiet borders
        board: { DEFAULT: '#1A1D69', text: '#CFD3FA' },
        ink: {
          DEFAULT: '#2A2EA6', // register ink: primary
          dark: '#1F2380', // pressed/hover ink
          deep: '#12143F', // text, strong rules
          mid: '#555A8C', // secondary text
          soft: '#E6E8FB', // tinted surfaces
        },
        // Saved: the headmaster's green pen. DEFAULT carries white text (5.0:1).
        confirm: { DEFAULT: '#0A7A45', dark: '#075A33', soft: '#DAF2E4' },
        // Warnings and earlier-day. Amber carries ink-deep text, never white; `dark` is the
        // readable amber for text on white/soft (8.6:1).
        warn: { DEFAULT: '#F4B000', dark: '#664000', soft: '#FFEFC0' },
        // Blockers and absent. DEFAULT carries white text (6.6:1).
        danger: { DEFAULT: '#C1122F', dark: '#9A0E26', soft: '#FBE0E4' },
        // The app's many slate-* grays, re-inked: every neutral now carries the register's blue
        // undertone, so untouched components fall into the same palette.
        slate: {
          50: '#F2F4FD',
          100: '#E6E8FB',
          200: '#D9DCF5',
          300: '#BFC5EE',
          400: '#8A8FBE',
          500: '#6B70A0',
          600: '#555A8C',
          700: '#3A3F73',
          800: '#23265C',
          900: '#12143F',
        },
      },
      fontFamily: {
        sans: [
          'Anek Latin', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Noto Sans',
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
          '0%': { transform: 'scale(0.94)', opacity: '0.75' },
          '100%': { transform: 'scale(1.38)', opacity: '0' },
        },
        spinSlow: { to: { transform: 'rotate(360deg)' } },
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
        micRing: 'micRing 1.5s ease-out infinite',
        spinSlow: 'spinSlow 4s linear infinite',
        slideUp: 'slideUp 0.22s ease-out 1',
      },
    },
  },
  plugins: [],
};
