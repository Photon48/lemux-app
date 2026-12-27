// Regions: loops the person draws around part of the canvas, each with a name. A region is an
// ordinary line of the drawing, closed, that carries its name; so it is moved, reshaped, undone
// and deleted like the rest. Its name stands on a tag at its top, which is dragged to the chat.
import { useEffect, useRef, useState } from "react";

import { simplify } from "@excalidraw/math";

import { CaptureUpdateAction, newElementWith } from "../packages/excalidraw/index";
import { REGION_TOOL } from "../packages/excalidraw/components/RegionToolButton";
import { convertToExcalidrawElements } from "@excalidraw/element";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "../packages/excalidraw/types";

export type Region = ExcalidrawElement & { type: "line" };
export const nameOf = (e: ExcalidrawElement): string | undefined =>
  typeof e.customData?.region === "string" ? e.customData.region : undefined;
export const regionsIn = (all: readonly ExcalidrawElement[]) =>
  all.filter((e) => !e.isDeleted && nameOf(e) !== undefined) as Region[];

// a name of its own on this canvas; square brackets would break the short name it is typed as
const plain = (name: string) => name.replace(/[[\]\s]+/g, " ").trim().slice(0, 60);
function free(name: string, all: readonly ExcalidrawElement[], but = ""): string {
  const taken = new Set(regionsIn(all).flatMap((e) => (e.id === but ? [] : nameOf(e)!.toLowerCase())));
  // one that was never named takes the next number, and not a second one
  const base = /^region \d+$/i.test(name) ? "region" : name;
  let out = name;
  for (let n = 2; taken.has(out.toLowerCase()); n++) {
    out = `${base} ${n}`;
  }
  return out;
}
const nextName = (all: readonly ExcalidrawElement[]) => {
  const taken = new Set(regionsIn(all).map((e) => nameOf(e)!.toLowerCase()));
  let n = 1;
  while (taken.has(`region ${n}`)) {
    n++;
  }
  return `region ${n}`;
};

