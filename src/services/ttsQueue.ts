import type { TextChunk, TtsSynthesisResponse } from "../types/models";

export interface TtsQueueCallbacks {
  synthesize: (text: string, rate: number) => Promise<TtsSynthesisResponse>;
  synthesizeOfflineFallback?: (text: string, rate: number) => Promise<TtsSynthesisResponse>;
  canHybridFallback?: () => boolean;
  shouldUseDirect?: () => boolean;
  speakDirect?: (
    text: string,
    rate: number,
  ) => Promise<{
    status: "started" | "done" | "stopped" | "paused";
    voiceName: string;
    charOffset?: number;
    utteranceId?: string;
  }>;
  pauseDirect?: () => Promise<void>;
  resumeDirect?: () => Promise<void>;
  stopDirect?: () => Promise<void>;
  onChunkStart: (
    chunk: TextChunk,
    index: number,
    total: number,
    resp: TtsSynthesisResponse,
  ) => void;
  onStateChange: (state: "idle" | "playing" | "paused" | "loading" | "error") => void;
  onError: (message: string) => void;
  onComplete: () => void;
}

/**
 * Pre-buffered sequential chunk player supporting:
 * - Zero silent fallback to cloud providers (only explicit hybrid Edge -> local offline safety net)
 * - 2-chunk lookahead prefetch for instant sentence transitions
 * - Native Android/iOS mid-sentence pause offset resume
 * - Arbitrary sentence seek & A-B loop repeat
 */
export class TtsQueueController {
  private chunks: TextChunk[] = [];
  private currentIndex = 0;
  private rate = 1.0;
  private audio: HTMLAudioElement | null = null;
  private state: "idle" | "playing" | "paused" | "loading" | "error" = "idle";
  private runToken = 0;
  private directActive = false;
  private directNeedsReplayOnResume = false;
  private directPauseCharOffset = 0;
  private directWaiterAbort: ((status: "paused" | "stopped") => void) | null = null;
  private loopRange: { start: number; end: number } | null = null;
  private prefetchCache = new Map<number, Promise<TtsSynthesisResponse>>();
  private readonly callbacks: TtsQueueCallbacks;

  constructor(callbacks: TtsQueueCallbacks) {
    this.callbacks = callbacks;
  }

  public getState(): "idle" | "playing" | "paused" | "loading" | "error" {
    return this.state;
  }

  public getCurrentIndex(): number {
    return this.currentIndex;
  }

  public getTotal(): number {
    return this.chunks.length;
  }

  public setRate(rate: number): void {
    const next = Math.min(2.5, Math.max(0.5, rate));
    if (Math.abs(next - this.rate) > 0.01) {
      this.prefetchCache.clear();
    }
    this.rate = next;
  }

  public invalidatePrefetch(): void {
    this.prefetchCache.clear();
  }

  public setLoopRange(range: { start: number; end: number } | null): void {
    this.loopRange = range;
  }

  public async start(chunks: TextChunk[], rate: number, startIndex = 0): Promise<void> {
    this.stop();
    if (chunks.length === 0) return;
    this.chunks = chunks;
    const clampedIdx = Math.max(0, Math.min(chunks.length - 1, startIndex));
    this.currentIndex = clampedIdx;
    this.setRate(rate);
    await this.playIndex(clampedIdx);
  }

  public async jumpToIndex(index: number): Promise<void> {
    if (index < 0 || index >= this.chunks.length) return;
    this.directPauseCharOffset = 0;
    await this.playIndex(index);
  }

  public pause(): void {
    if (this.state !== "playing") return;
    if (this.directActive && this.callbacks.speakDirect) {
      this.directNeedsReplayOnResume = true;
      this.setState("paused");
      this.directWaiterAbort?.("paused");
      void this.callbacks.pauseDirect?.();
      return;
    }
    if (this.audio) {
      this.audio.pause();
      this.setState("paused");
    }
  }

  public async resume(): Promise<void> {
    if (this.state !== "paused") return;
    if (this.directActive && this.callbacks.speakDirect) {
      if (this.directNeedsReplayOnResume) {
        this.directNeedsReplayOnResume = false;
        const resumeOffset = this.directPauseCharOffset;
        this.directPauseCharOffset = 0;
        await this.playIndex(this.currentIndex, resumeOffset);
        return;
      }
      this.setState("playing");
      await this.callbacks.resumeDirect?.().catch((err) => {
        this.fail(err instanceof Error ? err.message : String(err));
      });
      return;
    }
    if (this.audio) {
      this.setState("playing");
      await this.audio.play().catch((err) => {
        this.fail(err instanceof Error ? err.message : String(err));
      });
    }
  }

