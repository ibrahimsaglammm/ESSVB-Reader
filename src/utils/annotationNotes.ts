export const EXTRA_NOTE_SEPARATOR = "\n---ESSVB_NOTE---\n";

/**
 * Parses a stored annotation `noteText` field into discrete note entries.
 * Single plain-text notes remain a 1-element array so existing DB rows work seamlessly.
 */
export function parseAnnotationNotes(noteText: string | null | undefined): string[] {
  if (!noteText) return [];
  const trimmed = noteText.trim();
  if (!trimmed) return [];
  return trimmed
    .split(EXTRA_NOTE_SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Serializes note entries back to the compact `annotations.note_text` string.
 */
export function serializeAnnotationNotes(entries: string[]): string {
  return entries
    .map((e) => e.trim())
    .filter((e) => e.length > 0)
    .join(EXTRA_NOTE_SEPARATOR);
}

export function appendExtraNote(existingNoteText: string, newEntry: string): string {
  const cleanNew = newEntry.trim();
  if (!cleanNew) return existingNoteText;
  const current = parseAnnotationNotes(existingNoteText);
  return serializeAnnotationNotes([...current, cleanNew]);
}

export function updateExtraNoteAt(
  existingNoteText: string,
  index: number,
  updatedEntry: string,
): string {
  const current = parseAnnotationNotes(existingNoteText);
  if (index < 0 || index >= current.length) return existingNoteText;
  const clean = updatedEntry.trim();
  if (!clean) {
    return serializeAnnotationNotes(current.filter((_, i) => i !== index));
  }
  return serializeAnnotationNotes(current.map((item, i) => (i === index ? clean : item)));
}

export function removeExtraNoteAt(existingNoteText: string, index: number): string {
  const current = parseAnnotationNotes(existingNoteText);
  return serializeAnnotationNotes(current.filter((_, i) => i !== index));
}
