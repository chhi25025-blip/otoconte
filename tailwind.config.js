/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#16171a',
          panel: '#1f2126',
          card: '#272a30',
          border: '#353841',
          hover: '#31353e',
          accent: '#f59e0b',
          cyan: '#38bdf8',
        }
      }
    },
  },
  plugins: [],
}
