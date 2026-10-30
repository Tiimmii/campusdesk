import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// s12-3: the default sidebar/mobile-nav logo badge shows a school's own
// initials (e.g. "Demo School" -> "TS") instead of a hardcoded "AS"
// (CampusDesk) placeholder, so an unbranded tenant is still visually
// distinguishable from another rather than every school looking identical.
export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  // Code review fix: plain string indexing (e.g. words[0][0]) is a UTF-16
  // code-unit slice, which splits a surrogate pair (e.g. an emoji as the
  // first character) in half. Array.from is code-point aware.
  const firstChar = (word: string) => Array.from(word)[0] ?? "";
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  }
  return (firstChar(words[0]) + firstChar(words[1])).toUpperCase();
}

// Server Actions can only return serializable data, not a Blob/ArrayBuffer -
// this is the client-side half of that contract: reconstructs the file from
// the base64 string a Server Action returned and triggers a normal browser
// download via a throwaway object URL, no server round trip beyond the
// action call itself.
export function downloadBase64File(
  base64: string,
  fileName: string,
  mimeType: string,
) {
  const byteString = atob(base64);
  const bytes = new Uint8Array(byteString.length);
  for (let index = 0; index < byteString.length; index += 1) {
    bytes[index] = byteString.charCodeAt(index);
  }

  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Revoking on the next tick, not synchronously - some WebKit/Safari
  // versions can abort or corrupt the triggered download if the object URL
  // is revoked before the browser has started reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
