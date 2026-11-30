/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        cream: '#F4F1EC',
        sand: '#FBF9F6',
        ink: '#211A16',
        cocoa: { DEFAULT: '#2B1D18', 700: '#3D2A23', 500: '#6B544A', text: '#D9CCC4', soft: '#CDBFB6', light: '#F7EFE9' },
        berry: { DEFAULT: '#B8295E', dark: '#8E1F48', soft: '#FBE7EF', ink: '#7E1C42', nav: '#F2A7C3', bar: '#E9A0B8' },
        muted: '#6B5F57',
        body: '#4F443D',
        line: { DEFAULT: '#E4DDD4', strong: '#D9D0C5', soft: '#EFE9E2', faint: '#F1ECE6' },
        off: '#B9AFA8',
        ok: { DEFAULT: '#1E7A4C', ink: '#15593A', soft: '#E3F2EA', pale: '#F1F9F4', line: '#CFE6D9' },
        bad: { DEFAULT: '#C0392B', ink: '#8C1D16', soft: '#FBE4E2' },
        warn: { soft: '#FFF3DB', ink: '#5C3900', line: '#E5C77F', orange: '#D4621A', peach: '#FFE7CC', brown: '#7A3E00' },
        info: { DEFAULT: '#1F5FBF', soft: '#EAF1FB', ink: '#173E78' },
        pix: '#0F6E78',
        credit: '#5B3FA8',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque"', 'Inter', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
