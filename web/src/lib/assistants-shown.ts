/**
 * Whether the web app shows its assistants (agents): the gallery and editor under `/agents`, the new-topic pages
 * under `/assistants`, the assistant sidebar, the assistant filter and faces of the history and the search dialog,
 * and the library's link to a file's assistant. Off, every conversation opens as a plain chat with the home sidebar
 * and the old addresses lead to it; the assistants, their conversations and the API are kept as they are, and the
 * administration page stays for the people who manage them (owner decision, 2026-11-29).
 */
export const ASSISTANTS_SHOWN: boolean = false;
