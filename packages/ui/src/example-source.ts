import { safeWrapAsync } from "@smolter/core";
import type { CodePanelProps, UseEffect, UseState } from "./types";

type Load = () => Promise<string>;
interface Source {
  load: Load;
  text: string;
}

// Only the example tab is visible during SSR. Read the other files on demand
// and ignore completions for a tab or route the user has already left.
export function createExampleSource(useState: UseState, useEffect: UseEffect) {
  return function useExampleSource(
    url: string,
    examples: Record<string, string>,
    sources: Record<string, Load>,
  ): CodePanelProps {
    const [selected, select] = useState("Example");
    const [loaded, setLoaded] = useState<Source | undefined>(undefined);
    const path = url.split(/[?#]/)[0].replace(/\/$/, "") || "/";
    const route = routeName(path);
    const prefix = `./routes/${route}/`;
    const tabs: Partial<Record<string, Load>> = {
      "Manual routes": sources["./manual-routes.ts"],
      "File routes": sources["./examples/routes.tsx.txt"],
    };
    for (const [file, load] of Object.entries(sources))
      if (file.startsWith(prefix)) tabs[file.slice(prefix.length)] = load;
    const load = tabs[selected];
    useEffect(() => {
      if (!load) return;
      let active = true;
      const read = async () => {
        const { data } = await safeWrapAsync(load);
        if (active) setLoaded({ load, text: data ?? "Source unavailable." });
      };
      void read();
      return () => {
        active = false;
      };
    }, [load]);
    const files: Record<string, string> = {
      Example: examples[`./examples/${route}.tsx.txt`],
    };
    for (const name of Object.keys(tabs))
      files[name] =
        loaded && loaded.load === tabs[name] ? loaded.text : "Loading…";
    return { files, active: load ? selected : "Example", select };
  };
}

function routeName(path: string) {
  if (path === "/examples/counter") return "examples.counter";
  if (path === "/tasks") return "tasks._index";
  if (path === "/tasks/search") return "tasks.search";
  if (path.startsWith("/tasks/")) return "tasks.$id";
  return "_index";
}
