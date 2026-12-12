import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import { Button, IconButton, Input, Tooltip, type IconButtonProps } from "@admitto/ui";
import "./rich-text.css";

/** The pieces the toolbars of the rich text editors share (the legal text, the mail Write view). */

export function ToolbarButton({
  label,
  icon,
  pressed,
  disabled,
  reason,
  size,
  onClick,
}: Readonly<{
  label: string;
  icon: string;
  pressed: boolean;
  disabled: boolean;
  /** Why the button is off, for a button that is off where the editor does not make that plain: shown after its name. Given only while it is off. */
  reason?: string;
  /** `sm` for a toolbar that shares its row with other small controls (the mail Write view); the default is the size of the legal text editor's. */
  size?: IconButtonProps["size"];
  onClick: () => void;
}>) {
  return (
    <Tooltip content={reason ? `${label}: ${reason}` : label}>
      <IconButton
        label={label}
        size={size}
        icon={<i className={`ti ti-${icon}`} aria-hidden="true" />}
        aria-pressed={pressed}
        className="rt-toolbar__button"
        disabled={disabled}
        onClick={onClick}
      />
    </Tooltip>
  );
}

/** The thin line between two groups of toolbar buttons. */
export function ToolbarRule() {
  return <span className="rt-toolbar__rule" aria-hidden="true" />;
}

/** What an editor makes of the address a person typed: the `href` to set, or the message that says why it is not allowed. */
export type LinkResolution = { href: string } | { error: string };

/**
 * The link field under the toolbar: it applies to the words that are selected, or changes the link the caret is in.
 * Each editor says which addresses it allows (`resolve`).
 */
export function LinkForm({
  editor,
  resolve,
  onClose,
}: Readonly<{ editor: Editor; resolve: (raw: string) => LinkResolution; onClose: () => void }>) {
  const [address, setAddress] = useState<string>(() => String(editor.getAttributes("link")["href"] ?? ""));
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inLink = editor.isActive("link");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function apply() {
    const link = resolve(address);
    if ("error" in link) {
      setError(link.error);
      return;
    }
    if (editor.state.selection.empty && !inLink) {
      setError("Select the words you want to turn into a link first.");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: link.href }).run();
    onClose();
  }

  function remove() {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    onClose();
  }

  function onEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  function onFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      apply();
    } else {
      onEscape(event);
    }
  }

  return (
    // Enter in the field applies the link, and Escape in the field or on a button leaves without it.
    <fieldset className="rt-link-form" aria-label="Link">
      <Input
        ref={inputRef}
        label="Link address"
        type="text"
        inputMode="url"
        autoComplete="off"
        placeholder="https://example.com"
        value={address}
        error={error ?? undefined}
        onKeyDown={onFieldKeyDown}
        onChange={(event) => {
          setAddress(event.target.value);
          setError(null);
        }}
      />
      <div className="rt-link-form__actions">
        <Button type="button" onClick={apply} onKeyDown={onEscape}>
          Apply
        </Button>
        {inLink && (
          <Button type="button" variant="secondary" onClick={remove} onKeyDown={onEscape}>
            Remove link
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onClose} onKeyDown={onEscape}>
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}
