import { useState, type CSSProperties } from "react";
import {
  BookA,
  Check,
  Compass,
  Copy,
  FileSearch,
  Headphones,
  Highlighter,
  Languages,
  PencilLine,
  Settings,
  Sparkles,
  SquarePen,
  Volume2,
  Wrench,
  X,
} from "lucide-react";
import { translate } from "../../i18n";
import { isMobileDevice } from "../../services/tauriBridge";
import type {
  AppLanguage,
  AppSettings,
  HighlightColor,
  HighlightStyle,
  TextAssistMode,
  TextAssistRequest,
  TextAssistResponse,
} from "../../types/models";
import { HIGHLIGHT_STYLES, HIGHLIGHT_THEME, POPUP_SWATCH_COLORS } from "../../utils/highlights";

export interface SelectionPopupRect {
  left: number;
  top: number;
  bottom: number;
  containerWidth: number;
  containerHeight: number;
}

interface SelectionPopupMenuProps {
  lang: AppLanguage;
  settings: AppSettings;
  selectedText: string;
  rect: SelectionPopupRect;
  selectedColor: HighlightColor;
  selectedStyle: HighlightStyle;
  onSelectColor: (color: HighlightColor) => void;
  onSelectStyle: (style: HighlightStyle) => void;
  onHighlight: (color: HighlightColor, style: HighlightStyle) => Promise<void>;
  onSaveNote: (noteText: string, color: HighlightColor, style: HighlightStyle) => Promise<void>;
  onCopy: (text: string) => Promise<void>;
  onSearchInBook: (query: string) => Promise<void>;
  onSearchWeb: (query: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
  onSpeakSelected: (text: string) => Promise<void>;
  onReadFromHere: () => Promise<void>;
  onAssistText: (request: TextAssistRequest) => Promise<TextAssistResponse>;
  onOpenSettings: () => void;
  onClose: () => void;
}

type ActiveSubPanel = "none" | "note" | "translate" | "dictionary" | "ask" | "tools";

interface ActionItem {
  id: string;
  labelKey:
    | "popupNote"
    | "popupHighlight"
    | "popupTranslate"
    | "popupCopy"
    | "popupSearchBook"
    | "popupDictionary"
    | "popupSearchWeb"
    | "popupReadAloud"
    | "popupReadFromHere"
    | "popupAskAi"
    | "popupSettings";
  colorHex: string;
  icon: typeof PencilLine;
  onClick: () => void;
  active?: boolean;
}

export function SelectionPopupMenu({
  lang,
  settings,
  selectedText,
  rect,
  selectedColor,
  selectedStyle,
  onSelectColor,
  onSelectStyle,
  onHighlight,
  onSaveNote,
  onCopy,
  onSearchInBook,
  onSearchWeb,
  onOpenExternalUrl,
  onSpeakSelected,
  onReadFromHere,
  onAssistText,
  onOpenSettings,
  onClose,
}: SelectionPopupMenuProps) {
  const [subPanel, setSubPanel] = useState<ActiveSubPanel>("none");
  const [noteDraft, setNoteDraft] = useState("");
  const [targetLang, setTargetLang] = useState(lang === "tr" ? "tr" : "en");
  const [askQuestion, setAskQuestion] = useState("");
  const [assistLoading, setAssistLoading] = useState(false);
  const [assistResult, setAssistResult] = useState<TextAssistResponse | null>(null);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [pendingCloudMode, setPendingCloudMode] = useState<{
    mode: TextAssistMode;
    prompt?: string;
  } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const isTouchLayout = isMobileDevice() || rect.containerWidth <= 760;

  const runAssist = async (mode: TextAssistMode, userPrompt?: string, cloudConfirmed = false) => {
    setAssistLoading(true);
    setAssistError(null);
    setPendingCloudMode(null);
    try {
      const resp = await onAssistText({
        mode,
        text: selectedText.slice(0, 4000),
        targetLang,
        userPrompt,
        cloudConfirmed,
      });
      setAssistResult(resp);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("NETWORK_DISABLED") || msg.includes("onay") || msg.includes("confirm")) {
        if (settings.geminiTtsEnabled) {
          setPendingCloudMode({ mode, prompt: userPrompt });
        } else {
          setAssistError(msg);
        }
      } else {
        setAssistError(msg);
      }
    } finally {
      setAssistLoading(false);
    }
  };

