/** @type {import('tailwindcss').Config} */
export default {
	darkMode: "class",
	content: ["./src/**/*.{html,js,svelte,ts}"],
	theme: {
		extend: {
			colors: {
				rose: {
					50: "#fdf6f8",
					100: "#fae9ee",
					200: "#f4d2dc",
					300: "#eab0c1",
					400: "#d9839e",
					500: "#b94f71",
					600: "#a03f60",
					700: "#843350",
					800: "#6a2a42",
					900: "#552338",
					950: "#3a1625"
				},
				gray: {
					50: "#f8f6f7",
					100: "#f1ecef",
					200: "#e3dbdf",
					300: "#ccbfc6",
					400: "#94818c",
					500: "#78656f",
					600: "#5e4c56",
					700: "#473942",
					800: "#2f252c",
					900: "#1e161c",
					950: "#120d11"
				},
				sage: {
					50: "#f3f8f4",
					100: "#e6f1ea",
					200: "#cce1d2",
					300: "#a3c7af",
					400: "#77a789",
					500: "#568b69",
					600: "#416f53",
					700: "#345842",
					800: "#2a4736",
					900: "#22392c",
					950: "#13251a"
				}
			},
			boxShadow: {
				soft: "0 1px 2px rgba(85, 35, 56, 0.04), 0 10px 30px -16px rgba(85, 35, 56, 0.16)",
				lift: "0 2px 6px rgba(85, 35, 56, 0.06), 0 18px 40px -20px rgba(85, 35, 56, 0.22)"
			},
			typography: {
				DEFAULT: {
					css: {
						pre: false,
						code: false,
						"pre code": false,
						"code::before": false,
						"code::after": false
					}
				}
			}
		}
	},
	plugins: [require("@tailwindcss/typography")]
};
