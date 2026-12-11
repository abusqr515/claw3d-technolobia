import {
  DISTRICT_CAMERA_POSITION,
  DISTRICT_CAMERA_TARGET,
} from "@/features/retro-office/core/district";
import { toWorld } from "@/features/retro-office/core/geometry";
import {
  LOCAL_OFFICE_CANVAS_HEIGHT,
  LOCAL_OFFICE_CANVAS_WIDTH,
} from "@/features/retro-office/core/district";

export type DeskFrame = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

type Vec3 = [number, number, number];

const CAMERA_OFFSET: Vec3 = [
  DISTRICT_CAMERA_POSITION[0] - DISTRICT_CAMERA_TARGET[0],
  DISTRICT_CAMERA_POSITION[1] - DISTRICT_CAMERA_TARGET[1],
  DISTRICT_CAMERA_POSITION[2] - DISTRICT_CAMERA_TARGET[2],
];

const normalize = (value: Vec3): Vec3 => {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
};

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The office camera keeps one fixed orientation: it always sits at the same
// offset from whatever it looks at. That offset is the only thing the screen
// projection depends on, so the axes below are constant and can be derived once.
const FORWARD = normalize([-CAMERA_OFFSET[0], -CAMERA_OFFSET[1], -CAMERA_OFFSET[2]]);
const RIGHT = normalize(cross(FORWARD, [0, 1, 0]));
const UP = cross(RIGHT, FORWARD);

export const deskFrameCorners = (frame: DeskFrame): Vec3[] => [
  toWorld(frame.minX, frame.minY),
  toWorld(frame.maxX, frame.minY),
  toWorld(frame.minX, frame.maxY),
  toWorld(frame.maxX, frame.maxY),
];

// The canvas only takes its zoom prop when it mounts, so a desk frame that
// arrives after mount would never reach the camera. The last computed fit is
// published here and the camera animator keeps the camera on it.
let lastFitView: { target: Vec3; zoom: number } | null = null;

export const getLastFitView = () => lastFitView;

// The office camera always sits at this offset from whatever it looks at.
export const CAMERA_FIT_OFFSET: Vec3 = [
  DISTRICT_CAMERA_POSITION[0] - DISTRICT_CAMERA_TARGET[0],
  DISTRICT_CAMERA_POSITION[1] - DISTRICT_CAMERA_TARGET[1],
  DISTRICT_CAMERA_POSITION[2] - DISTRICT_CAMERA_TARGET[2],
];

const projectedExtents = (points: Vec3[]) => {
  const rights = points.map((point) => dot(point, RIGHT));
  const ups = points.map((point) => dot(point, UP));
  return {
    width: Math.max(...rights) - Math.min(...rights),
    height: Math.max(...ups) - Math.min(...ups),
  };
};

/**
 * Frame the desks across the viewport width.
 *
 * The zoom comes from the desks' own projected width, never from a hand-tuned
 * number, so the eight desks stay inside the frame on any phone width. The
 * camera target is the centre of those same desks.
 */
// The room the owner came to see: the local office floor, in canvas units.
const OFFICE_FLOOR_FRAME: DeskFrame = {
  minX: 0,
  maxX: LOCAL_OFFICE_CANVAS_WIDTH,
  minY: 0,
  maxY: LOCAL_OFFICE_CANVAS_HEIGHT,
};

// How much of the screen height the room should fill, and where its centre
// sits. The band above the room is reserved for the floating HUD chips.
const ROOM_SCREEN_HEIGHT = 0.65;
const ROOM_CENTRE_FRACTION = 0.56;

