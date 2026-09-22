// Shared "copy to clipboard, with a fallback for when the async Clipboard
// API rejects or hangs (no user-activation/permission context)" behavior -
// used by every copiable terminal-style block (ErrorTerminal, CodeTerminal)
// so all of them behave identically instead of each re-implementing it.
export function useClipboardCopy() {
  const copied = ref(false);

  async function copy(text: string) {
    const clipboardSucceeded = await Promise.race([
      navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 400)),
    ]);
    if (!clipboardSucceeded) {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } catch {
        // Nothing more we can do - both copy paths are unavailable in this context.
      }
      document.body.removeChild(textarea);
    }
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  }

  return { copied, copy };
}