const rename = (api: ExcalidrawImperativeAPI, id: string, to: string) => {
  const all = api.getSceneElementsIncludingDeleted();
  const name = free(plain(to), all, id);
  api.updateScene({
    elements: all.map((e) =>
      e.id === id && plain(to) && name !== nameOf(e)
        ? newElementWith(e, { customData: { ...e.customData, region: name } })
        : e,
    ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};
/** a copied region has the name of the one it was copied from, until here */
export function apart(api: ExcalidrawImperativeAPI): boolean {
  const all = api.getSceneElementsIncludingDeleted();
  const seen: ExcalidrawElement[] = [];
  const twins = regionsIn(all).filter((e) => {
    const twin = seen.some((x) => nameOf(x)!.toLowerCase() === nameOf(e)!.toLowerCase());
    seen.push(e);
    return twin;
  });
  if (!twins.length) {
    return false;
  }
  const [one] = twins;
  const name = free(nameOf(one)!, all, one.id);
  api.updateScene({
    elements: all.map((e) =>
      e === one ? newElementWith(e, { customData: { ...e.customData, region: name } }) : e,
    ),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  return true;
}

type XY = [number, number];
const toScene = ([x, y]: XY, s: AppState): XY => [
  (x - s.offsetLeft) / s.zoom.value - s.scrollX,
  (y - s.offsetTop) / s.zoom.value - s.scrollY,
];
const toView = ([x, y]: XY, s: AppState): XY => [
  (x + s.scrollX) * s.zoom.value,
  (y + s.scrollY) * s.zoom.value,
];
/** where a region's tag stands: over its highest point, as it is drawn */
function topOf(e: Region): XY {
  const pts = (e as any).points as XY[];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const [cos, sin] = [Math.cos(e.angle), Math.sin(e.angle)];
  return pts
    .map(([x, y]): XY => [
      e.x + cx + (x - cx) * cos - (y - cy) * sin,
      e.y + cy + (x - cx) * sin + (y - cy) * cos,
    ])
    .reduce((a, b) => (b[1] < a[1] ? b : a));
}

// how much a loop goes round, in px: a click, a slip of the hand or a plain stroke is none
const SMALL = 24 * 24;
const area = (path: XY[]) =>
  Math.abs(
    path.reduce((sum, [x, y], i) => {
      const [nx, ny] = path[(i + 1) % path.length];
      return sum + x * ny - nx * y;
    }, 0) / 2,
  );
function add(api: ExcalidrawImperativeAPI, path: XY[]): string | undefined {
  const s = api.getAppState();
  if (area(path) < SMALL) {
    return undefined;
  }
  const loop = simplify(path as any, 3).map((p) => toScene(p as unknown as XY, s));
  const [x, y] = loop[0];
  const xs = loop.map((p) => p[0]);
  const ys = loop.map((p) => p[1]);
  const all = api.getSceneElementsIncludingDeleted();
  const [made] = convertToExcalidrawElements([
    {
      type: "line",
      x,
      y,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      points: [...loop, loop[0]].map((p) => [p[0] - x, p[1] - y]) as any,
      strokeColor: __LEMUX_COLORS__.light.accent,
      backgroundColor: "transparent",
      strokeStyle: "dashed",
      strokeWidth: 2,
      roughness: 0,
      roundness: { type: 2 },
      customData: { region: nextName(all) },
    } as any,
  ]);
  const region = { ...made, polygon: true } as unknown as ExcalidrawElement;
  api.updateScene({
    elements: [...all, region],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return region.id;
}

const line = (path: XY[]) => path.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("");

const Tag = ({
  api,
  region,
  at,
  changed,
  naming,
  setNaming,
  send,
}: {
  api: ExcalidrawImperativeAPI;
  region: Region;
  at: XY;
  changed: boolean;
  naming: boolean;
  setNaming: (id: string) => void;
  send: (m: object) => void;
}) => {
  const name = nameOf(region)!;
  const done = (to?: string) => {
    setNaming("");
    if (to) {
      rename(api, region.id, to);
    }
  };
  const style = { transform: `translate(${at[0]}px, ${at[1]}px) translate(-50%, -100%)` };
  if (naming) {
    return (
      <div className="lx-tag" style={style}>
        <input
          aria-label="Name of this region"
          defaultValue={name}
          maxLength={60}
          size={Math.max(8, name.length)}
          ref={(el) => {
            if (el && !el.dataset.met) {
              el.dataset.met = "1";
              el.focus();
              el.select();
            }
          }}
          onBlur={(e) => done(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.currentTarget.blur();
            }
            if (e.key === "Escape") {
              e.currentTarget.value = name;
              e.currentTarget.blur();
            }
          }}
        />
      </div>
    );
  }
  return (
    <div
      className="lx-tag"
      style={style}
      draggable
      title={`Drag it onto the chat to ask cc about it. Double-click to rename.${
        changed ? " It changed since cc last read it." : ""
      }`}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-lemux-region", name);
        e.dataTransfer.effectAllowed = "copy";
        send({ drag: region.id, name });
      }}
      onDragEnd={() => send({ drag: "" })}
      onClick={() =>
        api.updateScene({ appState: { selectedElementIds: { [region.id]: true } } })
      }
      onDoubleClick={() => setNaming(region.id)}
    >
      <span className="lx-name">{name}</span>
      {changed && <span className="lx-new" role="img" aria-label="Changed since cc last read it" />}
      <button
        type="button"
        aria-label={`Put ${name} in the chat`}
        title="Put it in the chat"
        onClick={(e) => {
          e.stopPropagation();
          send({ bring: region.id });
        }}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 6h8M6.500 2.500 10 6l-3.500 3.500" />
        </svg>
      </button>
    </div>
  );
};

/** the tags, and the loop while it is being drawn; it lies over the canvas and moves with it */
export const Regions = ({
  api,
  changed,
  send,
}: {
  api: ExcalidrawImperativeAPI;
  changed: ReadonlySet<string>;
  send: (m: object) => void;
}) => {
  const [, redraw] = useState(0);
  const [path, setPath] = useState<XY[] | null>(null);
  const [naming, setNaming] = useState("");
  const drawn = useRef<XY[]>([]);
  useEffect(() => {
    const again = () => redraw((n) => n + 1);
    const off = [api.onChange(again), api.onScrollChange(again)];
    return () => off.forEach((f) => f());
  }, [api]);
  useEffect(() => {
    const ours = () => {
      const t = api.getAppState().activeTool;
      return t.type === "custom" && t.customType === REGION_TOOL;
    };
    const stop = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", stop, true);
      window.removeEventListener("keydown", esc, true);
      setPath(null);
    };
    const move = (e: PointerEvent) => {
      drawn.current = [...drawn.current, [e.clientX, e.clientY]];
      setPath(drawn.current);
    };
    const up = () => {
      stop();
      const id = add(api, drawn.current);
      if (id) {
        api.setActiveTool({ type: "selection" });
        setNaming(id);
      }
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && stop();
    // on the canvas itself, not on a button that lies over it
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !ours() || (e.target as Element).tagName !== "CANVAS") {
        return;
      }
      drawn.current = [[e.clientX, e.clientY]];
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", stop, true);
      window.addEventListener("keydown", esc, true);
    };
    window.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      stop();
    };
  }, [api]);
  const s = api.getAppState();
  const tool = s.activeTool;
  useEffect(() => {
    if (tool.type === "custom" && tool.customType === REGION_TOOL) {
      api.setCursor("crosshair");
    }
  }, [api, tool]);
  return (
    <div className="lx-over">
      {path && (
        <svg className="lx-path" aria-hidden="true">
          <path d={line(path)} />
        </svg>
      )}
      {regionsIn(api.getSceneElements()).map((e) => (
        <Tag
          key={e.id}
          api={api}
          region={e}
          at={toView(topOf(e), s)}
          changed={changed.has(e.id)}
          naming={naming === e.id}
          setNaming={setNaming}
          send={send}
        />
      ))}
    </div>
  );
};