export const fitDeskFrameToViewport = (
  frame: DeskFrame,
  {
    width,
    height,
    sideMarginPx,
    centre,
    verticalBias = 0.5,
    minZoom = 10,
    maxZoom = 60,
  }: {
    width: number;
    height: number;
    sideMarginPx: number;
    centre?: Vec3;
    verticalBias?: number;
    minZoom?: number;
    maxZoom?: number;
  },
): { target: Vec3; zoom: number } => {
  // The frame is measured against the real screen. The container the scene sits
  // in can be a different size (it carries the HUD band), and using it here put
  // the outermost desk chips under the screen edge.
  const viewWidth =
    typeof window === "undefined" ? width : window.innerWidth;
  const viewHeight =
    typeof window === "undefined" ? height : window.innerHeight;

  const { width: projectedWidth } = projectedExtents(deskFrameCorners(frame));
  const floorExtents = projectedExtents(deskFrameCorners(OFFICE_FLOOR_FRAME));

  // The room, not the canvas, decides the zoom: it should fill most of the
  // screen height. The desks then have to still fit across the width, so the
  // width fit is a ceiling, never a second source of zoom.
  const zoomForRoomHeight =
    (ROOM_SCREEN_HEIGHT * viewHeight) / Math.max(0.001, floorExtents.height);
  // Chips sit on the desk centres, so the margin has to clear half a chip on
  // the outermost desk or the edge shaves it off. The chip box is 24px wide
  // (measured in the browser at 390px), so half a chip plus a little air is the
  // real floor for the margin, whatever the caller asked for.
  const chipHalfWidthPx = 12;
  const margin = Math.max(sideMarginPx, chipHalfWidthPx + 4);
  // The focused agent's plate is a fixed-size DOM box centred on its seat, and
  // that seat sits just outside the desk frame on the west side. Measured at
  // 390px: the plate's left edge landed 63px left of the frame's left edge.
  // The width fit has to pay for that overhang or the plate runs off screen.
  // The plate also needs the same breathing room as everything else, so the
  // budget below is the overhang plus one margin.
  const PLATE_OVERHANG_PX = 63 + 16;
  const zoomForDeskWidth =
    (viewWidth - margin * 2 - PLATE_OVERHANG_PX) /
    Math.max(0.001, projectedWidth);
  const zoom = Math.min(
    maxZoom,
    Math.max(minZoom, Math.min(zoomForRoomHeight, zoomForDeskWidth)),
  );

  // The desks decide both the zoom and the centre. Centring the whole room
  // instead pushed the desks off to the left, because the east wing sits far to
  // the east of them: the desks are what the owner opens the office to see.
  const deskCentre = toWorld(
    (frame.minX + frame.maxX) / 2,
    (frame.minY + frame.maxY) / 2,
  );
  const floorCentre = toWorld(
    (OFFICE_FLOOR_FRAME.minX + OFFICE_FLOOR_FRAME.maxX) / 2,
    (OFFICE_FLOOR_FRAME.minY + OFFICE_FLOOR_FRAME.maxY) / 2,
  );
  // Horizontal centre stays on the desks; vertically the room is what has to
  // sit under the HUD band, so the room centre drives the up axis.
  const upShift =
    dot(floorCentre, UP) -
    dot(deskCentre, UP) +
    (ROOM_CENTRE_FRACTION - 0.5) * (viewHeight / zoom);
  // The plate only hangs out on the west side, so the desks move half of that
  // overhang to the right of centre instead of losing room on both sides.
  const plateShiftWorld = PLATE_OVERHANG_PX / 2 / zoom;
  const focus: Vec3 = [
    deskCentre[0] + UP[0] * upShift - RIGHT[0] * plateShiftWorld,
    deskCentre[1] + UP[1] * upShift - RIGHT[1] * plateShiftWorld,
    deskCentre[2] + UP[2] * upShift - RIGHT[2] * plateShiftWorld,
  ];

  // verticalBias 0.5 centres the desks. A larger value pushes them lower on the
  // screen (useful when a header bar owns the top of the viewport).
  const shift = ((0.5 - verticalBias) * height) / zoom;

  const target: Vec3 = [
    focus[0] + UP[0] * shift,
    focus[1] + UP[1] * shift,
    focus[2] + UP[2] * shift,
  ];
  lastFitView = { target, zoom };

  return { target, zoom };
};
