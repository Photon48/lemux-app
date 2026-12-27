// The canvas in its frame. The page around it is told what changed, and tells it what to show.
import "./assets";

import { createRoot } from "react-dom/client";

import { Excalidraw } from "../packages/excalidraw/index";

createRoot(document.getElementById("canvas")!).render(<Excalidraw />);
