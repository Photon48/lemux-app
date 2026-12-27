import { IconButton } from "./IconButton";

import type { ToolButtonComponentProps } from "./Tools";

/** lemux: draws a loop around part of the canvas. The loop itself is drawn in lemux/regions.tsx. */
export const REGION_TOOL = "region";

const icon = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25">
    <path
      d="M10 3.2c4.3 0 7.3 2 7.3 5.1s-3 5.2-7.3 5.2-7.3-2.100-7.300-5.200S5.700 3.200 10 3.200Z"
      strokeDasharray="2.600 2"
      strokeLinecap="round"
    />
    <path d="M6.800 13c-1.200 1.500-.2 3.600 2.300 4" strokeLinecap="round" />
  </svg>
);

export const RegionToolButton = ({ app, activeTool }: ToolButtonComponentProps) => (
  <IconButton
    type="toggle"
    icon={icon}
    checked={activeTool.type === "custom" && activeTool.customType === REGION_TOOL}
    title="Region: draw a loop around something to talk to cc about it"
    aria-label="Region"
    data-testid="toolbar-region"
    onSelect={() =>
      app.setActiveTool({ type: "custom", customType: REGION_TOOL })
    }
  />
);
