import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        nyx: {
          bg: "#F7F8FA",
          surface: "#FFFFFF",
          subtle: "#F1F3F6",
          text: "#172033",
          muted: "#64748B",
          border: "#E5E7EB",
          accent: "#635BFF",
          "accent-hover": "#5249F5",
          success: "#16A36A",
          warning: "#D97706",
          danger: "#DC4545",
          "dev-bg": "#0F172A",
          "dev-surface": "#1E293B",
        },
        background: "#F7F8FA",
        foreground: "#172033",
        card: {
          DEFAULT: "#FFFFFF",
          foreground: "#172033",
        },
        popover: {
          DEFAULT: "#FFFFFF",
          foreground: "#172033",
        },
        primary: {
          DEFAULT: "#635BFF",
          foreground: "#FFFFFF",
        },
        secondary: {
          DEFAULT: "#F1F3F6",
          foreground: "#172033",
        },
        muted: {
          DEFAULT: "#F1F3F6",
          foreground: "#64748B",
        },
        accent: {
          DEFAULT: "#635BFF",
          foreground: "#FFFFFF",
        },
        destructive: {
          DEFAULT: "#DC4545",
          foreground: "#FFFFFF",
        },
        border: "#E5E7EB",
        input: "#E5E7EB",
        ring: "#635BFF",
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      borderRadius: {
        lg: "0.625rem",
        md: "0.5rem",
        sm: "0.375rem",
      },
      boxShadow: {
        nyx: "0 1px 2px 0 rgba(15, 23, 42, 0.04)",
        "nyx-md": "0 4px 12px -2px rgba(15, 23, 42, 0.07), 0 1px 3px 0 rgba(15, 23, 42, 0.04)",
      },
    },
  },
  plugins: [animate],
};

export default config;
