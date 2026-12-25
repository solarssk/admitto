import type { ReactNode } from "react";
import { IconButton } from "@admitto/ui";
import "./dialog-header.css";

export interface DialogHeaderProps {
  /** Id of the heading, the dialog's `aria-labelledby` target. */
  readonly titleId: string;
  readonly title: ReactNode;
  /** A Tabler icon element (`<i className="ti ti-user-plus" />`), shown in the round blue chip before the title. */
  readonly icon?: ReactNode;
  readonly description?: ReactNode;
  /** Id of the description, the dialog's `aria-describedby` target when it has one. */
  readonly descriptionId?: string;
  /** Shows the close button when given. */
  readonly onClose?: () => void;
  readonly closeDisabled?: boolean;
  /** `h3` for the small confirm-style dialogs, `h2` otherwise. */
  readonly headingLevel?: "h2" | "h3";
}

/** The header of every admin dialog: one icon style, one description style, one set of spacing. */
export function DialogHeader({
  titleId,
  title,
  icon,
  description,
  descriptionId,
  onClose,
  closeDisabled = false,
  headingLevel = "h2",
}: DialogHeaderProps) {
  const Heading = headingLevel;
  return (
    <div className="dialog-header">
      <div className="dialog-header__text">
        <Heading id={titleId} className="dialog-header__title">
          {icon && (
            <span className="dialog-header__icon" aria-hidden="true">
              {icon}
            </span>
          )}
          {title}
        </Heading>
        {description && (
          <p id={descriptionId} className="dialog-header__description">
            {description}
          </p>
        )}
      </div>
      {onClose && (
        <IconButton
          label="Close"
          onClick={onClose}
          disabled={closeDisabled}
          icon={<i className="ti ti-x" aria-hidden="true" />}
        />
      )}
    </div>
  );
}
