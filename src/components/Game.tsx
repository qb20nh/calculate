import type { FunctionalComponent } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BoardGrid, SWEEP_TILE_MS } from "@/components/game/BoardGrid";
import { CompletionDialog, ResetDialog } from "@/components/game/GameDialogs";
import { GameLoadingShell } from "@/components/game/GameShells";
import { getBoardLayout, groupBankTiles, sortTiles } from "@/components/game/gameUtils";
import { InventoryBank } from "@/components/game/InventoryBank";
import { StageHeader } from "@/components/game/StageHeader";
import { useBoardPan } from "@/components/game/useBoardPan";
import { useDialogFocus } from "@/components/game/useDialogFocus";
import { useGameValidation } from "@/components/game/useGameValidation";
import { useInventoryScroll } from "@/components/game/useInventoryScroll";
import { createGameState, useStandardGameState } from "@/components/game/useStandardGameState";
import {
  type DragSource,
  type DropTarget,
  ghostTransform,
  useTileDrag,
} from "@/components/game/useTileDrag";
import { useAppReadinessSignal } from "@/hooks/useAppReadinessSignal";
import { useAppSettings } from "@/lib/appSettings";
import { cn } from "@/lib/utils";
import type { TileData } from "@/services/math";
import type { GameMode, GameState } from "@/services/storage";

export { GameLoadingShell, UnavailableLevelShell } from "@/components/game/GameShells";

/** Delay between neighbouring tiles of one formula in the completion sweep. */
const SWEEP_STEP_MS = 45;
/** Pause between one formula's sweep and the next. */
const SWEEP_GAP_MS = 90;

const buildSweepDelays = (formulas: string[][]) => {
  const delays = new Map<string, number[]>();
  let start = 0;
  for (const keys of formulas) {
    keys.forEach((key, index) => {
      const list = delays.get(key) ?? [];
      list.push(start + index * SWEEP_STEP_MS);
      delays.set(key, list);
    });
    start += keys.length * SWEEP_STEP_MS + SWEEP_GAP_MS;
  }
  const totalMs = Math.max(0, start - SWEEP_GAP_MS - SWEEP_STEP_MS) + SWEEP_TILE_MS;
  return { delays, totalMs };
};

export interface GameStateChangeContext {
  clearedResetTilePlaced?: boolean;
}

interface GameProps {
  difficulty: GameMode;
  stage: number;
  maxStage: number;
  initialState?: GameState | null;
  createNewGame?: () => GameState;
  showNextLevelButton?: boolean;
  persistInitialState?: boolean;
  onWin: (newStage: number) => void;
  onBack: () => void;
  onStageChange: (newStage: number) => void;
  onStateChange: (state: GameState, context?: GameStateChangeContext) => void;
}

