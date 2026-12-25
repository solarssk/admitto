/** A valid MJML document around some markup: for a test that needs a body the template functions
 * accept (they compile every body as MJML) and does not care how it looks. */
export function mjmlBody(inner: string): string {
  return `<mjml><mj-body><mj-section><mj-column><mj-text>${inner}</mj-text></mj-column></mj-section></mj-body></mjml>`;
}
