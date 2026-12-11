import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    resolve(__dirname, "index.html"),
    resolve(__dirname, "src/**/*.{vue,js,ts,jsx,tsx}"),
  ],
  theme: {
    extend: {
      // Font utilities are defined in src/styles/tailwind.css @layer base.
      // They reference slot CSS variables (--font-title, --font-heading,
      // --font-body, --font-mono) emitted by buildFontVariables() in
      // src/utils/font-variables.ts. Configuring them here would create
      // a second source of truth that can drift.
      colors: {
        // OIML SMART ink ramp and surfaces — kept in step with the @theme
        // block in src/styles/tailwind.css (the live Tailwind v4 config);
        // anchored on site-shell tokens.css.
        ink: {
          DEFAULT: '#0a1628',
          50: '#f0f3f8',
          100: '#ebe3d2',
          200: '#ddd2bd',
          300: '#5c6880',
          400: '#516176',
          500: '#3a4a63',
          600: '#2d3e59',
          700: '#1d2f4d',
          800: '#0a1628',
          900: '#060e1c',
        },
        surface: {
          DEFAULT: '#faf6ee',
          alt: '#f5ede0',
          raised: '#ffffff',
        },
      },
    },
  },
  plugins: [],
}
