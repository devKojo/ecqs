// Pointer-drag behaviour shared by the editor resize handles. Uses pointer
// capture on the handle so the drag keeps tracking when the cursor crosses the
// editors' textareas (which would otherwise swallow the move events), and
// disables text selection / sets the resize cursor on <body> for the duration.
export interface DragResizeOptions {
  axis: "x" | "y";
  // Called on every move with the total pointer delta (px) since the drag began.
  onDrag: (delta: number) => void;
  onStart?: () => void;
  onEnd?: () => void;
}

export function useDragResize({ axis, onDrag, onStart, onEnd }: DragResizeOptions) {
  const dragging = ref(false);

  function start(event: PointerEvent) {
    if (event.button !== 0) return;
    const handle = event.currentTarget as HTMLElement;
    const origin = axis === "x" ? event.clientX : event.clientY;
    handle.setPointerCapture(event.pointerId);
    dragging.value = true;
    onStart?.();

    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    function move(e: PointerEvent) {
      onDrag((axis === "x" ? e.clientX : e.clientY) - origin);
    }
    function end(e: PointerEvent) {
      handle.releasePointerCapture?.(e.pointerId);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      dragging.value = false;
      onEnd?.();
    }

    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  return { dragging, start };
}
