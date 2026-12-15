import { useLocation } from "@kasperrt/smolter/preact";
import { ui, useExampleSource } from "@smolter/ui/preact";

const examples = import.meta.glob<string>(
  [
    "./examples/*.tsx.txt",
    "!./examples/about.tsx.txt",
    "!./examples/routes.tsx.txt",
  ],
  {
    eager: true,
    query: "?raw",
    import: "default",
  },
);
const sources = import.meta.glob<string>(
  [
    "./manual-routes.ts",
    "./examples/routes.tsx.txt",
    "./routes/**/*.ts",
    "!./routes/**/view.ts",
    "!./routes/docs.*/**",
  ],
  { query: "?raw", import: "default" },
);

export default function Source() {
  const [url] = useLocation();
  return ui.CodePanel(useExampleSource(url, examples, sources));
}
