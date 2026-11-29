import { useState } from "react";
import { BookOpen, Check, Download, Edit3, NotebookPen, Search, Trash2, X } from "lucide-react";
import { translate } from "../../i18n";
import { useAppStore } from "../../store/useAppStore";
import {
  appendExtraNote,
  parseAnnotationNotes,
  removeExtraNoteAt,
  updateExtraNoteAt,
} from "../../utils/annotationNotes";
import { getHighlightToken, getNoteQuoteStyle } from "../../utils/highlights";

export function GlobalNotesView() {
  const lang = useAppStore((s) => s.settings.language);
  const books = useAppStore((s) => s.books);
  const notes = useAppStore((s) => s.globalAnnotations);

  const loadGlobalAnnotations = useAppStore((s) => s.loadGlobalAnnotations);
  const updateAnnotation = useAppStore((s) => s.updateAnnotation);
  const deleteAnnotation = useAppStore((s) => s.deleteAnnotation);
  const exportNotes = useAppStore((s) => s.exportNotes);
  const jumpToAnnotation = useAppStore((s) => s.jumpToAnnotation);

  const [bookFilter, setBookFilter] = useState("");
  const [search, setSearch] = useState("");
  const [addingNoteForId, setAddingNoteForId] = useState<string | null>(null);
  const [newNoteText, setNewNoteText] = useState("");
  const [editingSubNote, setEditingSubNote] = useState<{
    annId: string;
    index: number;
    text: string;
  } | null>(null);

  const handleFilterChange = (nextBook: string, nextSearch: string) => {
    setBookFilter(nextBook);
    setSearch(nextSearch);
    void loadGlobalAnnotations(nextBook || undefined, nextSearch || undefined);
  };

  return (
    <div className="library-main" style={{ width: "100%" }} data-testid="notes-view">
      <div className="library-toolbar">
        <h2 style={{ margin: 0, fontSize: "16px", marginRight: "8px" }}>
          {translate(lang, "notesGlobalTitle")}
        </h2>

        <div style={{ display: "flex", alignItems: "center", gap: "6px", flex: "1 1 240px" }}>
          <Search size={15} aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => handleFilterChange(bookFilter, e.target.value)}
            placeholder={translate(lang, "notesSearchPlaceholder")}
            aria-label={translate(lang, "notesSearchPlaceholder")}
            style={{ flex: 1 }}
          />
        </div>

        <select
          value={bookFilter}
          onChange={(e) => handleFilterChange(e.target.value, search)}
          aria-label={translate(lang, "notesFilterBook")}
        >
          <option value="">{translate(lang, "allOption")}</option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>

        <button type="button" onClick={() => void exportNotes("md", bookFilter || null)}>
          <Download size={14} />
          {translate(lang, "notesExportMd")}
        </button>
        <button type="button" onClick={() => void exportNotes("json", bookFilter || null)}>
          <Download size={14} />
          {translate(lang, "notesExportJson")}
        </button>
      </div>

      <div className="table-scroll">
        {notes.length === 0 ? (
          <div className="alert-box">{translate(lang, "notesEmpty")}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {notes.map((ann) => {
              const targetBook = books.find((b) => b.id === ann.bookId);
              const colorToken = getHighlightToken(ann.color);
              const subNotes = parseAnnotationNotes(ann.noteText);
              const isAddingHere = addingNoteForId === ann.id;
              return (
                <article
                  key={ann.id}
                  className={`alert-box ${targetBook ? "note-card-clickable" : ""}`}
                  title={targetBook ? translate(lang, "notesJumpHint") : undefined}
                  onClick={() => {
                    if (targetBook && editingSubNote?.annId !== ann.id && !isAddingHere) {
                      void jumpToAnnotation(ann);
                    }
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        className="swatch-dot"
                        style={{
                          width: "13px",
                          height: "13px",
                          backgroundColor: colorToken.swatchHex,
                        }}
                      />
                      <strong>{ann.bookTitle}</strong>
                      <span className="chip">
                        {ann.chapterTitle || `Bölüm ${ann.spineIndex + 1}`}
                      </span>
                      <span className="chip">{ann.color}</span>
                    </div>
                    <div style={{ display: "flex", gap: "6px" }}>
                      {targetBook && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void jumpToAnnotation(ann);
                          }}
                        >
                          <BookOpen size={14} />
                          {translate(lang, "notesJumpBook")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingSubNote(null);
                          if (isAddingHere) {
                            setAddingNoteForId(null);
                            setNewNoteText("");
                          } else {
                            setAddingNoteForId(ann.id);
                            setNewNoteText("");
                          }
                        }}
                      >
                        <NotebookPen size={14} />
                        Not Ekle
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteAnnotation(ann.id);
                        }}
                      >
                        <Trash2 size={14} />
                        {translate(lang, "deleteShelf")}
                      </button>
                    </div>
                  </div>

                  <blockquote style={getNoteQuoteStyle(ann.color, ann.highlightStyle)}>
                    {ann.quoteText}
                  </blockquote>

                  {subNotes.length > 0 && (
                    <div className="extra-notes-list" onClick={(e) => e.stopPropagation()}>
                      {subNotes.map((entry, idx) => {
                        const isEditing =
                          editingSubNote?.annId === ann.id && editingSubNote.index === idx;
                        if (isEditing) {
                          return (
                            <div key={idx} className="extra-note-editor">
                              <textarea
                                rows={2}
                                value={editingSubNote.text}
                                onChange={(e) =>
                                  setEditingSubNote({
                                    annId: ann.id,
                                    index: idx,
                                    text: e.target.value,
                                  })
                                }
                                style={{ width: "100%" }}
                              />
                              <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                                <button type="button" onClick={() => setEditingSubNote(null)}>
                                  <X size={13} />
                                  {translate(lang, "cancel")}
                                </button>
                                <button
                                  type="button"
                                  className="primary"
                                  onClick={() => {
                                    const next = updateExtraNoteAt(
                                      ann.noteText,
                                      idx,
                                      editingSubNote.text,
                                    );
                                    void updateAnnotation(
                                      ann.id,
                                      next,
                                      ann.color,
                                      ann.highlightStyle,
                                    );
                                    setEditingSubNote(null);
                                  }}
                                >
                                  <Check size={13} />
                                  {translate(lang, "save")}
                                </button>
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div key={idx} className="extra-note-item">
                            <span style={{ flex: 1, whiteSpace: "pre-wrap" }}>{entry}</span>
                            <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
                              <button
                                type="button"
                                className="icon-btn"
                                aria-label="Notu düzenle"
                                onClick={() =>
                                  setEditingSubNote({ annId: ann.id, index: idx, text: entry })
                                }
                              >
                                <Edit3 size={12} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn danger"
                                aria-label="Notu sil"
                                onClick={() => {
                                  const next = removeExtraNoteAt(ann.noteText, idx);
                                  void updateAnnotation(
                                    ann.id,
                                    next,
                                    ann.color,
                                    ann.highlightStyle,
                                  );
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {isAddingHere && (
                    <div
                      className="extra-note-editor"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <textarea
                        rows={2}
                        value={newNoteText}
                        onChange={(e) => setNewNoteText(e.target.value)}
                        placeholder="Ekstra notunuzu yazın..."
                        style={{ width: "100%" }}
                      />
                      <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingNoteForId(null);
                            setNewNoteText("");
                          }}
                        >
                          {translate(lang, "cancel")}
                        </button>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => {
                            if (!newNoteText.trim()) return;
                            const next = appendExtraNote(ann.noteText, newNoteText);
                            void updateAnnotation(ann.id, next, ann.color, ann.highlightStyle);
                            setAddingNoteForId(null);
                            setNewNoteText("");
                          }}
                        >
                          {translate(lang, "save")}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
