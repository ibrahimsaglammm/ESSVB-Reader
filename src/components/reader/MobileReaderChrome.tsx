import { useState } from "react";
import {
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Crosshair,
  Headphones,
  Highlighter,
  Languages,
  List,
  Pause,
  Play,
  Redo2,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sun,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { translate } from "../../i18n";
import type {
  AppLanguage,
  AppSettings,
  BookDto,
  FontFamily,
  ReaderLayoutMode,
  TextAlign,
  ThemePreset,
} from "../../types/models";

interface MobileReaderChromeProps {
  lang: AppLanguage;
  book: BookDto;
  chapterTitle: string;
  settings: AppSettings;
  chromeVisible: boolean;
  isPdf?: boolean;
  pdfZoom?: number;
  onChangePdfZoom?: (z: number) => void;
  currentPage: number;
  totalPages: number;
  canGoPrevPage?: boolean;
  canGoNextPage?: boolean;
  isBookmarked: boolean;
  canHistoryBack: boolean;
  canHistoryForward: boolean;
  ttsState: "idle" | "playing" | "paused" | "loading" | "error";
  ttsSubtitle: string;
  teleprompterOpen: boolean;
  onCloseBook: () => void;
  onToggleBookmark: () => void;
  onOpenPanel: (panel: "toc" | "search" | "notes" | "bookmarks") => void;
  onQuickTranslatePage?: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  onHistoryBack: () => void;
  onHistoryForward: () => void;
  onJumpToPage: (page: number) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenTeleprompter: () => void;
  onJumpToTtsSentence?: () => void;
  onTtsPlayPause: () => void;
  onTtsPrev: () => void;
  onTtsNext: () => void;
  onTtsStop: () => void;
}

type BottomSubSheet = "none" | "theme" | "layout" | "font";

export function MobileReaderChrome({
  lang,
  book,
  chapterTitle,
  settings,
  chromeVisible,
  isPdf = false,
  pdfZoom = 1,
  onChangePdfZoom,
  currentPage,
  totalPages,
  canGoPrevPage,
  canGoNextPage,
  isBookmarked,
  canHistoryBack,
  canHistoryForward,
  ttsState,
  ttsSubtitle,
  teleprompterOpen,
  onCloseBook,
  onToggleBookmark,
  onOpenPanel,
  onQuickTranslatePage,
  onPrevPage,
  onNextPage,
  onPrevChapter,
  onNextChapter,
  onHistoryBack,
  onHistoryForward,
  onJumpToPage,
  onUpdateSettings,
  onOpenTeleprompter,
  onJumpToTtsSentence,
  onTtsPlayPause,
  onTtsPrev,
  onTtsNext,
  onTtsStop,
}: MobileReaderChromeProps) {
  const [subSheet, setSubSheet] = useState<BottomSubSheet>("none");
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState(String(currentPage));

  const pct =
    totalPages > 0 ? Math.max(1, Math.min(100, Math.round((currentPage / totalPages) * 100))) : 0;

  return (
    <>
      {/* Subtle Corner Page Counter when chrome is hidden */}
      {!chromeVisible && !teleprompterOpen && (
        <div className="mobile-corner-page" data-testid="mobile-corner-page">
          {currentPage} / {totalPages}
        </div>
      )}

      {/* Top 6-Icon Translucent Bar (Screenshot 2) */}
      {chromeVisible && (
        <div
          className="mobile-top-icon-bar"
          onClick={(e) => e.stopPropagation()}
          data-testid="mobile-top-bar"
        >
          <button
            type="button"
            className={`mobile-bar-icon-btn ${isBookmarked ? "active" : ""}`}
            onClick={onToggleBookmark}
            aria-label={translate(lang, "bookmarkAdd")}
            data-testid="bookmark-toggle-btn"
          >
            <Bookmark size={20} fill={isBookmarked ? "currentColor" : "none"} />
          </button>

          <button
            type="button"
            className="mobile-bar-icon-btn"
            onClick={() => {
              if (onQuickTranslatePage) onQuickTranslatePage();
              else onOpenPanel("notes");
            }}
            aria-label={translate(lang, "popupTranslate")}
          >
            <Languages size={20} />
          </button>

          <button
            type="button"
            className="mobile-bar-icon-btn"
            onClick={() => onOpenPanel("notes")}
            aria-label={translate(lang, "readerNotes")}
          >
            <Highlighter size={20} />
          </button>

          <button
            type="button"
            className="mobile-bar-icon-btn"
            onClick={() => onOpenPanel("search")}
            aria-label={translate(lang, "readerSearch")}
          >
            <Search size={20} />
          </button>

          <button
            type="button"
            className="mobile-bar-icon-btn"
            onClick={() => onOpenPanel("toc")}
            aria-label={translate(lang, "readerToc")}
          >
            <List size={20} />
          </button>

          <button
            type="button"
            className="mobile-bar-icon-btn"
            onClick={onCloseBook}
            aria-label={translate(lang, "readerBackToLibrary")}
            data-testid="back-to-library-btn"
          >
            <X size={21} />
          </button>
        </div>
      )}

      {/* Floating Mini Audio Player Pill (Screenshot 2) */}
      {ttsState !== "idle" && !teleprompterOpen && (
        <div
          className={`mobile-mini-audio-pill ${chromeVisible ? "above-sheet" : ""}`}
          onClick={(e) => e.stopPropagation()}
          data-testid="mobile-mini-audio-pill"
        >
          <button
            type="button"
            className="mobile-mini-pill-info"
            onClick={onOpenTeleprompter}
            aria-label="Sesli Kitap Oynatıcıyı Aç"
          >
            {book.coverDataUrl ? (
              <img src={book.coverDataUrl} alt="" className="mobile-mini-cover" />
            ) : (
              <div className="mobile-mini-cover placeholder">
                <BookOpen size={16} />
              </div>
            )}
            <div className="mobile-mini-meta">
              <strong className="mobile-mini-title">{book.title}</strong>
              <span className="mobile-mini-sub">{ttsSubtitle || chapterTitle}</span>
            </div>
          </button>

          <div className="mobile-mini-controls">
            {onJumpToTtsSentence && (
              <button
                type="button"
                className="mobile-mini-icon-btn"
                onClick={onJumpToTtsSentence}
                aria-label="Okunan cümleye git"
                title="Okunan cümleye git"
                data-testid="mobile-jump-sentence-btn"
              >
                <Crosshair size={17} />
              </button>
            )}
            <button
              type="button"
              className="mobile-mini-icon-btn"
              onClick={onTtsPrev}
              aria-label={translate(lang, "ttsPrev")}
            >
              <SkipBack size={18} />
            </button>
            <button
              type="button"
              className="mobile-mini-play-circle"
              onClick={onTtsPlayPause}
              aria-label={
                ttsState === "playing" ? translate(lang, "ttsPause") : translate(lang, "ttsPlay")
              }
              data-testid="mini-tts-toggle-btn"
            >
              {ttsState === "playing" ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button
              type="button"
              className="mobile-mini-icon-btn"
              onClick={onTtsNext}
              aria-label={translate(lang, "ttsNext")}
            >
              <SkipForward size={18} />
            </button>
            <button
              type="button"
              className="mobile-mini-icon-btn"
              onClick={onTtsStop}
              aria-label={translate(lang, "ttsStop")}
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      {/* Bottom 5-Tab Sheet (Screenshot 2) */}
      {chromeVisible && (
        <div
          className="mobile-bottom-sheet"
          onClick={(e) => e.stopPropagation()}
          data-testid="mobile-bottom-sheet"
        >
          {subSheet === "theme" && (
            <div className="mobile-subsheet-panel">
              <div className="floating-btn-row">
                {(["light", "sepia", "dark", "high-contrast"] as ThemePreset[]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={settings.themePreset === preset ? "primary" : ""}
                    onClick={() => void onUpdateSettings({ themePreset: preset })}
                  >
                    {preset === "light"
                      ? translate(lang, "themeLight")
                      : preset === "dark"
                        ? translate(lang, "themeDark")
                        : preset === "sepia"
                          ? translate(lang, "themeSepia")
                          : translate(lang, "themeHighContrast")}
                  </button>
                ))}
              </div>
            </div>
          )}

          {subSheet === "layout" && (
            <div className="mobile-subsheet-panel">
              <div className="floating-btn-row">
                {(["paginated-1", "paginated-2", "scroll"] as ReaderLayoutMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={settings.readerLayoutMode === mode ? "primary" : ""}
                    onClick={() => void onUpdateSettings({ readerLayoutMode: mode })}
                  >
                    {mode === "paginated-1"
                      ? translate(lang, "layoutPaginated1")
                      : mode === "paginated-2"
                        ? translate(lang, "layoutPaginated2")
                        : translate(lang, "layoutScroll")}
                  </button>
                ))}
              </div>
            </div>
          )}

          {subSheet === "font" && (
            <div className="mobile-subsheet-panel">
              {isPdf && onChangePdfZoom ? (
                <div className="floating-btn-row">
                  <button
                    type="button"
                    onClick={() => onChangePdfZoom(Math.max(0.6, pdfZoom - 0.15))}
                  >
                    A-
                  </button>
                  <span style={{ fontSize: "13px", fontWeight: 600 }}>
                    %{Math.round(pdfZoom * 100)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangePdfZoom(Math.min(2.6, pdfZoom + 0.15))}
                  >
                    A+
                  </button>
                </div>
              ) : (
                <>
                  <div className="floating-btn-row">
                    {(["serif", "sans", "mono"] as FontFamily[]).map((ff) => (
                      <button
                        key={ff}
                        type="button"
                        className={settings.fontFamily === ff ? "primary" : ""}
                        onClick={() => void onUpdateSettings({ fontFamily: ff })}
                      >
                        {ff.toUpperCase()}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateSettings({ fontSizePx: Math.max(12, settings.fontSizePx - 1) })
                      }
                    >
                      A-
                    </button>
                    <span style={{ fontSize: "12px", fontWeight: 600 }}>
                      {settings.fontSizePx}px
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateSettings({ fontSizePx: Math.min(36, settings.fontSizePx + 1) })
                      }
                    >
                      A+
                    </button>
                  </div>
                  <div className="floating-btn-row">
                    <span style={{ fontSize: "12px" }}>{translate(lang, "lineHeightLabel")}:</span>
                    <input
                      type="range"
                      min={1.2}
                      max={2.4}
                      step={0.1}
                      value={settings.lineHeight}
                      onChange={(e) =>
                        void onUpdateSettings({ lineHeight: Number(e.target.value) })
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateSettings({
                          textAlign: (settings.textAlign === "left"
                            ? "justify"
                            : "left") as TextAlign,
                        })
                      }
                    >
                      {settings.textAlign === "justify"
                        ? translate(lang, "alignJustify")
                        : translate(lang, "alignLeft")}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Page Pill + Slider + Navigation Row */}
          <div className="mobile-progress-block">
            <div
              style={{
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <button
                type="button"
                className="mobile-page-pill"
                onClick={() => {
                  setJumpInput(String(currentPage));
                  setJumpOpen((v) => !v);
                }}
                data-testid="reading-page-badge"
              >
                {currentPage} / {totalPages}
              </button>
              {jumpOpen && (
                <form
                  style={{ display: "inline-flex", gap: "4px" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = Number.parseInt(jumpInput, 10);
                    if (!Number.isNaN(parsed)) onJumpToPage(parsed);
                    setJumpOpen(false);
                  }}
                >
                  <input
                    type="number"
                    min={1}
                    max={totalPages}
                    value={jumpInput}
                    onChange={(e) => setJumpInput(e.target.value)}
                    style={{ width: "64px" }}
                  />
                  <button type="submit" className="primary">
                    OK
                  </button>
                </form>
              )}
            </div>

            <div className="mobile-slider-capsule">
              <span className="mobile-pct-chip">{pct}%</span>
              <input
                type="range"
                min={1}
                max={Math.max(1, totalPages)}
                value={currentPage}
                onChange={(e) => onJumpToPage(Number(e.target.value))}
                className="mobile-page-slider"
                aria-label="Sayfa ilerlemesi"
              />
            </div>

            <div className="mobile-nav-arrows-row">
              <button type="button" onClick={onPrevChapter} aria-label="Önceki Bölüm">
                <ChevronsLeft size={19} />
              </button>
              <button
                type="button"
                disabled={!(canGoPrevPage ?? currentPage > 1)}
                onClick={onPrevPage}
                aria-label={translate(lang, "prevPageBtn")}
              >
                <ChevronLeft size={19} />
              </button>
              <button
                type="button"
                disabled={!canHistoryBack}
                onClick={onHistoryBack}
                aria-label="Önceki konum"
              >
                <Undo2 size={18} />
              </button>
              <button
                type="button"
                disabled={!canHistoryForward}
                onClick={onHistoryForward}
                aria-label="Sonraki konum"
              >
                <Redo2 size={18} />
              </button>
              <button
                type="button"
                disabled={!(canGoNextPage ?? currentPage < totalPages)}
                onClick={onNextPage}
                aria-label={translate(lang, "nextPageBtn")}
              >
                <ChevronRight size={19} />
              </button>
              <button type="button" onClick={onNextChapter} aria-label="Sonraki Bölüm">
                <ChevronsRight size={19} />
              </button>
            </div>
          </div>

          {/* 5 Bottom Icon Tabs */}
          <div className="mobile-bottom-tabs">
            <button
              type="button"
              onClick={() => onOpenPanel("toc")}
              aria-label={translate(lang, "readerToc")}
            >
              <List size={21} />
            </button>
            <button
              type="button"
              className={subSheet === "theme" ? "active" : ""}
              onClick={() => setSubSheet((c) => (c === "theme" ? "none" : "theme"))}
              aria-label={translate(lang, "tabThemes")}
            >
              <Sun size={21} />
            </button>
            <button
              type="button"
              className={subSheet === "layout" ? "active" : ""}
              onClick={() => setSubSheet((c) => (c === "layout" ? "none" : "layout"))}
              aria-label="Düzen"
            >
              <SlidersHorizontal size={21} />
            </button>
            <button
              type="button"
              className={subSheet === "font" ? "active" : ""}
              onClick={() => setSubSheet((c) => (c === "font" ? "none" : "font"))}
              aria-label={translate(lang, "readerTypography")}
            >
              <Type size={21} />
            </button>
            <button
              type="button"
              className={ttsState !== "idle" || teleprompterOpen ? "active" : ""}
              onClick={onOpenTeleprompter}
              aria-label={translate(lang, "ttsTitle")}
              data-testid="mobile-open-teleprompter-btn"
            >
              <Headphones size={21} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
