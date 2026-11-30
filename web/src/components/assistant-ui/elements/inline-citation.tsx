"use client";

import { useId, useRef, type ComponentProps, type ReactNode } from "react";
import { HoverCard } from "radix-ui";
import { cn } from "@/lib/utils";

// Adapt the registry's fixed-sentence specimen for streamed markdown and Radix.
export function InlineCitation({
  preview,
  open,
  onOpenChange,
  icon,
  className,
  children,
  onClick,
  ...props
}: ComponentProps<"button"> & {
  preview: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Decorative source glyph shown before the label. */
  icon?: ReactNode;
}) {
  const previewId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  // Pressed since the pointer last entered or the focus last arrived: the click opened the source, not the card.
  const pressed = useRef(false);
  return (
    <HoverCard.Root
      open={open}
      onOpenChange={(next) => {
        // Radix starts an opening on pointer enter and another on focus and loses the first, which on a busy page runs
        // after the mark was clicked and left, with nothing left to close it. A card opens only while its mark is
        // hovered or focused, and not after a click until the pointer comes back, as Radix's Tooltip does.
        if (next && (pressed.current || !trigger.current?.matches(":hover, :focus"))) return;
        onOpenChange(next);
      }}
      openDelay={100}
      closeDelay={150}
    >
      <HoverCard.Trigger asChild>
        <button
          {...props}
          ref={trigger}
          type="button"
          data-slot="inline-citation"
          aria-describedby={open ? previewId : undefined}
          onPointerEnter={(event) => {
            pressed.current = false;
            props.onPointerEnter?.(event);
          }}
          onBlur={(event) => {
            pressed.current = false;
            props.onBlur?.(event);
          }}
          onClick={(event) => {
            pressed.current = true;
            onOpenChange(false);
            onClick?.(event);
          }}
          className={cn(
            "ms-0.5 inline-flex max-w-52 items-center gap-1 rounded-md border border-border-subtle px-1.5 py-px align-baseline text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
            open
              ? "border-border-strong bg-surface-sunken text-content-primary"
              : "bg-surface-subtle text-content-secondary hover:border-border-default hover:bg-surface-sunken hover:text-content-primary",
            className,
          )}
        >
          {icon}
          <span className="truncate">{children}</span>
        </button>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          id={previewId}
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-border-default bg-surface-overlay p-4 text-content-primary shadow-lg outline-none"
        >
          {preview}
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
