/**
 * Whether the web app shows its assistants (agents): the gallery and editor under `/agents`, the new-topic pages
 * under `/assistants`, the assistant sidebar, the assistant filter and faces of the history and the search dialog,
 * and the library's link to a file's assistant and filter by assistant files; and, in the administration, the page
 * "Quản lý trợ lý", the two agent permissions of a group, the Agent Builder's model and an MCP app's choice of
 * assistants. Off, every conversation opens as a plain chat with the home sidebar and the old addresses lead to it or
 * to the administration; a form that hides a control saves the value it was loaded with. The assistants, their
 * conversations, the stored grants and the API are kept as they are (owner decision, 2026-11-29).
 */
export const ASSISTANTS_SHOWN: boolean = false;
