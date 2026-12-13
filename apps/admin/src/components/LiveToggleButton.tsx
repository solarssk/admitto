import { Button, type ButtonSize } from "@admitto/ui";
import "./live-toggle-button.css";

interface LiveToggleButtonProps {
  readonly live: boolean;
  readonly onToggle: () => void;
  readonly size?: ButtonSize;
}

/**
 * The Live / Paused switch of a list that refreshes itself: a green button whose antenna icon breathes while the list is live,
 * and a pause icon while it is not, so that an icon with no words still says what it is doing. One of these everywhere a log
 * can be live (Delivery log, Audit log), not a button of its own on each page. In a card header on a phone it is the icon only: that is
 * the rule of every card header (`card-actions-icons`), not a prop of its own.
 */
export function LiveToggleButton({ live, onToggle, size }: Readonly<LiveToggleButtonProps>) {
  return (
    <Button
      type="button"
      variant={live ? "success" : "secondary"}
      size={size}
      className="live-toggle"
      icon={<i className={live ? "ti ti-broadcast live-toggle__pulse" : "ti ti-player-pause"} aria-hidden="true" />}
      title={live ? "Live: the list updates by itself. Press to pause." : "Paused. Press to update the list by itself."}
      onClick={onToggle}
    >
      <span className="live-toggle__label">{live ? "Live" : "Paused"}</span>
    </Button>
  );
}

/**
 * The same signal for a view that is always live and has no pause (Overview, Reports): the green chip with the breathing antenna and the
 * word, not a button. One of these, so that Live looks the same wherever it is.
 */
export function LiveIndicator() {
  return (
    <output className="live-indicator" aria-label="Live">
      <i className="ti ti-broadcast live-toggle__pulse" aria-hidden="true" />
      <span>Live</span>
    </output>
  );
}
