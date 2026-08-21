import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#101420",
        slate: "#1A1F2E",
        rule: "#2A3142",
        bone: "#E8E9ED",
        haze: "#8A92A6",
        indigo: "#7C6AF5",
        jade: "#2DD4A7",
        ember: "#F26D5B",
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        body: ["var(--font-body)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      borderRadius: { card: "16px" },
    },
  },
  plugins: [],
} satisfies Config;
