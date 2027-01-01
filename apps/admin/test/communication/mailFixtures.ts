// MJML the Write view opens, written the way it writes it: the pieces the tests of the model, of the editor and of the page build their templates from.

/** The standard frame the built-in templates are written in, around the given blocks. */
export function frame(blocks: string): string {
  return `<mjml>
  <mj-head>
    <mj-attributes>
      <mj-all font-family="Arial, Helvetica, sans-serif" />
      <mj-text font-size="16px" line-height="24px" color="#333333" />
    </mj-attributes>
  </mj-head>
  <mj-body background-color="#f4f4f4" width="600px">
    <mj-section background-color="#ffffff" padding="24px">
      <mj-column>
${blocks}
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;
}

/** A text block as Write writes it. */
export const textBlock = (inner: string, attrs = 'padding-bottom="16px"') => `        <mj-text ${attrs}>\n          ${inner}\n        </mj-text>`;
export const TITLE_ATTRS = 'align="center" font-size="22px" font-weight="bold" padding-bottom="8px"';
export const SMALL_ATTRS = 'align="center" font-size="14px" color="#666666" padding-top="16px"';
export const BUTTON_ATTRS = 'href="https://example.com" background-color="#206bc4" color="#ffffff" font-size="16px" inner-padding="12px 24px" border-radius="4px"';
export const buttonBlock = (label: string, attrs = BUTTON_ATTRS) => `        <mj-button ${attrs}>\n          ${label}\n        </mj-button>`;
export const IMAGE_ATTRS = 'src="{{logo_url}}" alt="" width="200px" height="200px" padding-top="24px" padding-bottom="8px"';
export const imageBlock = (attrs: string) => `        <mj-image ${attrs} />`;
export const DIVIDER = '        <mj-divider border-width="1px" border-color="#e5e7eb" padding="16px 0" />';
