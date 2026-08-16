/**
 * Copy text in both the Electron desktop app and a regular browser.
 * Electron uses a privileged, narrowly scoped preload bridge because the
 * renderer's Clipboard API can be denied by the app's permission policy.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (window.electronAPI?.clipboardWriteText) {
    try {
      return await window.electronAPI.clipboardWriteText(text);
    } catch {
      // Fall through to the browser implementations.
    }
  }

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Older or permission-restricted browsers may still support execCommand.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();

  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}
