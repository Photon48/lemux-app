// web/app/style.css's variables by name, put in by build.mjs
declare const __LEMUX_COLORS__: Record<
  "light" | "dark",
  Record<
    | "bg"
    | "panel"
    | "line"
    | "ink"
    | "ink-2"
    | "accent"
    | "accent-soft"
    | "warn"
    | "bad"
    | "mark"
    | "mark-ink"
    | "add"
    | "del",
    string
  >
>;

declare module "lemux-colors.css";
declare module "*.woff2" {
  const url: string;
  export default url;
}
// asked for by code that also runs in Node, which this never does
declare const process: { env: Record<string, string | undefined> };
declare const Buffer: { from(data: any, encoding?: string): any };

interface ImportMeta {
  readonly env: Record<string, any>;
}
