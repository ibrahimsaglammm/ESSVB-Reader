import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { TtsDependencyAlertBox } from "./TtsDependencyAlertBox";

describe("TtsDependencyAlertBox", () => {
  afterEach(() => {
    act(() => {
      useAppStore.setState({
        ttsDependencyReport: null,
        ttsInstallProgress: null,
      });
    });
  });

  it("renders red missing dependency alert with 1-click install and Tolga fallback", () => {
    act(() => {
      useAppStore.setState({
        ttsDependencyReport: {
          providerId: "piper",
          ready: false,
          summary: "Piper çevrimdışı seslendirme için aşağıdaki bağımlı bileşenler eksik:",
          missingItems: [
            {
              id: "piper-runtime",
              name: "Piper Ses Motoru (piper.exe + espeak-ng-data)",
              installed: false,
              required: true,
              details: "piper.exe ve espeak-ng-data bağımlılıkları eksik (~22 MB).",
              autoInstallable: true,
            },
          ],
          canOneClickInstall: true,
          installActionLabel: "Tek Tuşla Kur (Piper + Türkçe Ses)",
        },
      });
    });

    render(<TtsDependencyAlertBox />);
    expect(screen.getByTestId("tts-dependency-alert")).toBeInTheDocument();
    expect(screen.getByText(/Piper Ses Motoru/)).toBeInTheDocument();
    expect(screen.getByTestId("tts-one-click-install-btn")).toHaveTextContent(
      "Tek Tuşla Kur (Piper + Türkçe Ses)",
    );
    expect(screen.getByTestId("tts-fallback-tolga-btn")).toBeInTheDocument();
  });
});
