/* Shared container constants for the five pages (Dashboard / Requirements / Cases / Releases / Insights).
 *
 * Each page used to carry its own copy of PAGE / PANEL_HEAD / PANEL_BODY:
 *   - no max width: on a 2560px screen a single line could reach 2138px (~178 characters), far wider than a person can scan;
 *   - page and panel shared one color (both background-primary), so a panel with only a 1px border had no real edge;
 *   - one change meant five copies, which drift sooner or later (the Insights PANEL gained shadow-xs because of staggered edits).
 *
 * Now there is one source. The page background uses secondary (panels stay primary, layered by background difference + shadow).
 */

/* Page container: fills the available width (by decision there is no 1440 max width: the board spreads its columns, and the other pages follow on wide screens).
   Spacing comes only from gap; child blocks no longer add their own margin. */
export const PAGE = 'flex min-w-0 flex-col gap-4 overflow-auto bg-background-secondary-default p-4 [&>*]:shrink-0 [&>*]:w-full'
export const PANEL = 'flex min-w-0 flex-col overflow-hidden rounded-xl border border-separator-border bg-background-primary-default shadow-xs'
export const PANEL_HEAD = 'flex flex-wrap items-center gap-2 border-b border-separator-border px-4 py-3 text-body-2-medium text-text-primary'
export const PANEL_BODY = 'flex min-w-0 flex-col gap-3 p-4'
/* Sticky filter row / section tabs: on long pages they would scroll away, and at 1600px you would have to scroll back to change the range.
   The background matches the page (otherwise content shows through from below); a bottom border marks it as a toolbar layer. */
export const STICKY = 'sticky top-0 z-10 flex min-w-0 flex-wrap items-center gap-2 border-b border-separator-border bg-background-secondary-default py-2'
