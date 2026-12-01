import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { TooltipIconButton } from "@/components/composites/tooltip-icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Slider } from "@/components/ui/slider";
import { usePointerOpenedTrigger } from "@/hooks/use-pointer-opened-trigger";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { cn } from "@/lib/utils";
import { PLAYBACK_RATES, usePlayerValue, type MeetingPlayer } from "./meeting-player";
import { formatClock } from "./meetings-api";

/** What the arrow keys skip, and what J, L and the skip buttons do. */
const SHORT_SKIP_MS = 5_000;
const LONG_SKIP_MS = 10_000;
/** The seek bar moves by whole seconds under a pointer or a key. */
const SEEK_STEP_MS = 1_000;

/** A dialog or a confirmation open over the page. */
const OPEN_DIALOG = '[role="dialog"], [role="alertdialog"]';
/** Places that read every key themselves: a field, a menu or a list that finds an item as it is typed. */
const OWN_KEYS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="combobox"]';
/** Controls the space bar presses. */
const TAKES_SPACE =
  'button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="option"], [role^="menuitem"]';
/** Controls the arrow keys move within. */
const TAKES_ARROWS =
  '[role="slider"], [role="tablist"], [role="tab"], [role="menubar"], [role="radiogroup"], [role="radio"]';

/** A multiplication sign after the speed, such as 1.25×; numerals need no translation. */
function rateLabel(rate: number) {
  return `${rate}×`;
}

/**
 * The player of the whole recording, floating over the foot of the transcript as the library's selection bar does:
 * play and pause, ten seconds back and forward, where the meeting clock stands, a seek bar and the speed. Its
 * shortcuts work anywhere on the meeting page outside a field, a menu or a dialog: the space bar plays and pauses,
 * the arrows skip five seconds, J and L ten, and `[` and `]` change the speed; each control names its shortcut.
 *
 * Hidden, it slides down and fades out as the selection bar leaves, and leaves the tab order, so nothing on it can be
 * reached by accident.
 */
