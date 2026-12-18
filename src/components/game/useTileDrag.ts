import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { TileData } from "@/services/math";

export type DragSource = { from: "bank"; tileId: string } | { from: "board"; key: string };
export type DropTarget = { to: "board"; key: string } | { to: "bank" };

type DragTile = Pick<TileData, "val" | "type">;

type ActiveDrag = {
  source: DragSource;
  tile: DragTile;
  /** Ghost's top-left corner when the drag became active, used for its first frame. */
  left: number;
  top: number;
  /** Size of the tile being dragged, so the ghost matches it exactly. */
  width: number;
  height: number;
};

const FALLBACK_TILE_SIZE_PX = 44;

export const ghostTransform = (left: number, top: number) =>
  `translate(${Math.round(left)}px, ${Math.round(top)}px)`;

const DRAG_THRESHOLD_PX = 6;
const DROP_TARGET_CLASS = "drop-target";

const findDropTarget = (x: number, y: number): { el: Element; target: DropTarget } | null => {
  const hit = document.elementFromPoint(x, y);
  if (!hit) return null;

  const cell = hit.closest<HTMLElement>("[data-cell-key]");
  const key = cell?.dataset.cellKey;
  if (cell && key) return { el: cell, target: { to: "board", key } };

  const bank = hit.closest("[data-drop-bank]");
  if (bank) return { el: bank, target: { to: "bank" } };

  return null;
};

/** Swallows the click the browser fires after a pointer drag ends on the element it started on. */
const suppressNextClick = () => {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 50);
};

/**
 * Pointer-based tile dragging (mouse, pen and touch). A press only becomes a drag after the
 * pointer moves a few pixels, so taps and clicks keep their select-and-place behaviour.
 */
export const useTileDrag = ({
  enabled,
  onDrop,
}: {
  enabled: boolean;
  onDrop: (source: DragSource, target: DropTarget) => void;
}) => {
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const startDrag = useCallback(
    (event: PointerEvent, source: DragSource, tile: DragTile) => {
      if (!enabled) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      // Keep the board from panning: this press belongs to the tile.
      event.stopPropagation();
      cleanupRef.current?.();

      const { pointerId } = event;
      const startX = event.clientX;
      const startY = event.clientY;
      // Keep the spot the tile was grabbed at under the pointer, and match the tile's size.
      const rect = (event.currentTarget as Element | null)?.getBoundingClientRect();
      const width = rect?.width || FALLBACK_TILE_SIZE_PX;
      const height = rect?.height || FALLBACK_TILE_SIZE_PX;
      const grabX = rect?.width ? startX - rect.left : width / 2;
      const grabY = rect?.height ? startY - rect.top : height / 2;
      let active = false;
      let hoverEl: Element | null = null;

      const setHover = (el: Element | null) => {
        if (hoverEl === el) return;
        hoverEl?.classList.remove(DROP_TARGET_CLASS);
        hoverEl = el;
        hoverEl?.classList.add(DROP_TARGET_CLASS);
      };

      const moveGhost = (x: number, y: number) => {
        const ghost = ghostRef.current;
        if (ghost) ghost.style.transform = ghostTransform(x - grabX, y - grabY);
      };

      const handleMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const x = moveEvent.clientX;
        const y = moveEvent.clientY;
        if (!active) {
          if (Math.hypot(x - startX, y - startY) < DRAG_THRESHOLD_PX) return;
          active = true;
          setActiveDrag({ source, tile, left: x - grabX, top: y - grabY, width, height });
        }
        moveEvent.preventDefault();
        moveGhost(x, y);
        setHover(findDropTarget(x, y)?.el ?? null);
      };

      const finish = (endEvent: PointerEvent, cancelled: boolean) => {
        if (endEvent.pointerId !== pointerId) return;
        cleanup();
        if (!active) return;
        suppressNextClick();
        setActiveDrag(null);
        if (cancelled) return;
        const drop = findDropTarget(endEvent.clientX, endEvent.clientY);
        if (drop) onDropRef.current(source, drop.target);
      };

      const handleUp = (upEvent: PointerEvent) => finish(upEvent, false);
      const handleCancel = (cancelEvent: PointerEvent) => finish(cancelEvent, true);

      const cleanup = () => {
        setHover(null);
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);
        cleanupRef.current = null;
      };

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);
      cleanupRef.current = () => {
        cleanup();
        setActiveDrag(null);
      };
    },
    [enabled],
  );

  return { activeDrag, ghostRef, startDrag };
};
