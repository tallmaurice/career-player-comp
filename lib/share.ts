// Share-mode choice, kept pure so it can be tested. The tap handler must call
// navigator.share first thing, synchronously, with whatever is already in
// memory: Safari drops the share sheet if an await comes before it.
export type ShareMode = "file" | "link" | "copy" | "download";

export function pickShareMode(o: {
  hasShare: boolean;
  file: File | null;
  canShareFiles: boolean;
  hasClipboard: boolean;
}): ShareMode {
  if (o.hasShare && o.file && o.canShareFiles) return "file";
  if (o.hasShare) return "link";
  if (o.hasClipboard) return "copy";
  return "download";
}

export function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}
