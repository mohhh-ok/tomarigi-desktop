/** Attributes for elements that jump to the terminal pane on click (Perch rows, event cards, garden birds).
 * Nothing is added for ones that can't be matched (Codex, mock) = clicking does nothing and the look doesn't change.
 * keyboard: also a button to the keyboard, jumping on Enter or Space on the element itself (a control inside it keeps
 * its own keys) */
export function focusProps(
  id: string,
  onFocus?: (id: string) => void,
  canFocus?: (id: string) => boolean,
  opts?: { keyboard?: boolean },
): FocusProps {
  if (!onFocus || !canFocus?.(id)) return {};
  const jump = () => onFocus(id);
  if (!opts?.keyboard) return { className: "focusable", onClick: jump };
  return {
    className: "focusable",
    onClick: jump,
    role: "button",
    tabIndex: 0,
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      jump();
    },
  };
}

interface FocusProps {
  className?: string;
  onClick?: () => void;
  role?: "button";
  tabIndex?: number;
  onKeyDown?: (e: { target: unknown; currentTarget: unknown; key: string; preventDefault: () => void }) => void;
}