  const openAssistSubPanel = (mode: "translate" | "dictionary" | "ask") => {
    setSubPanel(mode);
    setAssistResult(null);
    setAssistError(null);
    setPendingCloudMode(null);
    if (mode === "translate" || mode === "dictionary") {
      void runAssist(mode);
    }
  };

  const row1: ActionItem[] = [
    {
      id: "note",
      labelKey: "popupNote",
      colorHex: "#ef4444",
      icon: PencilLine,
      active: subPanel === "note",
      onClick: () => setSubPanel((cur) => (cur === "note" ? "none" : "note")),
    },
    {
      id: "highlight",
      labelKey: "popupHighlight",
      colorHex: "#a855f7",
      icon: Highlighter,
      onClick: () => void onHighlight(selectedColor, selectedStyle),
    },
    {
      id: "translate",
      labelKey: "popupTranslate",
      colorHex: "#06b6d4",
      icon: Languages,
      active: subPanel === "translate",
      onClick: () => openAssistSubPanel("translate"),
    },
    {
      id: "copy",
      labelKey: "popupCopy",
      colorHex: "#facc15",
      icon: Copy,
      onClick: () => void onCopy(selectedText),
    },
    {
      id: "search-book",
      labelKey: "popupSearchBook",
      colorHex: "#8b5cf6",
      icon: FileSearch,
      onClick: () => void onSearchInBook(selectedText),
    },
    {
      id: "dictionary",
      labelKey: "popupDictionary",
      colorHex: "#3b82f6",
      icon: BookA,
      active: subPanel === "dictionary",
      onClick: () => openAssistSubPanel("dictionary"),
    },
  ];

  const row2: ActionItem[] = [
    {
      id: "search-web",
      labelKey: "popupSearchWeb",
      colorHex: "#14b8a6",
      icon: Compass,
      onClick: () => void onSearchWeb(selectedText),
    },
    {
      id: "read-aloud",
      labelKey: "popupReadAloud",
      colorHex: "#22c55e",
      icon: Volume2,
      onClick: () => void onSpeakSelected(selectedText),
    },
    {
      id: "read-from-here",
      labelKey: "popupReadFromHere",
      colorHex: "#f97316",
      icon: Headphones,
      onClick: () => void onReadFromHere(),
    },
    {
      id: "ask-ai",
      labelKey: "popupAskAi",
      colorHex: "#10b981",
      icon: Sparkles,
      active: subPanel === "ask",
      onClick: () => openAssistSubPanel("ask"),
    },
    {
      id: "settings",
      labelKey: "popupSettings",
      colorHex: "#9ca3af",
      icon: Settings,
      onClick: () => onOpenSettings(),
    },
  ];

  const halfMenuWidth = isTouchLayout
    ? Math.min(182, Math.floor(rect.containerWidth / 2) - 8)
    : 156;
  const clampedLeft = Math.max(
    halfMenuWidth + 8,
    Math.min(rect.containerWidth - halfMenuWidth - 8, rect.left),
  );
  const placeBelow = isTouchLayout
    ? rect.top < 145
    : rect.bottom + 185 < rect.containerHeight || rect.top < 160;
  const anchorStyle: CSSProperties = placeBelow
    ? {
        left: `${clampedLeft}px`,
        top: `${Math.max(12, Math.min(rect.containerHeight - 170, rect.bottom + 12))}px`,
        transform: "translateX(-50%)",
      }
    : {
        left: `${clampedLeft}px`,
        top: `${Math.max(115, rect.top - 12)}px`,
        transform: "translate(-50%, -100%)",
      };

