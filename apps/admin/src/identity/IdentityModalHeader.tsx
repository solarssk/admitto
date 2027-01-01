import type { ReactNode } from "react";
import { DialogHeader } from "../components/DialogHeader.js";

/** Shared header for the identity provider / Cloudflare Access editor modals — title (always
 * rendered, since it's the dialog's aria-labelledby target) + close button, plus an optional
 * leading entity icon, status badge next to the title, and subtitle line below, all conditional
 * on the caller's own loaded/ready state. `icon` matches the same per-provider-type glyph
 * IdentityProvidersPanel's own list rows already use (.identity-row-icon: shield-lock for OIDC,
 * brand-cloudflare for Cloudflare Access) - carrying that same visual anchor from the list row
 * into the editor gives continuity between the two instead of the editor reading as unrelated to
 * which row opened it (PO report: a standard other popups already follow). */
export function IdentityModalHeader({
  titleId,
  title,
  icon,
  badge,
  subtitle,
  onClose,
  closeDisabled = false,
}: Readonly<{
  titleId: string;
  title: string;
  icon?: ReactNode;
  badge?: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  closeDisabled?: boolean;
}>) {
  return (
    <DialogHeader
      titleId={titleId}
      title={
        <>
          {title}
          {badge}
        </>
      }
      icon={icon}
      description={subtitle}
      onClose={onClose}
      closeDisabled={closeDisabled}
    />
  );
}
