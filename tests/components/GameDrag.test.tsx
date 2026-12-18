import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Game } from "@/components/Game";
import * as BoardService from "@/services/board";
import { generateGame } from "@/services/board";
import { OP_PLUS, REL_EQ, type TileData } from "@/services/math";
import type { GameState } from "@/services/storage";

vi.mock("@/services/board", async () => {
  const actual = await vi.importActual<typeof BoardService>("@/services/board");
  return {
    ...actual,
    generateGame: vi.fn(actual.generateGame),
    validateBoard: vi.fn(actual.validateBoard),
  };
});

const given = (id: string, val: string, type: TileData["type"]) => ({
  id,
  val,
  type,
  isGiven: true,
});
const placed = (id: string, val: string, type: TileData["type"]) => ({
  id,
  val,
  type,
  isGiven: false,
});

const makeState = (overrides: Partial<GameState> = {}): GameState => ({
  ...generateGame(1, "Easy"),
  difficulty: "Easy",
  stage: 1,
  board: {
    "0,0": given("g1", "1", "val"),
    "0,1": given("g2", OP_PLUS, "op"),
  },
  bank: [
    { id: "b1", val: "2", type: "val" },
    { id: "b2", val: REL_EQ, type: "rel" },
    { id: "b3", val: "3", type: "val" },
  ],
  initialBankSize: 3,
  status: "playing",
  ...overrides,
});

const renderGame = (initialState: GameState, props: Partial<Parameters<typeof Game>[0]> = {}) =>
  render(
    <Game
      difficulty="Easy"
      stage={1}
      maxStage={5}
      initialState={initialState}
      onWin={vi.fn()}
      onBack={vi.fn()}
      onStageChange={vi.fn()}
      onStateChange={vi.fn()}
      {...props}
    />,
  );

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

/** jsdom has no layout, so the drop target is whatever the test says is under the pointer. */
let elementUnderPointer: Element | null = null;

const pointer = (type: string, target: EventTarget, init: PointerEventInit = {}) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "mouse" });
  act(() => {
    target.dispatchEvent(event);
  });
};

const drag = (
  from: Element,
  to: Element | null,
  { pointerType = "mouse", end = "pointerup" }: { pointerType?: string; end?: string } = {},
) => {
  pointer("pointerdown", from, { pointerType });
  elementUnderPointer = to;
  pointer("pointermove", window, { pointerType, clientX: 30, clientY: 30 });
  pointer("pointermove", window, { pointerType, clientX: 60, clientY: 60 });
  pointer(end, window, { pointerType, clientX: 60, clientY: 60 });
};

const cell = (key: string) => {
  const el = document.querySelector(`[data-cell-key="${key}"]`);
  if (!el) throw new Error(`No cell ${key}`);
  return el;
};
const bankTile = (val: string) => {
  const el = [...document.querySelectorAll(".tile-bank")].find((tile) => tile.textContent === val);
  if (!el) throw new Error(`No bank tile ${val}`);
  return el;
};
const bankValues = () =>
  [...document.querySelectorAll(".tile-bank")].map((tile) => tile.textContent);
const bankArea = () => {
  const el = document.querySelector("[data-drop-bank]");
  if (!el) throw new Error("No bank area");
  return el;
};

