import {
  DISTRICT_CAMERA_POSITION,
  DISTRICT_CAMERA_TARGET,
} from "@/features/retro-office/core/district";
import { toWorld } from "@/features/retro-office/core/geometry";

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
export const fitDeskFrameToViewport = (
  frame: DeskFrame,
  {
    width,
    height,
    sideMarginPx,
    centre,
    verticalBias = 0.67,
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
  const { width: projectedWidth } = projectedExtents(deskFrameCorners(frame));
  // Chips sit on the desk centres, so the margin has to clear half a chip on
  // the outermost desk or the edge shaves it off.
  const margin = Math.max(sideMarginPx, 60);
  const usableWidth = Math.max(1, width - margin * 2);
  const zoom = Math.min(
    maxZoom,
    Math.max(minZoom, usableWidth / Math.max(0.001, projectedWidth)),
  );

  // The desks decide both the zoom and the centre. Centring the whole room
  // instead pushed the desks off to the left, because the east wing sits far to
  // the east of them: the desks are what the owner opens the office to see.
  const focus = toWorld(
    (frame.minX + frame.maxX) / 2,
    (frame.minY + frame.maxY) / 2,
  );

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
