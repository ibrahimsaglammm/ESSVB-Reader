import { AlertTriangle, Download, Settings, Volume2, X } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";

interface TtsDependencyAlertBoxProps {
  compact?: boolean;
  onRetryPlay?: () => void;
  onOpenSettings?: () => void;
}

export function TtsDependencyAlertBox({
  compact = false,
  onRetryPlay,
  onOpenSettings,
}: TtsDependencyAlertBoxProps) {
  const report = useAppStore((s) => s.ttsDependencyReport);
  const progress = useAppStore((s) => s.ttsInstallProgress);
  const dismissTtsDependencyAlert = useAppStore((s) => s.dismissTtsDependencyAlert);
  const installMissingTtsDependencies = useAppStore((s) => s.installMissingTtsDependencies);
  const updateSettings = useAppStore((s) => s.updateSettings);

  if (!report || report.ready) return null;

  const isInstalling = Boolean(progress);

  return (
    <div
      className={`tts-dependency-alert ${compact ? "compact" : ""}`}
      role="alert"
      data-testid="tts-dependency-alert"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="tts-dep-header">
        <div className="tts-dep-title-row">
          <AlertTriangle size={16} aria-hidden="true" />
          <strong>Bağımlı Program / Ses Bileşeni Eksik</strong>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={dismissTtsDependencyAlert}
          aria-label="Uyarıyı kapat"
        >
          <X size={14} />
        </button>
      </div>

      <p className="tts-dep-summary">{report.summary}</p>

      <ul className="tts-dep-list">
        {report.missingItems.map((item) => (
          <li key={item.id}>
            <strong>{item.name}:</strong> <span>{item.details}</span>
          </li>
        ))}
      </ul>

      {progress && (
        <div className="tts-dep-progress-wrap" data-testid="tts-install-progress">
          <div className="tts-dep-progress-meta">
            <span>{progress.message}</span>
            <strong>%{progress.percent}</strong>
          </div>
          <div className="tts-dep-progress-track">
            <div
              className="tts-dep-progress-fill"
              style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
            />
          </div>
        </div>
      )}

      <div className="tts-dep-actions">
        {report.canOneClickInstall ? (
          <button
            type="button"
            className="tts-dep-install-btn"
            disabled={isInstalling}
            onClick={() =>
              void installMissingTtsDependencies(report.providerId).then((ok) => {
                if (ok && onRetryPlay) onRetryPlay();
              })
            }
            data-testid="tts-one-click-install-btn"
          >
            <Download size={14} />
            {isInstalling
              ? `Kuruluyor (%${progress?.percent ?? 0})...`
              : report.installActionLabel || "Tek Tuşla Kur ve Başlat"}
          </button>
        ) : (
          onOpenSettings && (
            <button
              type="button"
              className="tts-dep-install-btn"
              onClick={onOpenSettings}
            >
              <Settings size={14} />
              Ses Ayarlarını Aç
            </button>
          )
        )}

        <button
          type="button"
          className="tts-dep-fallback-btn"
          disabled={isInstalling}
          onClick={async () => {
            await updateSettings({ ttsProvider: "local" });
            dismissTtsDependencyAlert();
            onRetryPlay?.();
          }}
          data-testid="tts-fallback-tolga-btn"
        >
          <Volume2 size={14} />
          Varsayılan Ses (Tolga) ile Devam Et
        </button>
      </div>
    </div>
  );
}
