"use client";

import { useEffect, useRef, useState } from "react";

import {
  createOfficeSceneBridge,
  type OfficeDebugSettings,
  type OfficeRuntimeSettings,
} from "@/features/office/phaser/OfficeSceneBridge";
import { createOfficeBuilderScene } from "@/features/office/phaser/OfficeBuilderScene";
import { createOfficeViewerScene } from "@/features/office/phaser/OfficeViewerScene";
import type { OfficeAgentPresence } from "@/lib/office/presence";
import type { OfficeMap } from "@/lib/office/schema";

type OfficePhaserCanvasProps = {
  mode: "viewer" | "builder";
  map: OfficeMap;
  presence: OfficeAgentPresence[];
  debug: OfficeDebugSettings;
  runtime: OfficeRuntimeSettings;
  onObjectMoved?: (id: string, x: number, y: number) => void;
  onSelectionChange?: (ids: string[]) => void;
};

export function OfficePhaserCanvas(props: OfficePhaserCanvasProps) {
  const { debug, map, mode, onObjectMoved, onSelectionChange, presence, runtime } = props;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<import("phaser").Game | null>(null);
  // The scene is created once. Callbacks live in a ref so a parent re-render
  // cannot change their identity and tear the game (and its WebGL context) down.
  const callbacksRef = useRef({ onObjectMoved, onSelectionChange });
  callbacksRef.current = { onObjectMoved, onSelectionChange };
  const [contextLost, setContextLost] = useState(false);
  const [recreateTick, setRecreateTick] = useState(0);
  const retriedRef = useRef(false);
  const lostTimerRef = useRef<number | null>(null);
  const bridgeRef = useRef<ReturnType<typeof createOfficeSceneBridge> | null>(null);
  if (!bridgeRef.current) {
    bridgeRef.current = createOfficeSceneBridge({
      map,
      presence,
      debug,
      runtime,
    });
  }
  const bridge = bridgeRef.current;

  useEffect(() => {
    bridge.setState({
      map,
      presence,
      debug,
      runtime,
    });
  }, [bridge, debug, map, presence, runtime]);

  useEffect(() => {
    let canceled = false;
    const setup = async () => {
      if (!rootRef.current) return;
      const PhaserLib = await import("phaser");
      if (canceled || !rootRef.current) return;
      const scene =
        mode === "builder"
          ? createOfficeBuilderScene({
              PhaserLib,
              bridge,
              onObjectMoved: (id, x, y) => callbacksRef.current.onObjectMoved?.(id, x, y),
              onSelectionChange: (ids) => callbacksRef.current.onSelectionChange?.(ids),
            })
          : createOfficeViewerScene({ PhaserLib, bridge });
      const game = new PhaserLib.Game({
        type: PhaserLib.AUTO,
        parent: rootRef.current,
        backgroundColor: "transparent",
        width: map.canvas.width,
        height: map.canvas.height,
        scene: [scene],
        render: {
          antialias: true,
          pixelArt: false,
        },
        scale: {
          mode: PhaserLib.Scale.RESIZE,
          autoCenter: PhaserLib.Scale.CENTER_BOTH,
        },
      });
      gameRef.current = game;
      const canvas = game.canvas;
      if (canvas) {
        canvas.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          setContextLost(true);
          if (lostTimerRef.current) window.clearTimeout(lostTimerRef.current);
          // One controlled retry if the browser does not restore on its own.
          lostTimerRef.current = window.setTimeout(() => {
            if (retriedRef.current) return;
            retriedRef.current = true;
            setRecreateTick((tick) => tick + 1);
          }, 3000);
        });
        canvas.addEventListener("webglcontextrestored", () => {
          setContextLost(false);
          retriedRef.current = false;
          if (lostTimerRef.current) {
            window.clearTimeout(lostTimerRef.current);
            lostTimerRef.current = null;
          }
        });
      }
    };
    void setup();
    return () => {
      canceled = true;
      if (lostTimerRef.current) {
        window.clearTimeout(lostTimerRef.current);
        lostTimerRef.current = null;
      }
      gameRef.current?.destroy(true);
      gameRef.current = null;
    };
  }, [bridge, map.canvas.height, map.canvas.width, mode, recreateTick]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg">
      <div className="h-full w-full" ref={rootRef} />
      {contextLost ? (
        <div
          className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#1a1008]/92"
          dir="rtl"
          data-testid="office-phaser-context-lost"
        >
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-amber-400/80" />
          <p className="text-sm font-semibold text-amber-100/90">عرض الخريطة اتقطع. بنحاول نرجّعه…</p>
        </div>
      ) : null}
    </div>
  );
}
