/** The most characters one attendee's company, and one attendee's department, may hold. The admin API
 * (add, edit and bulk set) and the file import share it, so a value one of them takes is never one the other turns
 * away. A character is a Unicode code point, the way zod's `max` counts it. */
export const ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH = 200;