  public async next(): Promise<void> {
    this.directPauseCharOffset = 0;
    const nextIdx = this.computeNextIndex(this.currentIndex);
    if (nextIdx !== null) {
      await this.playIndex(nextIdx);
    } else {
      this.stop();
      this.callbacks.onComplete();
    }
  }

  public async prev(): Promise<void> {
    this.directPauseCharOffset = 0;
    const target = Math.max(0, this.currentIndex - 1);
    await this.playIndex(target);
  }

  public stop(): void {
    this.runToken += 1;
    this.directNeedsReplayOnResume = false;
    this.directPauseCharOffset = 0;
    this.directWaiterAbort?.("stopped");
    this.directWaiterAbort = null;
    this.prefetchCache.clear();
    this.loopRange = null;
    if (this.directActive) {
      this.directActive = false;
      void this.callbacks.stopDirect?.();
    }
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.pause();
      this.audio.src = "";
      this.audio = null;
    }
    this.setState("idle");
  }

  private computeNextIndex(index: number): number | null {
    if (this.loopRange && index >= this.loopRange.end) {
      return Math.max(0, Math.min(this.chunks.length - 1, this.loopRange.start));
    }
    if (index + 1 < this.chunks.length) {
      return index + 1;
    }
    return null;
  }

  private setState(next: "idle" | "playing" | "paused" | "loading" | "error"): void {
    this.state = next;
    this.callbacks.onStateChange(next);
  }

  private fail(message: string): void {
    this.runToken += 1;
    this.directActive = false;
    this.directNeedsReplayOnResume = false;
    this.directPauseCharOffset = 0;
    this.directWaiterAbort?.("stopped");
    this.directWaiterAbort = null;
    this.prefetchCache.clear();
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
    }
    this.setState("error");
    this.callbacks.onError(message);
  }

  private getOrSynthesize(index: number, chunkText: string): Promise<TtsSynthesisResponse> {
    const existing = this.prefetchCache.get(index);
    if (existing) {
      return existing;
    }
    const promise = this.callbacks.synthesize(chunkText, this.rate);
    this.prefetchCache.set(index, promise);
    promise.catch(() => {
      this.prefetchCache.delete(index);
    });
    return promise;
  }

  private warmLookahead(currentIdx: number): void {
    for (const offset of [1, 2]) {
      const targetIdx = currentIdx + offset;
      const targetChunk = this.chunks[targetIdx];
      if (!targetChunk || this.prefetchCache.has(targetIdx)) continue;
      void this.getOrSynthesize(targetIdx, targetChunk.text).catch(() => undefined);
    }
  }

  private async playIndex(index: number, sliceOffset = 0): Promise<void> {
    const chunk = this.chunks[index];
    if (!chunk) {
      this.stop();
      this.callbacks.onComplete();
      return;
    }

    const token = ++this.runToken;
    this.currentIndex = index;
    this.directNeedsReplayOnResume = false;
    this.directWaiterAbort?.("stopped");
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.pause();
      this.audio = null;
    }

    const wantsDirect =
      Boolean(this.callbacks.speakDirect) &&
      (this.callbacks.shouldUseDirect ? this.callbacks.shouldUseDirect() : true);

    if (wantsDirect && this.callbacks.speakDirect) {
      await this.playDirectChunk(chunk, index, token, sliceOffset);
      return;
    }

    this.directActive = false;
    this.setState("loading");
    try {
      let resp: TtsSynthesisResponse;
      try {
        resp = await this.getOrSynthesize(index, chunk.text);
      } catch (primaryErr) {
        if (token !== this.runToken) return;
        if (this.callbacks.canHybridFallback?.()) {
          if (this.callbacks.speakDirect) {
            await this.playDirectChunk(chunk, index, token, sliceOffset);
            return;
          }
          if (this.callbacks.synthesizeOfflineFallback) {
            resp = await this.callbacks.synthesizeOfflineFallback(chunk.text, this.rate);
          } else {
            throw primaryErr;
          }
        } else {
          throw primaryErr;
        }
      }

      if (token !== this.runToken) return;

      const audioSrc = `data:${resp.mimeType};base64,${resp.audioBase64}`;
      const audio = new Audio(audioSrc);
      this.audio = audio;

      this.callbacks.onChunkStart(chunk, index, this.chunks.length, resp);
      this.setState("playing");
      this.warmLookahead(index);

      audio.onended = () => {
        if (token !== this.runToken) return;
        const nextIdx = this.computeNextIndex(index);
        if (nextIdx !== null) {
          void this.playIndex(nextIdx);
        } else {
          this.stop();
          this.callbacks.onComplete();
        }
      };

      audio.onerror = () => {
        if (token !== this.runToken) return;
        this.fail("Ses oynatma hatası oluştu.");
      };

      await audio.play();
    } catch (err) {
      if (token !== this.runToken) return;
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : String(err);
      this.fail(msg);
    }
  }

  private waitForDirectUtterance(
    utteranceId: string,
    token: number,
  ): Promise<{ status: "done" | "stopped" | "paused"; charOffset?: number }> {
    this.directWaiterAbort?.("stopped");
    return new Promise((resolve, reject) => {
      if (typeof window === "undefined") {
        resolve({ status: "done", charOffset: 0 });
        return;
      }
      let settled = false;
      const cleanup = () => {
        window.removeEventListener("essvb-tts-utterance", onUtterance);
        if (this.directWaiterAbort === abortWaiter) {
          this.directWaiterAbort = null;
        }
      };
      const abortWaiter = (status: "paused" | "stopped") => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ status, charOffset: 0 });
      };
      const onUtterance = (ev: Event) => {
        if (settled) return;
        const detail = (
          ev as CustomEvent<{
            utteranceId?: string;
            status?: "done" | "stopped" | "paused" | "error";
            charOffset?: number;
            message?: string;
          }>
        ).detail;
        if (!detail || (detail.utteranceId && detail.utteranceId !== utteranceId)) {
          return;
        }
        settled = true;
        cleanup();
        if (token !== this.runToken) {
          resolve({ status: "stopped", charOffset: 0 });
          return;
        }
        if (detail.status === "error") {
          reject(new Error(detail.message || "Cihaz seslendirme hatası"));
          return;
        }
        resolve({
          status: detail.status === "paused" || detail.status === "stopped" ? detail.status : "done",
          charOffset: detail.charOffset ?? 0,
        });
      };
      this.directWaiterAbort = abortWaiter;
      window.addEventListener("essvb-tts-utterance", onUtterance);
    });
  }

  private async playDirectChunk(
    chunk: TextChunk,
    index: number,
    token: number,
    sliceOffset: number,
  ): Promise<void> {
    if (!this.callbacks.speakDirect) return;
    this.directActive = true;
    this.directWaiterAbort?.("stopped");
    const textToSpeak =
      sliceOffset > 0 && sliceOffset < chunk.text.length
        ? chunk.text.slice(sliceOffset).trim() || chunk.text
        : chunk.text;
    this.callbacks.onChunkStart(chunk, index, this.chunks.length, {
      audioBase64: "",
      mimeType: "audio/native",
      providerId: "local",
      voiceName: "Yerel Cihaz Sesi",
      fromCache: false,
      preparedText: chunk.text,
    });
    this.setState("playing");
    try {
      const initial = await this.callbacks.speakDirect(textToSpeak, this.rate);
      if (token !== this.runToken) return;
      if (this.getState() === "paused") {
        this.directNeedsReplayOnResume = true;
        return;
      }
      const res =
        initial.status === "started"
          ? await this.waitForDirectUtterance(initial.utteranceId ?? "", token)
          : initial;
      if (token !== this.runToken) return;
      if (res.status === "paused" || (res.status === "stopped" && this.getState() === "paused")) {
        this.directNeedsReplayOnResume = true;
        this.directPauseCharOffset = sliceOffset + Math.max(0, res.charOffset ?? 0);
        this.setState("paused");
        return;
      }
      if (res.status === "stopped") {
        return;
      }
      const nextIdx = this.computeNextIndex(index);
      if (nextIdx !== null) {
        await this.playIndex(nextIdx);
      } else {
        this.stop();
        this.callbacks.onComplete();
      }
    } catch (err) {
      if (token !== this.runToken) return;
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : String(err);
      this.fail(msg);
    }
  }
}
