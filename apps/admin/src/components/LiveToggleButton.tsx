import { Button, type ButtonSize } from "@admitto/ui";
import "./live-toggle-button.css";

interface LiveToggleButtonProps {
  readonly live: boolean;
  readonly onToggle: () => void;
  readonly size?: ButtonSize;
  /** Under 480px only the icon stays (the words remain its name for a screen reader), for a row of header actions that has no room for them. */
  readonly compactOnPhone?: boolean;
}

/**
 * The Live / Paused switch of a list that refreshes itself: a green button whose antenna icon breathes while the list is live,
 * and a pause icon while it is not, so that an icon with no words still says what it is doing. One of these everywhere a log
 * can be live (Delivery log, Audit log), not a button of its own on each page.
 */
export function LiveToggleButton({ live, onToggle, size, compactOnPhone = false }: Readonly<LiveToggleButtonProps>) {
  return (
    <Button
      type="button"
      variant={live ? "success" : "secondary"}
      size={size}
      className={compactOnPhone ? "live-toggle live-toggle--compact" : "live-toggle"}
      icon={<i className={live ? "ti ti-broadcast live-toggle__pulse" : "ti ti-player-pause"} aria-hidden="true" />}
      title={live ? "Live: the list updates by itself. Press to pause." : "Paused. Press to update the list by itself."}
      onClick={onToggle}
    >
      <span className="live-toggle__label">{live ? "Live" : "Paused"}</span>
    </Button>
  );
}
