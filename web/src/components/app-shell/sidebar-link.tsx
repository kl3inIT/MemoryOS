import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

/** One sidebar row that opens a page; folded to the rail it keeps its name and shows it as a tooltip. */
export function SidebarLink({
  to,
  params,
  label,
  icon,
  selected = false,
  activeOptions,
  variant,
  strong = false,
  onNavigate,
}: {
  to: LinkProps["to"];
  params?: LinkProps["params"];
  label: string;
  icon: ReactNode;
  selected?: boolean;
  /** Router matching for the link's own active state, which otherwise marks a parent path current on every child route. */
  activeOptions?: LinkProps["activeOptions"];
  variant?: "default" | "light";
  /** The label in the action weight, for the row that starts something rather than opens a list. */
  strong?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={selected} variant={variant} tooltip={label}>
        <Link
          to={to}
          params={params}
          activeOptions={activeOptions}
          aria-current={selected ? "page" : undefined}
          onClick={onNavigate}
        >
          {icon}
          <span className={strong ? "font-main-ui-action" : undefined}>{label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
