// The top-bar button, the command palette and the "/" shortcut all ask the
// assistant sheet to open through one window event, so none of them needs to
// know about the others.
export const OPEN_ASSISTANT_EVENT = "campusdesk:open-assistant";

export function openAssistant() {
  window.dispatchEvent(new CustomEvent(OPEN_ASSISTANT_EVENT));
}
