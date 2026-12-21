import daisyui from "daisyui";

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontSize: {
        xs: ["0.8125rem", { lineHeight: "1.2rem" }],
        sm: ["0.9375rem", { lineHeight: "1.45rem" }],
        base: ["1rem", { lineHeight: "1.6rem" }],
      },
      fontFamily: {
        sans: ['"Geist"', "system-ui", "sans-serif"],
        mono: ['"Geist Mono"', "ui-monospace", "monospace"],
      },
      colors: {
        ink: {
          950: "#0a0c10",
          900: "#0f1217",
          850: "#13171e",
          800: "#181d25",
          700: "#232a35",
          600: "#323b49",
        },
        pass: "#3ecfad",
        hold: "#f0655b",
        review: "#e3a53b",
        blocked: "#6f95ff",
        accent: "#7c9cff",
      },
    },
  },
  plugins: [daisyui],
  daisyui: {
    themes: [
      {
        meriguard: {
          primary: "#5b8cff",
          secondary: "#3ecfad",
          accent: "#e3a53b",
          neutral: "#181d25",
          "base-100": "#0f1217",
          "base-200": "#13171e",
          "base-300": "#232a35",
          info: "#6f95ff",
          success: "#3ecfad",
          warning: "#e3a53b",
          error: "#f0655b",
        },
      },
    ],
    logs: false,
  },
};