  const styleLabels: Record<HighlightStyle, string> = {
    solid: translate(lang, "styleSolid"),
    underline: translate(lang, "styleUnderline"),
    strikethrough: translate(lang, "styleStrikethrough"),
    wavy: translate(lang, "styleWavy"),
  };

  const renderMobileStyleGlyph = (st: HighlightStyle) => {
    if (st === "solid") {
      return (
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "24px",
            height: "24px",
            borderRadius: "6px",
            backgroundColor: HIGHLIGHT_THEME[selectedColor].swatchHex,
            color: "#111827",
            fontWeight: 800,
            fontSize: "13px",
          }}
        >
          A
        </span>
      );
    }
    if (st === "underline") {
      return (
        <span
          style={{
            fontSize: "14px",
            fontWeight: 700,
            borderBottom: `2.5px solid ${HIGHLIGHT_THEME.green.swatchHex}`,
            paddingBottom: "1px",
          }}
        >
          A
        </span>
      );
    }
    return (
      <span
        style={{
          fontSize: "14px",
          fontWeight: 700,
          textDecorationLine: "underline",
          textDecorationStyle: "wavy",
          textDecorationColor: HIGHLIGHT_THEME.turquoise.swatchHex,
        }}
      >
        A
      </span>
    );
  };

  const renderStyleGlyph = (st: HighlightStyle) => {
    const common: CSSProperties = { fontSize: "12px", fontWeight: 600, lineHeight: 1 };
    if (st === "underline") {
      return <span style={{ ...common, borderBottom: "2px solid #22c55e" }}>Aa</span>;
    }
    if (st === "strikethrough") {
      return <span style={{ ...common, textDecoration: "line-through 2px #ff3b30" }}>Aa</span>;
    }
    if (st === "wavy") {
      return (
        <span
          style={{
            ...common,
            textDecorationLine: "underline",
            textDecorationStyle: "wavy",
            textDecorationColor: "#06b6d4",
          }}
        >
          Aa
        </span>
      );
    }
    return <span style={common}>Aa</span>;
  };

  const renderButton = (item: ActionItem) => {
    const Icon = item.icon;
    const label = translate(lang, item.labelKey);
    return (
      <div
        key={item.id}
        className="selection-popup-btn-wrap"
        onMouseEnter={() => setHoveredId(item.id)}
        onMouseLeave={() => setHoveredId((cur) => (cur === item.id ? null : cur))}
      >
        {hoveredId === item.id && (
          <div className="selection-popup-tooltip" role="tooltip">
            {label}
          </div>
        )}
        <button
          type="button"
          className={`selection-popup-btn ${item.active ? "active" : ""}`}
          aria-label={label}
          title={label}
          data-testid={`popup-btn-${item.id}`}
          onClick={item.onClick}
        >
          <Icon size={17} color={item.colorHex} strokeWidth={2.1} aria-hidden="true" />
        </button>
      </div>
    );
  };

  const mobileStyles: HighlightStyle[] = ["solid", "underline", "wavy"];

  return (
    <div
      className={`selection-popup-anchor ${isTouchLayout ? "mobile-touch" : ""}`}
      style={anchorStyle}
      role="dialog"
      aria-label={translate(lang, "selectionHighlight")}
      data-testid="selection-popup-menu"
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {isTouchLayout ? (
        <>
          {/* Tier 1: Dual Pill Row (Style Pill + Vivid 5-Color Swatch Pill) */}
          <div className="mobile-sel-tier1">
            <div className="mobile-sel-pill">
              {mobileStyles.map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`mobile-style-pill-btn ${selectedStyle === st ? "active" : ""}`}
                  aria-label={styleLabels[st]}
                  data-testid={`popup-style-${st}`}
                  onClick={() => onSelectStyle(st)}
                >
                  {renderMobileStyleGlyph(st)}
                </button>
              ))}
            </div>

            <div className="mobile-sel-pill">
              {POPUP_SWATCH_COLORS.map((color) => {
                const isActive = selectedColor === color;
                const token = HIGHLIGHT_THEME[color];
                return (
                  <button
                    key={color}
                    type="button"
                    className={`mobile-vivid-swatch ${isActive ? "active" : ""}`}
                    style={{ backgroundColor: token.swatchHex }}
                    aria-label={`${translate(lang, "selectionHighlight")}: ${color}`}
                    data-testid={`popup-color-${color}`}
                    onClick={() => {
                      onSelectColor(color);
                      void onHighlight(color, selectedStyle);
                    }}
                  >
                    {isActive && (
                      <Check
                        size={14}
                        color={color === "yellow" ? "#111827" : "#ffffff"}
                        strokeWidth={3}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tier 2: 8 Active Touch Action Buttons Bar */}
          <div className="mobile-sel-tier2">
            <button
              type="button"
              className="mobile-sel-action-btn"
              aria-label={translate(lang, "popupCopy")}
              data-testid="popup-btn-copy"
              onClick={() => void onCopy(selectedText)}
            >
              <Copy size={20} />
            </button>
            <button
              type="button"
              className="mobile-sel-action-btn"
              aria-label={translate(lang, "popupHighlight")}
              data-testid="popup-btn-highlight"
              onClick={() => void onHighlight(selectedColor, selectedStyle)}
            >
              <Highlighter size={20} color={HIGHLIGHT_THEME[selectedColor].swatchHex} />
            </button>
            <button
              type="button"
              className={`mobile-sel-action-btn ${subPanel === "note" ? "active" : ""}`}
              aria-label={translate(lang, "popupNote")}
              data-testid="popup-btn-note"
              onClick={() => setSubPanel((cur) => (cur === "note" ? "none" : "note"))}
            >
              <SquarePen size={20} />
            </button>
            <button
              type="button"
              className="mobile-sel-action-btn"
              aria-label={translate(lang, "popupSearchBook")}
              data-testid="popup-btn-search-book"
              onClick={() => void onSearchInBook(selectedText)}
            >
              <FileSearch size={20} />
            </button>
            <button
              type="button"
              className={`mobile-sel-action-btn ${subPanel === "dictionary" ? "active" : ""}`}
              aria-label={translate(lang, "popupDictionary")}
              data-testid="popup-btn-dictionary"
              onClick={() => openAssistSubPanel("dictionary")}
            >
              <BookA size={20} />
            </button>
            <button
              type="button"
              className={`mobile-sel-action-btn ${subPanel === "translate" ? "active" : ""}`}
              aria-label={translate(lang, "popupTranslate")}
              data-testid="popup-btn-translate"
              onClick={() => openAssistSubPanel("translate")}
            >
              <Languages size={20} />
            </button>
            <button
              type="button"
              className="mobile-sel-action-btn"
              aria-label={translate(lang, "popupReadFromHere")}
              data-testid="popup-btn-read-from-here"
              onClick={() => void onReadFromHere()}
            >
              <Headphones size={20} />
            </button>
            <button
              type="button"
              className={`mobile-sel-action-btn ${subPanel === "tools" || subPanel === "ask" ? "active" : ""}`}
              aria-label="Araçlar"
              data-testid="popup-btn-tools"
              onClick={() => setSubPanel((cur) => (cur === "tools" ? "none" : "tools"))}
            >
              <Wrench size={20} />
            </button>
          </div>
        </>
      ) : (
        <>
          {/* Desktop 11-Button Action Card */}
          <div className="selection-popup-card">
            <div className="selection-popup-row">{row1.map(renderButton)}</div>
            <div className="selection-popup-row">{row2.map(renderButton)}</div>
          </div>

          {/* Desktop Vivid Highlight Style & Color Bar */}
          <div className="selection-style-bar">
            <div className="selection-style-group">
              {HIGHLIGHT_STYLES.map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`style-pill-btn ${selectedStyle === st ? "active" : ""}`}
                  aria-label={styleLabels[st]}
                  title={styleLabels[st]}
                  data-testid={`popup-style-${st}`}
                  onClick={() => onSelectStyle(st)}
                >
                  {renderStyleGlyph(st)}
                </button>
              ))}
            </div>

            <div className="selection-color-group">
              {POPUP_SWATCH_COLORS.map((color) => {
                const isActive = selectedColor === color;
                return (
                  <button
                    key={color}
                    type="button"
                    className={`swatch-dot ${isActive ? "active" : ""}`}
                    style={{
                      backgroundColor: HIGHLIGHT_THEME[color].swatchHex,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                    aria-label={`${translate(lang, "selectionHighlight")}: ${color}`}
                    title={`${translate(lang, "selectionHighlight")}: ${color}`}
                    data-testid={`popup-color-${color}`}
                    onClick={() => {
                      onSelectColor(color);
                      void onHighlight(color, selectedStyle);
                    }}
                  >
                    {isActive && (
                      <Check
                        size={11}
                        color={color === "yellow" ? "#111827" : "#ffffff"}
                        strokeWidth={3}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Expandable Tools Row (Mobile/iPad Wrench -> AI, Speak Selection, Web Search, Settings) */}
      {subPanel === "tools" && (
        <div className="selection-subpanel" data-testid="popup-subpanel-tools">
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            <button
              type="button"
              className="primary"
              data-testid="popup-btn-ask-ai"
              onClick={() => openAssistSubPanel("ask")}
            >
              <Sparkles size={13} />
              {translate(lang, "popupAskAi")}
            </button>
            <button
              type="button"
              data-testid="popup-btn-read-aloud"
              onClick={() => void onSpeakSelected(selectedText)}
            >
              <Volume2 size={13} />
              {translate(lang, "popupReadAloud")}
            </button>
            <button
              type="button"
              data-testid="popup-btn-search-web"
              onClick={() => void onSearchWeb(selectedText)}
            >
              <Compass size={13} />
              {translate(lang, "popupSearchWeb")}
            </button>
            <button type="button" data-testid="popup-btn-settings" onClick={() => onOpenSettings()}>
              <Settings size={13} />
              {translate(lang, "popupSettings")}
            </button>
          </div>
        </div>
      )}

      {/* Contextual Expandable Subpanel (Note / Translate / Dictionary / Ask AI) */}
      {subPanel !== "none" && subPanel !== "tools" && (
        <div className="selection-subpanel" data-testid={`popup-subpanel-${subPanel}`}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: "12px" }}>
              {subPanel === "note" && translate(lang, "popupNote")}
              {subPanel === "translate" && translate(lang, "popupTranslate")}
              {subPanel === "dictionary" && translate(lang, "popupDictionary")}
              {subPanel === "ask" && translate(lang, "popupAskAi")}
            </strong>
            <button
              type="button"
              aria-label={translate(lang, "close")}
              style={{ padding: "2px 6px" }}
              onClick={() => setSubPanel("none")}
            >
              <X size={13} />
            </button>
          </div>

          {subPanel === "note" && (
            <>
              <div
                style={{
                  fontSize: "12px",
                  padding: "6px 8px",
                  borderRadius: "6px",
                  backgroundColor: HIGHLIGHT_THEME[selectedColor].noteCardBg,
                  borderLeft: `3px solid ${HIGHLIGHT_THEME[selectedColor].borderHex}`,
                }}
              >
                &ldquo;{selectedText.slice(0, 140)}
                {selectedText.length > 140 ? "..." : ""}&rdquo;
              </div>
              <textarea
                rows={3}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder={translate(lang, "notePlaceholder")}
                data-testid="popup-note-input"
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
                <button type="button" onClick={onClose}>
                  {translate(lang, "cancel")}
                </button>
                <button
                  type="button"
                  className="primary"
                  data-testid="popup-note-save-btn"
                  onClick={() => void onSaveNote(noteDraft, selectedColor, selectedStyle)}
                >
                  {translate(lang, "saveNote")}
                </button>
              </div>
            </>
          )}

          {subPanel === "translate" && (
            <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
              <label style={{ fontSize: "12px" }}>{translate(lang, "assistTargetLang")}:</label>
              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                style={{ flex: 1 }}
              >
                <option value="tr">Türkçe</option>
                <option value="en">English</option>
                <option value="de">Deutsch</option>
                <option value="fr">Français</option>
                <option value="ar">العربية</option>
              </select>
              <button
                type="button"
                className="primary"
                disabled={assistLoading}
                onClick={() => void runAssist("translate")}
              >
                {translate(lang, "assistRun")}
              </button>
            </div>
          )}

          {subPanel === "ask" && (
            <>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={assistLoading}
                  onClick={() =>
                    void runAssist("ask", "Bu bölümü örneklerle açık ve anlaşılır şekilde açıkla.")
                  }
                >
                  {translate(lang, "assistQuickExplain")}
                </button>
                <button
                  type="button"
                  disabled={assistLoading}
                  onClick={() => void runAssist("ask", "Bu metni 2-3 maddede özetle.")}
                >
                  {translate(lang, "assistQuickSummarize")}
                </button>
                <button
                  type="button"
                  disabled={assistLoading}
                  onClick={() =>
                    void runAssist("ask", "Bu metni daha sade bir dille yeniden anlat.")
                  }
                >
                  {translate(lang, "assistQuickSimplify")}
                </button>
              </div>
              <form
                style={{ display: "flex", gap: "6px" }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAssist("ask", askQuestion);
                }}
              >
                <input
                  type="text"
                  value={askQuestion}
                  onChange={(e) => setAskQuestion(e.target.value)}
                  placeholder={translate(lang, "assistAskPlaceholder")}
                  style={{ flex: 1 }}
                />
                <button type="submit" className="primary" disabled={assistLoading}>
                  {translate(lang, "assistRun")}
                </button>
              </form>
            </>
          )}

          {pendingCloudMode && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px" }}>
              <span style={{ color: "#fde68a" }}>
                {translate(lang, "assistCloudConsentPrompt")}
              </span>
              <button
                type="button"
                className="primary"
                onClick={() => void runAssist(pendingCloudMode.mode, pendingCloudMode.prompt, true)}
              >
                {translate(lang, "assistCloudConfirmBtn")}
              </button>
            </div>
          )}

          {assistLoading && (
            <span style={{ fontSize: "12px", color: "#9ca3af" }}>
              {translate(lang, "assistLoading")}
            </span>
          )}

          {assistError && <span style={{ fontSize: "12px", color: "#fca5a5" }}>{assistError}</span>}

          {assistResult && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div
                style={{
                  fontSize: "12px",
                  lineHeight: 1.5,
                  background: "#1b1d20",
                  padding: "8px",
                  borderRadius: "6px",
                  maxHeight: "170px",
                  overflowY: "auto",
                  whiteSpace: "pre-wrap",
                }}
              >
                {assistResult.result}
              </div>
              <div style={{ display: "flex", gap: "6px", justifyContent: "space-between" }}>
                <span style={{ fontSize: "11px", color: "#9ca3af" }}>
                  {assistResult.providerUsed} ({assistResult.model})
                </span>
                <button
                  type="button"
                  onClick={() => void onSaveNote(assistResult.result, selectedColor, selectedStyle)}
                >
                  {translate(lang, "assistSaveAsNote")}
                </button>
              </div>
            </div>
          )}

          {subPanel === "dictionary" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={{ fontSize: "11px", color: "#9ca3af" }}>
                {translate(lang, "dictionaryExternalHint")}
              </span>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() =>
                    void onOpenExternalUrl(
                      `https://sozluk.gov.tr/?ara=${encodeURIComponent(selectedText.slice(0, 80))}`,
                    )
                  }
                >
                  {translate(lang, "dictionaryOpenTdk")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onOpenExternalUrl(
                      `https://tr.wiktionary.org/wiki/${encodeURIComponent(selectedText.trim().split(/\s+/)[0] ?? "")}`,
                    )
                  }
                >
                  {translate(lang, "dictionaryOpenWiktionary")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