export const Game: FunctionalComponent<GameProps> = ({
  difficulty,
  stage,
  maxStage,
  initialState,
  createNewGame,
  showNextLevelButton = true,
  persistInitialState = initialState !== null && initialState !== undefined,
  onWin,
  onBack,
  onStageChange,
  onStateChange,
}) => {
  const { copy, t } = useAppSettings();
  const resetGridMetricsRef = useRef<() => void>(() => {});
  const onStateChangeRef = useRef(onStateChange);
  const hasHandledFirstStateRef = useRef(false);
  const saveFirstStateRef = useRef(persistInitialState);
  const preserveClearedSaveUntilTilePlacementRef = useRef(false);
  const clearClearedSaveOnNextStateChangeRef = useRef(false);
  const handleGenerated = useCallback(() => resetGridMetricsRef.current(), []);
  const { gameState, setGameState, showLoadingShell, isLoadingVisible } = useStandardGameState({
    difficulty,
    stage,
    initialState,
    onGenerated: handleGenerated,
  });
  const boardPan = useBoardPan(gameState);
  resetGridMetricsRef.current = boardPan.resetGridMetrics;

  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isResetDialogOpen, setIsResetDialogOpen] = useState(false);
  const [isCompletionDialogOpen, setIsCompletionDialogOpen] = useState(false);
  const [sweepDelays, setSweepDelays] = useState<Map<string, number[]> | null>(null);
  const sweepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopSweep = useCallback(() => {
    if (sweepTimerRef.current !== null) clearTimeout(sweepTimerRef.current);
    sweepTimerRef.current = null;
    setSweepDelays(null);
  }, []);

  // A pending sweep must not open the dialog on another stage or after unmounting.
  useEffect(() => stopSweep, [stopSweep, stage, difficulty]);

  const handleSolved = useCallback(
    (formulas: string[][]) => {
      stopSweep();
      if (formulas.length === 0) {
        setIsCompletionDialogOpen(true);
        return;
      }
      const { delays, totalMs } = buildSweepDelays(formulas);
      setSweepDelays(delays);
      sweepTimerRef.current = setTimeout(() => {
        sweepTimerRef.current = null;
        setSweepDelays(null);
        setIsCompletionDialogOpen(true);
      }, totalMs);
    },
    [stopSweep],
  );

  const gameContentRef = useRef<HTMLDivElement>(null);
  const inventoryRef = useRef<HTMLDivElement>(null);
  const resetDialogRef = useRef<HTMLDialogElement>(null);
  const resetCancelRef = useRef<HTMLButtonElement>(null);
  const completionDialogRef = useRef<HTMLDialogElement>(null);
  const completionDismissRef = useRef<HTMLButtonElement>(null);
  const supportsModalDialog =
    typeof HTMLDialogElement !== "undefined" &&
    typeof HTMLDialogElement.prototype.showModal === "function";

  const isDialogOpen = isResetDialogOpen || isCompletionDialogOpen;
  const { canScrollLeft, canScrollRight, checkScroll } = useInventoryScroll(
    inventoryRef,
    gameState?.bank,
  );

  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  const dismissCompletionDialog = useCallback(() => {
    setIsCompletionDialogOpen(false);
    setGameState((prev) =>
      prev
        ? {
            ...prev,
            status: "playing",
            solvedAcknowledged: true,
          }
        : prev,
    );
  }, [setGameState]);

  useAppReadinessSignal(gameState !== null, "game");

  useEffect(() => {
    const mainContent = gameContentRef.current;
    if (!mainContent) return;

    if (isDialogOpen) {
      mainContent.setAttribute("inert", "");
      mainContent.setAttribute("aria-hidden", "true");
    } else {
      mainContent.removeAttribute("inert");
      mainContent.removeAttribute("aria-hidden");
    }

    return () => {
      mainContent.removeAttribute("inert");
      mainContent.removeAttribute("aria-hidden");
    };
  }, [isDialogOpen]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog || !supportsModalDialog) return;
    if (isResetDialogOpen && !dialog.hasAttribute("open")) {
      dialog.showModal();
    }
  }, [isResetDialogOpen, supportsModalDialog]);

  useEffect(() => {
    const dialog = completionDialogRef.current;
    if (!dialog || !supportsModalDialog) return;
    if (isCompletionDialogOpen && !dialog.hasAttribute("open")) {
      dialog.showModal();
    }
  }, [isCompletionDialogOpen, supportsModalDialog]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog || !isResetDialogOpen) return;

    const handleCancel = (event: Event) => {
      event.preventDefault();
      setIsResetDialogOpen(false);
    };

    dialog.addEventListener("cancel", handleCancel);
    return () => dialog.removeEventListener("cancel", handleCancel);
  }, [isResetDialogOpen]);

  useEffect(() => {
    const dialog = completionDialogRef.current;
    if (!dialog || !isCompletionDialogOpen) return;

    const handleCancel = (event: Event) => {
      event.preventDefault();
      dismissCompletionDialog();
    };

    dialog.addEventListener("cancel", handleCancel);
    return () => dialog.removeEventListener("cancel", handleCancel);
  }, [dismissCompletionDialog, isCompletionDialogOpen]);

  useDialogFocus({
    isDialogOpen,
    isResetDialogOpen,
    resetCancelRef,
    completionDismissRef,
  });

  useEffect(() => {
    if (gameState) {
      if (!hasHandledFirstStateRef.current) {
        hasHandledFirstStateRef.current = true;
        // Generated baselines are deterministic; saving them would overwrite another in-progress stage.
        if (!saveFirstStateRef.current) return;
      }
      if (preserveClearedSaveUntilTilePlacementRef.current) {
        return;
      }

      const context = clearClearedSaveOnNextStateChangeRef.current
        ? { clearedResetTilePlaced: true }
        : undefined;
      clearClearedSaveOnNextStateChangeRef.current = false;
      onStateChangeRef.current({ ...gameState, difficulty, stage }, context);
    }
  }, [gameState, difficulty, stage]);

  useGameValidation({
    gameState,
    difficulty,
    copy,
    t,
    setGameState,
    setSelectedTileId,
    setToast,
    onSolved: handleSolved,
  });

  const groupedBank = useMemo(() => (gameState ? groupBankTiles(gameState.bank) : []), [gameState]);

  const selectedTileType = useMemo<TileData["type"] | null>(() => {
    if (!gameState || !selectedTileId) return null;
    return gameState.bank.find((tile) => tile.id === selectedTileId)?.type ?? null;
  }, [gameState, selectedTileId]);

  const handleBoardClick = (key: string) => {
    if (gameState?.status !== "playing") return;

    const cell = gameState.board[key];
    if (cell?.isGiven) return;

    setGameState((prev) => {
      if (!prev) return null;
      const next: GameState = {
        ...prev,
        board: { ...prev.board },
        bank: [...prev.bank],
        solvedAcknowledged: false,
      };

      if (selectedTileId) {
        const bankIdx = next.bank.findIndex((tile) => tile.id === selectedTileId);
        if (bankIdx === -1) return prev;
        const tile = next.bank[bankIdx] as TileData;
        markTilePlacedFromBank();

        if (cell) {
          next.bank[bankIdx] = { id: cell.id, val: cell.val, type: cell.type };
        } else {
          next.bank.splice(bankIdx, 1);
        }

        next.board[key] = { id: tile.id, val: tile.val, type: tile.type, isGiven: false };
        setSelectedTileId(null);
      } else if (cell) {
        next.bank.push({ id: cell.id, val: cell.val, type: cell.type });
        delete next.board[key];
        sortTiles(next.bank);
      }

      return next;
    });
  };

  const markTilePlacedFromBank = () => {
    if (preserveClearedSaveUntilTilePlacementRef.current) {
      preserveClearedSaveUntilTilePlacementRef.current = false;
      clearClearedSaveOnNextStateChangeRef.current = true;
    }
  };

  const handleTileDrop = (source: DragSource, target: DropTarget) => {
    setSelectedTileId(null);
    setGameState((prev) => {
      if (!prev || prev.status !== "playing") return prev;
      const next: GameState = {
        ...prev,
        board: { ...prev.board },
        bank: [...prev.bank],
        solvedAcknowledged: false,
      };

      if (source.from === "bank") {
        if (target.to !== "board") return prev;
        const bankIdx = next.bank.findIndex((tile) => tile.id === source.tileId);
        const tile = next.bank[bankIdx];
        const existing = next.board[target.key];
        if (!tile || existing?.isGiven) return prev;

        if (existing) {
          next.bank[bankIdx] = { id: existing.id, val: existing.val, type: existing.type };
        } else {
          next.bank.splice(bankIdx, 1);
        }
        next.board[target.key] = { id: tile.id, val: tile.val, type: tile.type, isGiven: false };
        markTilePlacedFromBank();
        return next;
      }

      const moving = next.board[source.key];
      if (!moving || moving.isGiven) return prev;

      if (target.to === "bank") {
        next.bank.push({ id: moving.id, val: moving.val, type: moving.type });
        delete next.board[source.key];
        sortTiles(next.bank);
        return next;
      }

      if (target.key === source.key) return prev;
      const existing = next.board[target.key];
      if (existing?.isGiven) return prev;
      if (existing) {
        next.board[source.key] = existing;
      } else {
        delete next.board[source.key];
      }
      next.board[target.key] = moving;
      return next;
    });
  };

  const tileDrag = useTileDrag({
    enabled: gameState?.status === "playing" && sweepDelays === null,
    onDrop: handleTileDrop,
  });
  const activeDrag = tileDrag.activeDrag;
  const dragSource = activeDrag?.source;

  const confirmResetLevel = () => {
    stopSweep();
    const newGame = createNewGame ? createNewGame() : createGameState(stage, difficulty);
    preserveClearedSaveUntilTilePlacementRef.current =
      gameState?.status === "won" || gameState?.solvedAcknowledged === true;
    setGameState(newGame);
    setSelectedTileId(null);
    setIsCompletionDialogOpen(false);
    setIsResetDialogOpen(false);
    boardPan.resetGridMetrics();
  };

  if (!gameState) {
    return (
      <GameLoadingShell
        difficulty={difficulty}
        stage={stage}
        maxStage={maxStage}
        onBack={onBack}
        onStageChange={onStageChange}
      />
    );
  }

  const { board, status } = gameState;
  const boardLayout = getBoardLayout(board);

  return (
    <div className="theme-page-bg relative h-dvh w-full overflow-hidden">
      {showLoadingShell && (
        <div
          className={cn(
            "absolute inset-0 z-10 transition-opacity duration-200",
            isLoadingVisible ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        >
          <GameLoadingShell
            difficulty={difficulty}
            stage={stage}
            maxStage={maxStage}
            onBack={onBack}
            onStageChange={onStageChange}
          />
        </div>
      )}

      <div
        className={cn("absolute inset-0 flex flex-col", isLoadingVisible && "pointer-events-none")}
      >
        <div ref={gameContentRef} className="flex h-full min-h-0 flex-1 flex-col">
          <StageHeader
            difficulty={difficulty}
            stage={stage}
            maxStage={maxStage}
            status={status}
            onBack={onBack}
            onStageChange={onStageChange}
            onReset={() => setIsResetDialogOpen(true)}
          />

          <div className="flex min-h-0 flex-1 flex-col animate-fade-in-soft">
            <BoardGrid
              board={board}
              boardContainerRef={boardPan.boardContainerRef}
              panContainerRef={boardPan.panContainerRef}
              panOffset={boardPan.panOffset}
              rows={boardLayout.rows}
              cols={boardLayout.cols}
              minR={boardLayout.minR}
              minC={boardLayout.minC}
              fringe={boardLayout.fringe}
              toast={toast}
              selectedTileId={selectedTileId}
              selectedTileType={selectedTileType}
              draggingKey={dragSource?.from === "board" ? dragSource.key : null}
              sweepDelays={sweepDelays}
              onBoardClick={handleBoardClick}
              onTilePointerDown={(event, key, tile) =>
                tileDrag.startDrag(event, { from: "board", key }, tile)
              }
              onPointerDown={boardPan.handlePointerDown}
              onPointerMove={boardPan.handlePointerMove}
              onPointerUp={boardPan.handlePointerUp}
              onClickCapture={boardPan.handleCaptureClick}
            />

            <InventoryBank
              groups={groupedBank}
              selectedTileId={selectedTileId}
              status={status}
              inventoryRef={inventoryRef}
              canScrollLeft={canScrollLeft}
              canScrollRight={canScrollRight}
              onScroll={checkScroll}
              onSelectTile={setSelectedTileId}
              draggingTileId={dragSource?.from === "bank" ? dragSource.tileId : null}
              onTilePointerDown={(event, tile) =>
                tileDrag.startDrag(event, { from: "bank", tileId: tile.id }, tile)
              }
            />
          </div>
        </div>
      </div>

      {activeDrag && (
        <div
          ref={tileDrag.ghostRef}
          aria-hidden="true"
          className={cn("tile tile-drag-ghost text-xl md:text-2xl", `tile-${activeDrag.tile.type}`)}
          style={{
            width: `${activeDrag.width}px`,
            height: `${activeDrag.height}px`,
            transform: ghostTransform(activeDrag.left, activeDrag.top),
          }}
        >
          {activeDrag.tile.val}
        </div>
      )}

      <ResetDialog
        dialogRef={resetDialogRef}
        cancelRef={resetCancelRef}
        supportsModalDialog={supportsModalDialog}
        isOpen={isResetDialogOpen}
        onCancel={() => setIsResetDialogOpen(false)}
        onConfirm={confirmResetLevel}
      />

      <CompletionDialog
        dialogRef={completionDialogRef}
        dismissRef={completionDismissRef}
        supportsModalDialog={supportsModalDialog}
        isOpen={isCompletionDialogOpen}
        showNextLevelButton={showNextLevelButton}
        onDismiss={dismissCompletionDialog}
        onNextLevel={() => onWin(stage + 1)}
      />
    </div>
  );
};