export function MeetingPlayerBar({
  player,
  hidden,
  onHeight,
}: {
  player: MeetingPlayer;
  hidden: boolean;
  /** Told how tall the bar is, so the transcript can end below it. */
  onHeight: (height: number) => void;
}) {
  const ui = useAppTranslation();
  const playing = usePlayerValue(player, (snapshot) => snapshot.playing);
  const at = usePlayerValue(player, (snapshot) => snapshot.at);
  const end = usePlayerValue(player, (snapshot) => snapshot.end);
  const rate = usePlayerValue(player, (snapshot) => snapshot.rate);
  // Where the seek bar is being dragged; the audio is sought once it is let go.
  const [scrub, setScrub] = useState<number>();
  const shown = Math.min(scrub ?? at, end);
  const speed = usePointerOpenedTrigger();
  const bar = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const measure = () => onHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onHeight]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(OWN_KEYS) || document.querySelector(OPEN_DIALOG)) return;
      const key = event.key;
      let act: (() => void) | undefined;
      if (key === " " && !event.shiftKey && !target?.closest(TAKES_SPACE))
        act = event.repeat ? () => undefined : () => player.toggle();
      else if (
        (key === "ArrowLeft" || key === "ArrowRight") &&
        !event.shiftKey &&
        !target?.closest(TAKES_ARROWS)
      )
        act = () => player.skip(key === "ArrowLeft" ? -SHORT_SKIP_MS : SHORT_SKIP_MS);
      else if (key === "j" || key === "J") act = () => player.skip(-LONG_SKIP_MS);
      else if (key === "l" || key === "L") act = () => player.skip(LONG_SKIP_MS);
      else if (key === "[") act = () => player.shiftRate(-1);
      else if (key === "]") act = () => player.shiftRate(1);
      if (!act) return;
      // The page does not scroll on the space bar, and the shortcut is not read as the reader moving the page.
      event.preventDefault();
      act();
    }
    // Before the page's own listeners, so they see the key as taken.
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [player]);

  // Two times and a slash read the same in every language.
  const clock = `${formatClock(shown)} / ${formatClock(end)}`;
  const back = ui("Lùi {{seconds}} giây", { seconds: LONG_SKIP_MS / 1000 });
  const forward = ui("Tới {{seconds}} giây", { seconds: LONG_SKIP_MS / 1000 });
  return (
    // The wrapper does the centring and lets the pointer through to the lines beside the bar.
    <div className="pointer-events-none flex justify-center">
      <div
        ref={bar}
        role="group"
        aria-label={ui("Nghe lại cuộc họp")}
        inert={hidden}
        data-hidden={hidden || undefined}
        className={cn(
          "pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-xl border border-border-default bg-surface-overlay px-3 py-2 shadow-lg duration-150 motion-reduce:animate-none",
          // It arrives and leaves as the selection bar does.
          hidden
            ? "pointer-events-none animate-out fill-mode-forwards fade-out slide-out-to-bottom-4"
            : "animate-in fade-in slide-in-from-bottom-4",
        )}
      >
        <TooltipIconButton
          size="sm"
          prominence="internal"
          aria-label={back}
          aria-keyshortcuts="J ArrowLeft"
          tooltip={
            <Shortcuts
              rows={[
                [back, "J"],
                [ui("Lùi {{seconds}} giây", { seconds: SHORT_SKIP_MS / 1000 }), "←"],
              ]}
            />
          }
          onClick={() => player.skip(-LONG_SKIP_MS)}
        >
          <RotateCcw />
        </TooltipIconButton>
        <TooltipIconButton
          size="sm"
          shape="round"
          prominence="secondary"
          aria-label={playing ? ui("Tạm dừng") : ui("Phát")}
          aria-keyshortcuts="Space"
          tooltip={<Shortcuts rows={[[playing ? ui("Tạm dừng") : ui("Phát"), ui("Phím cách")]]} />}
          onClick={() => player.toggle()}
        >
          {playing ? <Pause /> : <Play />}
        </TooltipIconButton>
        <TooltipIconButton
          size="sm"
          prominence="internal"
          aria-label={forward}
          aria-keyshortcuts="L ArrowRight"
          tooltip={
            <Shortcuts
              rows={[
                [forward, "L"],
                [ui("Tới {{seconds}} giây", { seconds: SHORT_SKIP_MS / 1000 }), "→"],
              ]}
            />
          }
          onClick={() => player.skip(LONG_SKIP_MS)}
        >
          <RotateCw />
        </TooltipIconButton>
        <span className="font-secondary-body whitespace-nowrap text-content-secondary tabular-nums">
          {clock}
        </span>
        {/* On a phone the seek bar takes a row of its own under the buttons. */}
        <Slider
          className="order-last min-w-24 basis-full sm:order-none sm:flex-1 sm:basis-0"
          min={0}
          max={Math.max(end, SEEK_STEP_MS)}
          step={SEEK_STEP_MS}
          value={[shown]}
          disabled={end === 0}
          aria-label={ui("Vị trí phát")}
          aria-valuetext={clock}
          onValueChange={([next]) => setScrub(next)}
          onValueCommit={([next]) => {
            setScrub(undefined);
            if (next !== undefined) player.seek(next);
          }}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <TooltipIconButton
              size="sm"
              prominence="internal"
              className="w-auto px-2"
              aria-label={ui("Tốc độ phát {{rate}}", { rate: rateLabel(rate) })}
              aria-keyshortcuts="[ ]"
              tooltip={
                <Shortcuts
                  rows={[
                    [ui("Chậm hơn"), "["],
                    [ui("Nhanh hơn"), "]"],
                  ]}
                />
              }
              {...speed.trigger}
            >
              {rateLabel(rate)}
            </TooltipIconButton>
          </DropdownMenuTrigger>
          {/* The menu is named by the button that opens it. */}
          <DropdownMenuContent align="end" side="top" {...speed.content}>
            <DropdownMenuRadioGroup
              value={String(rate)}
              onValueChange={(next) => player.setRate(Number(next))}
            >
              {PLAYBACK_RATES.map((value) => (
                <DropdownMenuRadioItem key={value} value={String(value)}>
                  {rateLabel(value)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

/** What a control does and the key that does it, one row each. */
function Shortcuts({ rows }: { rows: [label: string, key: string][] }) {
  return (
    <span className="flex flex-col gap-1">
      {rows.map(([label, key]) => (
        <span key={key} className="flex items-center justify-between gap-3">
          {label}
          <Kbd>{key}</Kbd>
        </span>
      ))}
    </span>
  );
}