describe("Game tile dragging", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    elementUnderPointer = null;
    document.elementFromPoint = vi.fn(() => elementUnderPointer);
    HTMLDivElement.prototype.setPointerCapture = vi.fn();
    HTMLDivElement.prototype.hasPointerCapture = vi.fn(() => true);
    HTMLDivElement.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    // Let the post-drag click guard expire so it cannot swallow a click in the next test.
    vi.runOnlyPendingTimers();
    cleanup();
    vi.useRealTimers();
  });

  it("keeps the ghost the dragged tile's size, with the grabbed spot under the pointer", async () => {
    renderGame(makeState());
    await settle();

    const tile = bankTile("2");
    tile.getBoundingClientRect = () => new DOMRect(100, 500, 42, 42);
    pointer("pointerdown", tile, { clientX: 110, clientY: 530 });
    pointer("pointermove", window, { clientX: 400, clientY: 300 });

    const ghost = document.querySelector<HTMLElement>(".tile-drag-ghost");
    expect(ghost?.style.width).toBe("42px");
    expect(ghost?.style.height).toBe("42px");
    // Grabbed 10px from the left and 30px from the top, so the ghost's corner sits at (390, 270).
    expect(ghost?.style.transform).toBe("translate(390px, 270px)");

    pointer("pointermove", window, { clientX: 700, clientY: 650 });
    expect(ghost?.style.transform).toBe("translate(690px, 620px)");
    pointer("pointercancel", window);
  });

  it("places a bank tile on an empty slot, showing a ghost and drop highlight while dragging", async () => {
    renderGame(makeState());
    await settle();

    const slot = cell("0,2");
    pointer("pointerdown", bankTile("2"));
    elementUnderPointer = slot;
    pointer("pointermove", window, { clientX: 40, clientY: 40 });

    expect(document.querySelector(".tile-drag-ghost")?.textContent).toBe("2");
    expect(slot.classList.contains("drop-target")).toBe(true);

    pointer("pointerup", window, { clientX: 40, clientY: 40 });

    expect(document.querySelector(".tile-drag-ghost")).toBeNull();
    expect(slot.classList.contains("drop-target")).toBe(false);
    expect(cell("0,2").textContent).toBe("2");
    expect(bankValues()).toEqual([REL_EQ, "3"]);
  });

  it("swaps a bank tile with a placed tile and leaves given tiles alone", async () => {
    renderGame(makeState({ board: { ...makeState().board, "0,2": placed("p1", "5", "val") } }));
    await settle();

    drag(bankTile("2"), cell("0,0"));
    expect(cell("0,0").textContent).toBe("1");

    drag(bankTile("2"), cell("0,2"));
    expect(cell("0,2").textContent).toBe("2");
    expect(bankValues()).toContain("5");
  });

  it("moves, swaps and returns placed tiles", async () => {
    renderGame(
      makeState({
        board: {
          ...makeState().board,
          "0,2": placed("p1", "5", "val"),
          "0,3": placed("p2", REL_EQ, "rel"),
        },
      }),
    );
    await settle();

    drag(cell("0,2"), cell("0,3"));
    expect(cell("0,2").textContent).toBe(REL_EQ);
    expect(cell("0,3").textContent).toBe("5");

    drag(cell("0,3"), cell("0,4"), { pointerType: "touch" });
    expect(cell("0,4").textContent).toBe("5");
    expect(document.querySelector('.tile[data-cell-key="0,3"]')).toBeNull();

    drag(cell("0,4"), bankArea());
    expect(bankValues()).toContain("5");
    expect(document.querySelector('.tile[data-cell-key="0,4"]')).toBeNull();
  });

  it("ignores drops that go nowhere useful", async () => {
    renderGame(makeState({ board: { ...makeState().board, "0,2": placed("p1", "5", "val") } }));
    await settle();
    const before = bankValues();

    drag(cell("0,2"), cell("0,2"));
    drag(cell("0,2"), cell("0,0"));
    drag(bankTile("2"), bankArea());
    drag(bankTile("2"), null);
    drag(bankTile("2"), cell("0,3"), { end: "pointercancel" });

    expect(cell("0,2").textContent).toBe("5");
    expect(bankValues()).toEqual(before);
  });

  it("treats a short press as a click and ignores other pointers and buttons", async () => {
    renderGame(makeState());
    await settle();

    pointer("pointerdown", bankTile("2"), { button: 2 });
    elementUnderPointer = cell("0,2");
    pointer("pointermove", window, { clientX: 50, clientY: 50 });
    expect(document.querySelector(".tile-drag-ghost")).toBeNull();

    pointer("pointerdown", bankTile("2"));
    pointer("pointermove", window, { pointerId: 9, clientX: 50, clientY: 50 });
    pointer("pointermove", window, { clientX: 2, clientY: 2 });
    expect(document.querySelector(".tile-drag-ghost")).toBeNull();
    pointer("pointerup", window, { pointerId: 9 });
    pointer("pointerup", window, { clientX: 2, clientY: 2 });

    fireEvent.click(bankTile("2"));
    expect(bankTile("2").classList.contains("selected")).toBe(true);
  });

  it("swallows the click that follows a drag", async () => {
    renderGame(makeState());
    await settle();

    drag(bankTile("2"), bankArea());
    fireEvent.click(bankTile("2"));
    expect(bankTile("2").classList.contains("selected")).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    fireEvent.click(bankTile("2"));
    expect(bankTile("2").classList.contains("selected")).toBe(true);
  });

  it("dims the stack while its last tile is in flight", async () => {
    renderGame(
      makeState({
        bank: [
          { id: "b1", val: "2", type: "val" },
          { id: "b4", val: "2", type: "val" },
          { id: "b3", val: "3", type: "val" },
        ],
      }),
    );
    await settle();

    pointer("pointerdown", bankTile("3"));
    pointer("pointermove", window, { clientX: 40, clientY: 40 });
    expect(bankTile("3").classList.contains("tile-drag-source")).toBe(true);
    pointer("pointercancel", window);

    pointer("pointerdown", bankTile("2"));
    pointer("pointermove", window, { clientX: 40, clientY: 40 });
    expect(bankTile("2").classList.contains("tile-drag-source")).toBe(false);
    pointer("pointercancel", window);
  });

  it("does not drag once the puzzle is won, and cleans up when unmounted mid-drag", async () => {
    const won = renderGame(
      makeState({
        status: "won",
        board: { ...makeState().board, "0,2": placed("p1", "5", "val") },
      }),
    );
    await settle();
    pointer("pointerdown", cell("0,2"));
    pointer("pointermove", window, { clientX: 40, clientY: 40 });
    expect(document.querySelector(".tile-drag-ghost")).toBeNull();
    won.unmount();

    const playing = renderGame(makeState());
    await settle();
    pointer("pointerdown", bankTile("2"));
    pointer("pointermove", window, { clientX: 40, clientY: 40 });
    expect(document.querySelector(".tile-drag-ghost")).not.toBeNull();
    playing.unmount();
    pointer("pointermove", window, { clientX: 80, clientY: 80 });
    expect(document.querySelector(".tile-drag-ghost")).toBeNull();
  });
});

