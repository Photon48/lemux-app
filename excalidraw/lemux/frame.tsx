// The canvas in its frame. It reaches nothing by itself: the page around it hands it the drawing,
// is told what changed, and asks it for pictures. All of that goes in messages:
//   from the page  { load }, { merge }, { saved }, { changed }, { draw }, { flush },
//                  { lost }: pictures the drawing shows and the app has no file of
//   to the page    { ready }, { scene }, { picture }, { drag }, { bring }
import "./assets";

import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  exportScene,
  hashElementsVersion,
  reconcileElements,
  restoreElements,
} from "../packages/excalidraw/index";
import { convertToExcalidrawElements } from "@excalidraw/element";
import { Regions, apart, nameOf, regionsIn } from "./regions";

import "lemux-colors.css";
import "./theme.css";
import "./frame.css";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { BinaryFileData, ExcalidrawImperativeAPI } from "../packages/excalidraw/types";

type Job = { key: string; digest: string; ids: string[] };
type Scene = { elements: ExcalidrawElement[]; files: BinaryFileData[]; changed: string[] };
type FromPage = {
  load?: Scene;
  merge?: Scene;
  saved?: string[];
  changed?: string[];
  draw?: Job[];
  flush?: true;
  lost?: string[];
};
const send = (m: object) => window.parent.postMessage({ canvas: m }, window.location.origin);

const { bg } = __LEMUX_COLORS__.light;
const LATER = 250;
const LARGEST = 2000; // px on the longer side of a picture made for cc

/** a picture of some of the drawing, as cc is to see it: always in the light colours */
async function picture(api: ExcalidrawImperativeAPI, job: Job) {
  const all = api.getSceneElements();
  const ids = new Set(job.ids);
  const things = all.filter((e) => ids.has(e.id));
  // on the picture of the whole canvas the regions are drawn too, with their names
  const regions = job.key === "whole" ? regionsIn(all) : [];
  const names = convertToExcalidrawElements(
    regions.map((r) => ({
      type: "text",
      x: r.x,
      y: r.y - 26,
      text: nameOf(r)!,
      fontSize: 16,
      strokeColor: r.strokeColor,
    })) as any,
  );
  const blob = await exportScene({
    type: "png",
    data: { elements: [...things, ...regions, ...names] as any, files: api.getFiles() },
    config: {
      theme: "light",
      canvasBackgroundColor: bg,
      padding: 24,
      scale: (w, h) => Math.min(2, LARGEST / Math.max(w, h)),
    },
  });
  const url = await new Promise<string>((done) => {
    const r = new FileReader();
    r.onload = () => done(r.result as string);
    r.readAsDataURL(blob);
  });
  send({ picture: { key: job.key, digest: job.digest, data: url.split(",")[1] } });
}

