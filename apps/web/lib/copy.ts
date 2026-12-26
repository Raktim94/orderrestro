// Many restaurants open the app over plain http:// on their own network, where
// browsers do not provide navigator.clipboard. Fall back to the copy event so
// the Copy buttons still work there. Rejects when neither way works.
export function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  let written = false;
  const write = (e: ClipboardEvent) => {
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
    written = Boolean(e.clipboardData);
  };
  document.addEventListener("copy", write);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", write);
  }
  return written ? Promise.resolve() : Promise.reject(new Error("Copy is not available"));
}
