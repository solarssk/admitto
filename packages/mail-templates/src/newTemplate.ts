/**
 * What a template made with "New template" starts as. It is written in the frame the admin's Write view writes (the standard
 * head, body and section), so it opens in Write; a test in `apps/admin` pins that the two stay the same.
 */
export const NEW_TEMPLATE_SUBJECT = "Your message for {{event_name}}";

export const NEW_TEMPLATE_BODY_MJML = `<mjml>
  <mj-head>
    <mj-attributes>
      <mj-all font-family="Arial, Helvetica, sans-serif" />
      <mj-text font-size="16px" line-height="24px" color="#333333" />
    </mj-attributes>
  </mj-head>
  <mj-body background-color="#f4f4f4" width="600px">
    <mj-section background-color="#ffffff" padding="24px">
      <mj-column>
        <mj-text padding-bottom="16px">
          Hi {{first_name}},
        </mj-text>
        <mj-text padding-bottom="16px">
          Edit this template before sending.
        </mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;