describe("Game completion sweep", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.mocked(BoardService.validateBoard).mockReset();
    vi.useRealTimers();
  });

  const solvableState = () =>
    makeState({ bank: [{ id: "b1", val: "1", type: "val" }], initialBankSize: 1 });

  it("sweeps each formula before opening the completion dialog", async () => {
    vi.mocked(BoardService.validateBoard).mockReturnValue({
      valid: true,
      formulas: [
        ["0,0", "0,1"],
        ["0,1", "1,1"],
      ],
    });
    renderGame(solvableState());
    await settle();

    fireEvent.click(bankTile("1"));
    fireEvent.click(cell("0,2"));
    await settle();

    expect(screen.queryByRole("dialog", { name: "Perfect!" })).toBeNull();
    const plus = cell("0,1") as HTMLElement;
    expect(plus.classList.contains("tile-sweeping")).toBe(true);
    expect(plus.style.animation.split("tile-sweep").length - 1).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(document.querySelector(".tile-sweeping")).toBeNull();
    expect(await screen.findByRole("dialog", { name: "Perfect!" })).toBeTruthy();
  });

  it("stops a running sweep when the stage changes", async () => {
    vi.mocked(BoardService.validateBoard).mockReturnValue({
      valid: true,
      formulas: [["0,0", "0,1"]],
    });
    const view = renderGame(solvableState());
    await settle();

    fireEvent.click(bankTile("1"));
    fireEvent.click(cell("0,2"));
    await settle();
    expect(document.querySelector(".tile-sweeping")).not.toBeNull();

    view.rerender(
      <Game
        difficulty="Easy"
        stage={2}
        maxStage={5}
        initialState={solvableState()}
        onWin={vi.fn()}
        onBack={vi.fn()}
        onStageChange={vi.fn()}
        onStateChange={vi.fn()}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByRole("dialog", { name: "Perfect!" })).toBeNull();
  });
});
