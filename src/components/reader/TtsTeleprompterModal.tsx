import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Crosshair,
  Download,
  Gauge,
  Moon,
  Pause,
  Play,
  Repeat,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { isMobileDevice } from "../../services/tauriBridge";
import { useAppStore } from "../../store/useAppStore";
import type { TtsProviderId, TtsVoiceInfo } from "../../types/models";
import { TtsDependencyAlertBox } from "./TtsDependencyAlertBox";

interface TtsTeleprompterModalProps {
  open: boolean;
  onClose: () => void;
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
  onStartFromVisualPage?: () => void;
}

type ActiveCardDrawer = "none" | "speed" | "voice" | "sleep" | "offline";

function splitPreviewSentences(plainText: string): string[] {
  if (!plainText.trim()) return [];
  const raw = plainText
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return raw.slice(0, 180);
}

function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function TtsTeleprompterModal({
  open,
  onClose,
  onPrevChapter,
  onNextChapter,
  onStartFromVisualPage,
}: TtsTeleprompterModalProps) {
  const settings = useAppStore((s) => s.settings);
  const activeBook = useAppStore((s) => s.activeBook);
  const currentChapter = useAppStore((s) => s.currentChapter);
  const ttsState = useAppStore((s) => s.ttsState);
  const ttsChunks = useAppStore((s) => s.ttsChunks);
  const ttsChunkIndex = useAppStore((s) => s.ttsChunkIndex);
  const ttsActiveVoice = useAppStore((s) => s.ttsActiveVoice);
  const ttsLoopRange = useAppStore((s) => s.ttsLoopRange);
  const ttsSleepTimerEndsAt = useAppStore((s) => s.ttsSleepTimerEndsAt);
  const ttsSleepEndOfChapter = useAppStore((s) => s.ttsSleepEndOfChapter);
  const ttsVoices = useAppStore((s) => s.ttsVoices);
  const offlineVoicePacks = useAppStore((s) => s.offlineVoicePacks);
  const ttsDownloadingPackId = useAppStore((s) => s.ttsDownloadingPackId);
  const ttsInstallProgress = useAppStore((s) => s.ttsInstallProgress);
  const ttsPrefetchingChapter = useAppStore((s) => s.ttsPrefetchingChapter);
  const ttsCacheStats = useAppStore((s) => s.ttsCacheStats);

  const updateSettings = useAppStore((s) => s.updateSettings);
  const pauseTts = useAppStore((s) => s.pauseTts);
  const resumeTts = useAppStore((s) => s.resumeTts);
  const resumeOrStartTtsFromSaved = useAppStore((s) => s.resumeOrStartTtsFromSaved);
  const startTtsFromPosition = useAppStore((s) => s.startTtsFromPosition);
  const prevTtsChunk = useAppStore((s) => s.prevTtsChunk);
  const nextTtsChunk = useAppStore((s) => s.nextTtsChunk);
  const jumpTtsToChunk = useAppStore((s) => s.jumpTtsToChunk);
  const jumpVisualToTtsLocation = useAppStore((s) => s.jumpVisualToTtsLocation);
  const cycleTtsAbLoop = useAppStore((s) => s.cycleTtsAbLoop);
  const setTtsSleepTimer = useAppStore((s) => s.setTtsSleepTimer);
  const refreshVoicesAndPacks = useAppStore((s) => s.refreshVoicesAndPacks);
  const downloadOfflineVoicePack = useAppStore((s) => s.downloadOfflineVoicePack);
  const deleteOfflineVoicePack = useAppStore((s) => s.deleteOfflineVoicePack);
  const prefetchCurrentChapterAudio = useAppStore((s) => s.prefetchCurrentChapterAudio);
  const clearTtsCache = useAppStore((s) => s.clearTtsCache);
  const openMobileTtsSettings = useAppStore((s) => s.openMobileTtsSettings);
  const openSettings = useAppStore((s) => s.openSettings);

  const [drawer, setDrawer] = useState<ActiveCardDrawer>("none");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const activeCardRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      void refreshVoicesAndPacks();
    }
  }, [open, refreshVoicesAndPacks]);

  useEffect(() => {
    if (!open || !activeCardRef.current) return;
    activeCardRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [open, ttsChunkIndex]);

  useEffect(() => {
    if (!ttsSleepTimerEndsAt) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 5_000);
    return () => window.clearInterval(id);
  }, [ttsSleepTimerEndsAt]);

  const sleepRemainingLabel = useMemo(() => {
    if (ttsSleepEndOfChapter) return "Bölüm Sonu";
    if (!ttsSleepTimerEndsAt) return "Uyku Zamanla...";
    const remMs = Math.max(0, ttsSleepTimerEndsAt - nowMs);
    return `${Math.ceil(remMs / 60_000)} dk kaldı`;
  }, [nowMs, ttsSleepEndOfChapter, ttsSleepTimerEndsAt]);

  const previewSentences = useMemo(() => {
    if (ttsChunks.length > 0) {
      return ttsChunks.map((c) => c.text);
    }
    return splitPreviewSentences(currentChapter?.plainText ?? "");
  }, [currentChapter?.plainText, ttsChunks]);

  const activeIdx = ttsChunks.length > 0 ? ttsChunkIndex : 0;

  const { elapsedSec, remainingSec } = useMemo(() => {
    const cps = Math.max(7, 14.5 * settings.ttsRate);
    let totalChars = 0;
    let beforeChars = 0;
    previewSentences.forEach((s, idx) => {
      totalChars += s.length;
      if (idx < activeIdx) beforeChars += s.length;
    });
    const elapsed = beforeChars / cps;
    const rem = Math.max(0, (totalChars - beforeChars) / cps);
    return { elapsedSec: elapsed, remainingSec: rem };
  }, [activeIdx, previewSentences, settings.ttsRate]);

  if (!open || !activeBook) return null;

  const activeVoiceShort = (() => {
    if (settings.ttsProvider === "edge") {
      return settings.edgeVoice.includes("Ahmet")
        ? "Ahmet"
        : settings.edgeVoice.includes("Ava")
          ? "Ava"
          : settings.edgeVoice.includes("Andrew")
            ? "Andrew"
            : "Emel";
    }
    if (settings.ttsProvider === "piper") {
      return settings.piperVoiceId.includes("dfki")
        ? "DFKI ONNX"
        : settings.piperVoiceId.includes("fettah")
          ? "Fettah ONNX"
          : "Fahrettin";
    }
    if (settings.ttsProvider === "ollama") return "Ollama AI";
    if (settings.ttsProvider === "gemini") return `Gemini ${settings.geminiVoice}`;
    return ttsActiveVoice ? ttsActiveVoice.split(" ")[0] : "Yerel";
  })();

  const handleSelectVoice = async (voice: TtsVoiceInfo) => {
    if (voice.provider === "edge") {
      await updateSettings({ ttsProvider: "edge", edgeVoice: voice.id });
    } else if (voice.provider === "piper") {
      await updateSettings({ ttsProvider: "piper", piperVoiceId: voice.id });
    } else {
      await updateSettings({ ttsProvider: "local", localVoiceId: voice.id });
    }
    setDrawer("none");
  };

  const handleSentenceTap = (idx: number) => {
    if (ttsChunks.length > 0 && idx < ttsChunks.length) {
      void jumpTtsToChunk(idx);
      return;
    }
    if (currentChapter) {
      const sentenceText = previewSentences[idx] ?? "";
      const pos = sentenceText ? currentChapter.plainText.indexOf(sentenceText) : 0;
      const safePos = pos >= 0 ? pos : 0;
      void startTtsFromPosition(
        activeBook.id,
        currentChapter.spineIndex,
        safePos,
        currentChapter.plainText.slice(safePos),
        true,
      );
    }
  };

  const togglePlayPause = () => {
    if (ttsState === "playing") {
      pauseTts();
    } else if (ttsState === "paused") {
      void resumeTts();
    } else {
      void resumeOrStartTtsFromSaved();
    }
  };

  const cacheMb = ttsCacheStats ? (ttsCacheStats.totalBytes / (1024 * 1024)).toFixed(1) : "0.0";

  return (
    <div
      className="teleprompter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sesli Kitap Teleprompter Oynatıcısı"
      data-testid="tts-teleprompter-modal"
      onClick={onClose}
    >
      <div className="teleprompter-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="teleprompter-grab-bar" />

        {/* Top Book Meta + A- / A+ + Close */}
        <div className="teleprompter-header">
          <div className="teleprompter-book-info">
            {activeBook.coverDataUrl ? (
              <img src={activeBook.coverDataUrl} alt="" className="teleprompter-cover" />
            ) : (
              <div className="teleprompter-cover placeholder">
                <BookOpen size={18} />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div className="teleprompter-book-title">{activeBook.title}</div>
              <div className="teleprompter-chapter-sub">
                {currentChapter?.title || activeBook.ttsSnippet || "Sesli Kitap"}
              </div>
            </div>
          </div>

          <div className="teleprompter-header-actions">
            <button
              type="button"
              className="teleprompter-font-btn"
              onClick={() =>
                void updateSettings({
                  teleprompterFontScale: Math.max(0.8, settings.teleprompterFontScale - 0.1),
                })
              }
              aria-label="Teleprompter yazı boyutunu küçült"
            >
              A-
            </button>
            <button
              type="button"
              className="teleprompter-font-btn"
              onClick={() =>
                void updateSettings({
                  teleprompterFontScale: Math.min(1.6, settings.teleprompterFontScale + 0.1),
                })
              }
              aria-label="Teleprompter yazı boyutunu büyüt"
            >
              A+
            </button>
            <button
              type="button"
              className="teleprompter-close-btn"
              onClick={() => {
                void jumpVisualToTtsLocation();
                onClose();
              }}
              aria-label="Okunan cümleye git"
              title="Okunan cümleye git"
              data-testid="teleprompter-jump-sentence-btn"
            >
              <Crosshair size={16} />
            </button>
            <button
              type="button"
              className="teleprompter-close-btn"
              onClick={onClose}
              aria-label="Kapat"
              data-testid="teleprompter-close-btn"
            >
              <ChevronDown size={20} />
            </button>
          </div>
        </div>

        <TtsDependencyAlertBox
          compact
          onRetryPlay={() => void resumeOrStartTtsFromSaved()}
          onOpenSettings={() => {
            onClose();
            openSettings("tts");
          }}
        />

        {/* Synchronized Scrolling Teleprompter Feed (Screenshot 3) */}
        <div
          className="teleprompter-feed"
          style={{ fontSize: `${Math.round(17 * settings.teleprompterFontScale)}px` }}
        >
          {previewSentences.length === 0 ? (
            <div style={{ textAlign: "center", opacity: 0.6, padding: "40px 12px" }}>
              Bu bölümde okunacak metin bulunamadı.
            </div>
          ) : (
            previewSentences.map((sentence, idx) => {
              const isCurrent = idx === activeIdx;
              const isInLoop =
                ttsLoopRange !== null && idx >= ttsLoopRange.start && idx <= ttsLoopRange.end;
              return (
                <button
                  key={`${idx}-${sentence.slice(0, 16)}`}
                  ref={isCurrent ? activeCardRef : undefined}
                  type="button"
                  className={`teleprompter-sentence-btn ${isCurrent ? "active" : ""} ${
                    isInLoop ? "loop-marked" : ""
                  }`}
                  onClick={() => handleSentenceTap(idx)}
                >
                  {sentence}
                </button>
              );
            })
          )}
        </div>

        {/* Time & Scrubbing Slider (0:10 ---- -6:26) */}
        <div className="teleprompter-time-row">
          <span className="teleprompter-time-label">{formatDurationSeconds(elapsedSec)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(0, previewSentences.length - 1)}
            value={activeIdx}
            onChange={(e) => handleSentenceTap(Number(e.target.value))}
            className="teleprompter-scrubber"
            aria-label="Sesli okuma konumu"
          />
          <span className="teleprompter-time-label">-{formatDurationSeconds(remainingSec)}</span>
        </div>

        {/* Main Media Transport Row */}
        <div className="teleprompter-transport">
          <button
            type="button"
            className="teleprompter-transport-btn"
            onClick={() => {
              if (ttsState === "playing" || ttsState === "paused") {
                void jumpVisualToTtsLocation();
              } else {
                onStartFromVisualPage?.();
              }
            }}
            title="Görsel sayfayı sesli konuma eşitle"
            aria-label="Sayfayı sesle eşitle"
          >
            <BookOpen size={19} />
          </button>

          <button
            type="button"
            className="teleprompter-transport-btn"
            onClick={onPrevChapter}
            aria-label="Önceki bölüm"
          >
            <ChevronsLeft size={21} />
          </button>

          <button
            type="button"
            className="teleprompter-transport-btn"
            disabled={ttsState === "idle" || activeIdx <= 0}
            onClick={() => void prevTtsChunk()}
            aria-label="Önceki cümle"
          >
            <ChevronLeft size={22} />
          </button>

          <button
            type="button"
            className="teleprompter-play-circle"
            onClick={togglePlayPause}
            aria-label={ttsState === "playing" ? "Duraklat" : "Oynat"}
            data-testid="teleprompter-play-btn"
          >
            {ttsState === "playing" ? <Pause size={26} /> : <Play size={26} />}
          </button>

          <button
            type="button"
            className="teleprompter-transport-btn"
            disabled={ttsState === "idle"}
            onClick={() => void nextTtsChunk()}
            aria-label="Sonraki cümle"
          >
            <ChevronRight size={22} />
          </button>

          <button
            type="button"
            className="teleprompter-transport-btn"
            onClick={onNextChapter}
            aria-label="Sonraki bölüm"
          >
            <ChevronsRight size={21} />
          </button>

          <button
            type="button"
            className={`teleprompter-transport-btn ${ttsLoopRange ? "active-accent" : ""}`}
            onClick={cycleTtsAbLoop}
            title="A-B Aralığı Tekrarla"
            aria-label="A-B Tekrar"
          >
            <Repeat size={18} />
          </button>
        </div>

        {/* 3 Quick Action Cards: Hız | Ses (Emel) | Uyku Zamanlayıcı */}
        <div className="teleprompter-quick-cards">
          <button
            type="button"
            className={`teleprompter-card-btn ${drawer === "speed" ? "active" : ""}`}
            onClick={() => setDrawer((d) => (d === "speed" ? "none" : "speed"))}
            data-testid="teleprompter-speed-card"
          >
            <strong>{settings.ttsRate.toFixed(1)}×</strong>
            <span>Hız</span>
          </button>

          <button
            type="button"
            className={`teleprompter-card-btn ${drawer === "voice" ? "active" : ""}`}
            onClick={() => setDrawer((d) => (d === "voice" ? "none" : "voice"))}
            data-testid="teleprompter-voice-card"
          >
            <AudioLines size={18} />
            <span>{activeVoiceShort}</span>
          </button>

          <button
            type="button"
            className={`teleprompter-card-btn ${drawer === "sleep" || ttsSleepTimerEndsAt || ttsSleepEndOfChapter ? "active" : ""}`}
            onClick={() => setDrawer((d) => (d === "sleep" ? "none" : "sleep"))}
            data-testid="teleprompter-sleep-card"
          >
            <Moon size={18} />
            <span>{sleepRemainingLabel}</span>
          </button>
        </div>

        {/* Bottom Free Offline Audio Card (Screenshot 3 without Premium Lock!) */}
        <button
          type="button"
          className={`teleprompter-offline-card ${drawer === "offline" ? "active" : ""}`}
          onClick={() => setDrawer((d) => (d === "offline" ? "none" : "offline"))}
          data-testid="teleprompter-offline-card"
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <Download size={19} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 700, fontSize: "14px" }}>Çevrimdışı ses</div>
              <div style={{ fontSize: "12px", opacity: 0.72 }}>
                Çevrimdışı dinleme &amp; önbellek ({cacheMb} MB)
              </div>
            </div>
          </div>
          <span className="teleprompter-free-badge">Ücretsiz ›</span>
        </button>

        {/* Expandable Sub-Drawers */}
        {drawer === "speed" && (
          <div className="teleprompter-drawer-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Okuma Hızı ({settings.ttsRate.toFixed(2)}×)</strong>
              <Gauge size={16} />
            </div>
            <input
              type="range"
              min={0.5}
              max={2.5}
              step={0.05}
              value={settings.ttsRate}
              onChange={(e) => void updateSettings({ ttsRate: Number(e.target.value) })}
            />
            <div className="floating-btn-row">
              {[0.8, 1.0, 1.2, 1.3, 1.5, 1.8, 2.0, 2.5].map((r) => (
                <button
                  key={r}
                  type="button"
                  className={Math.abs(settings.ttsRate - r) < 0.04 ? "primary" : ""}
                  onClick={() => void updateSettings({ ttsRate: r })}
                >
                  {r.toFixed(1)}×
                </button>
              ))}
            </div>
          </div>
        )}

        {drawer === "voice" && (
          <div className="teleprompter-drawer-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Ses Motoru &amp; Ses Seçici</strong>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openSettings("tts");
                }}
              >
                <Settings size={13} /> Gelişmiş
              </button>
            </div>

            <div className="teleprompter-voice-list">
              {ttsVoices.map((v) => {
                const selected =
                  (v.provider === "edge" &&
                    settings.ttsProvider === "edge" &&
                    settings.edgeVoice === v.id) ||
                  (v.provider === "piper" &&
                    settings.ttsProvider === "piper" &&
                    settings.piperVoiceId === v.id) ||
                  (v.provider === "local" &&
                    settings.ttsProvider === "local" &&
                    (settings.localVoiceId === v.id ||
                      (!settings.localVoiceId &&
                        v === ttsVoices.find((x) => x.provider === "local"))));
                return (
                  <button
                    key={`${v.provider}-${v.id}`}
                    type="button"
                    className={`teleprompter-voice-row ${selected ? "selected" : ""}`}
                    onClick={() => void handleSelectVoice(v)}
                  >
                    <div style={{ textAlign: "left" }}>
                      <div style={{ fontWeight: 600, fontSize: "13px" }}>{v.name}</div>
                      <div style={{ fontSize: "11px", opacity: 0.72 }}>
                        {v.provider.toUpperCase()} · {v.quality} ·{" "}
                        {v.offline ? "Çevrimdışı" : "Çevrimiçi + Önbellekli"}
                      </div>
                    </div>
                    {selected && <span className="teleprompter-free-badge">Aktif</span>}
                  </button>
                );
              })}

              {/* AI / Server Voices */}
              <button
                type="button"
                className={`teleprompter-voice-row ${settings.ttsProvider === "ollama" ? "selected" : ""}`}
                onClick={() => {
                  void updateSettings({ ttsProvider: "ollama" as TtsProviderId });
                  setDrawer("none");
                }}
              >
                <div style={{ textAlign: "left" }}>
                  <div style={{ fontWeight: 600, fontSize: "13px" }}>Ollama (Yerel Sunucu AI)</div>
                  <div style={{ fontSize: "11px", opacity: 0.72 }}>
                    {settings.ollamaModel || settings.ollamaUrl}
                  </div>
                </div>
              </button>

              <button
                type="button"
                className={`teleprompter-voice-row ${settings.ttsProvider === "gemini" ? "selected" : ""}`}
                onClick={() => {
                  if (!settings.geminiTtsEnabled) {
                    onClose();
                    openSettings("tts");
                    return;
                  }
                  void updateSettings({ ttsProvider: "gemini" as TtsProviderId });
                  setDrawer("none");
                }}
              >
                <div style={{ textAlign: "left" }}>
                  <div style={{ fontWeight: 600, fontSize: "13px" }}>
                    Gemini AI Nöral ({settings.geminiVoice})
                  </div>
                  <div style={{ fontSize: "11px", opacity: 0.72 }}>
                    {settings.geminiTtsEnabled ? "Onaylı API hazır" : "Ayarlardan etkinleştirin"}
                  </div>
                </div>
              </button>
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px" }}>
              <input
                type="checkbox"
                checked={settings.ttsHybridFallback}
                onChange={(e) => void updateSettings({ ttsHybridFallback: e.target.checked })}
              />
              Karma Koruma: İnternet kesilirse otomatik çevrimdışı yerel sese geç
            </label>
          </div>
        )}

        {drawer === "sleep" && (
          <div className="teleprompter-drawer-panel">
            <strong>Uyku Zamanlayıcısı</strong>
            <div className="floating-btn-row">
              {[
                { label: "Kapalı", min: null, eoc: false },
                { label: "15 dk", min: 15, eoc: false },
                { label: "30 dk", min: 30, eoc: false },
                { label: "45 dk", min: 45, eoc: false },
                { label: "60 dk", min: 60, eoc: false },
                { label: "Bölüm Sonu", min: null, eoc: true },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={opt.eoc && ttsSleepEndOfChapter ? "primary" : ""}
                  onClick={() => {
                    setTtsSleepTimer(opt.min, opt.eoc);
                    setDrawer("none");
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {drawer === "offline" && (
          <div className="teleprompter-drawer-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Çevrimdışı Ses &amp; İndirme</strong>
              <button type="button" onClick={() => setDrawer("none")} aria-label="Kapat">
                <X size={14} />
              </button>
            </div>

            <button
              type="button"
              className="primary"
              disabled={ttsPrefetchingChapter}
              onClick={() => void prefetchCurrentChapterAudio()}
              data-testid="prefetch-chapter-btn"
            >
              <Download size={15} />
              {ttsPrefetchingChapter
                ? "Bölüm Sesi Önbelleğe İndiriliyor..."
                : "Bu Bölümü Çevrimdışı Dinlemek İçin İndir"}
            </button>

            {isMobileDevice() && (
              <button type="button" onClick={() => void openMobileTtsSettings()}>
                Cihaz Sistem Çevrimdışı Türkçe Ses Paketlerini Kur / Yönet
              </button>
            )}

            <div style={{ fontSize: "12px", fontWeight: 600, marginTop: "4px" }}>
              İndirilebilir Türkçe Nöral Ses Paketleri (Piper ONNX):
            </div>
            {ttsInstallProgress && (
              <div className="tts-dep-progress-wrap" data-testid="teleprompter-install-progress">
                <div className="tts-dep-progress-meta">
                  <span>{ttsInstallProgress.message}</span>
                  <strong>%{ttsInstallProgress.percent}</strong>
                </div>
                <div className="tts-dep-progress-track">
                  <div
                    className="tts-dep-progress-fill"
                    style={{ width: `${Math.max(4, Math.min(100, ttsInstallProgress.percent))}%` }}
                  />
                </div>
              </div>
            )}
            {offlineVoicePacks.map((pack) => (
              <div
                key={pack.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  padding: "6px 8px",
                  borderRadius: "8px",
                  background: "rgba(255,255,255,0.05)",
                }}
              >
                <div>
                  <div style={{ fontSize: "12px", fontWeight: 600 }}>{pack.name}</div>
                  <div style={{ fontSize: "11px", opacity: 0.7 }}>
                    ~{pack.sizeMb} MB · {pack.installed ? "Kurulu" : "İndirilmedi"}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  {pack.installed ? (
                    <>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          void updateSettings({ ttsProvider: "piper", piperVoiceId: pack.id })
                        }
                      >
                        Kullan
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteOfflineVoicePack(pack.id)}
                        aria-label="Paketi sil"
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={ttsDownloadingPackId === pack.id}
                      onClick={() => void downloadOfflineVoicePack(pack.id)}
                    >
                      {ttsDownloadingPackId === pack.id ? "İndiriliyor..." : "İndir"}
                    </button>
                  )}
                </div>
              </div>
            ))}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: "11px", opacity: 0.72 }}>
                Önbellek: {ttsCacheStats?.fileCount ?? 0} parça · {cacheMb} MB
              </span>
              <button type="button" onClick={() => void clearTtsCache()}>
                Önbelleği Temizle
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