const night = matchMedia("(prefers-color-scheme: dark)");
const Canvas = ({ scene }: { scene: Scene }) => {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [dark, setDark] = useState(night.matches);
  const [changed, setChanged] = useState(() => new Set(scene.changed));
  useEffect(() => {
    const flip = () => setDark(night.matches);
    night.addEventListener("change", flip);
    return () => night.removeEventListener("change", flip);
  }, []);

  useEffect(() => {
    if (!api) {
      return;
    }
    const kept = new Set(scene.files.map((f) => f.id as string));
    let told = hashElementsVersion(scene.elements as any);
    let timer: number | undefined;
    let ready = false;
    const tell = () => {
      window.clearTimeout(timer);
      timer = undefined;
      const all = api.getSceneElementsIncludingDeleted();
      const now = hashElementsVersion(all as any);
      // The app keeps the pictures that are on the canvas and drops the others, so one that comes
      // back by an undo is sent again. One still being read in is told of once it is there.
      const shown = new Set(
        all.flatMap((e) => (e.type === "image" && !e.isDeleted && e.fileId ? [e.fileId as string] : [])),
      );
      kept.forEach((id) => shown.has(id) || kept.delete(id));
      const files = Object.values(api.getFiles()).filter((f) => shown.has(f.id) && !kept.has(f.id));
      if (!ready || (now === told && !files.length)) {
        return;
      }
      told = now;
      send({ scene: { elements: all.filter((e) => !e.isDeleted), files } });
    };
    const off = api.onChange(() => {
      ready ||= !api.getAppState().isLoading;
      if (!apart(api)) {
        timer ??= window.setTimeout(tell, LATER);
      }
    });
    const heard = async (e: MessageEvent) => {
      if (e.source !== window.parent || e.origin !== window.location.origin) {
        return;
      }
      const m = (e.data?.canvas ?? {}) as FromPage;
      if (m.saved) {
        m.saved.forEach((id) => kept.add(id));
      }
      if (m.changed) {
        setChanged(new Set(m.changed));
      }
      if (m.flush) {
        tell();
      }
      if (m.lost?.some((id) => api.getFiles()[id])) {
        m.lost.forEach((id) => kept.delete(id));
        timer ??= window.setTimeout(tell, LATER);
      }
      if (m.merge) {
        // drawn on somewhere else as well: what is newest of each thing stands
        api.addFiles(m.merge.files);
        m.merge.files.forEach((f) => kept.add(f.id));
        api.updateScene({
          elements: reconcileElements(
            api.getSceneElementsIncludingDeleted() as any,
            restoreElements(m.merge.elements as any, null, { repairBindings: false }) as any,
            api.getAppState(),
          ),
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        setChanged(new Set(m.merge.changed));
        told = 0; // the page has to be told, also when nothing here is new to it
        timer ??= window.setTimeout(tell, LATER);
      }
      for (const job of m.draw ?? []) {
        await picture(api, job).catch((err) => console.error("canvas picture:", err));
      }
    };
    const hidden = () => document.visibilityState === "hidden" && tell();
    window.addEventListener("message", heard);
    window.addEventListener("pagehide", tell);
    document.addEventListener("visibilitychange", hidden);
    send({ ready: true });
    return () => {
      off();
      window.clearTimeout(timer);
      window.removeEventListener("message", heard);
      window.removeEventListener("pagehide", tell);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [api, scene]);

  const start = useMemo(
    () => ({
      elements: scene.elements as any,
      files: Object.fromEntries(scene.files.map((f) => [f.id, f])),
      appState: { viewBackgroundColor: bg },
      scrollToContent: true,
    }),
    [scene],
  );
  return (
    <>
      <Excalidraw
        onExcalidrawAPI={setApi}
        initialData={start}
        theme={dark ? "dark" : "light"}
        aiEnabled={false}
        validateEmbeddable={false}
        autoFocus
        UIOptions={UI}
      >
        <MainMenu>
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
        </MainMenu>
      </Excalidraw>
      {api && <Regions api={api} changed={changed} send={send} />}
    </>
  );
};
const UI = {
  canvasActions: {
    changeViewBackgroundColor: false,
    export: false as const,
    loadScene: false,
    saveToActiveFile: false,
    saveAsImage: false,
    toggleTheme: false,
  },
  // Beside the terminal it is narrow, and no phone: the smaller panels, which leave room to draw.
  getFormFactor: (width: number) => (width < 900 ? ("tablet" as const) : ("desktop" as const)),
};

// a tag let go of over the canvas goes nowhere, and is not text for the canvas
for (const what of ["dragover", "drop"] as const) {
  window.addEventListener(
    what,
    (e) => {
      if (e.dataTransfer?.types.includes("application/x-lemux-region")) {
        e.stopImmediatePropagation();
        e.preventDefault();
        e.dataTransfer.dropEffect = "none";
      }
    },
    true,
  );
}

const root = createRoot(document.getElementById("canvas")!);
const first = (e: MessageEvent) => {
  const m = e.data?.canvas as FromPage | undefined;
  if (e.source !== window.parent || e.origin !== window.location.origin || !m?.load) {
    return;
  }
  window.removeEventListener("message", first);
  root.render(<Canvas scene={m.load} />);
};
window.addEventListener("message", first);
send({ here: true });
