package dev.essvb.reader.tts

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.view.View
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

@InvokeArg
class SpeakChunkArgs {
    var text: String = ""
    var rate: Float = 1.0f
    var lang: String = "tr"
    var voiceId: String = ""
}

@InvokeArg
class NowPlayingArgs {
    var title: String = ""
    var author: String = ""
    var chapter: String = ""
    var playing: Boolean = false
}

@InvokeArg
class CopyContentUriArgs {
    var uri: String = ""
}

@TauriPlugin
class EssvbTtsPlugin(private val activity: Activity) : Plugin(activity) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val activeUtteranceId = AtomicReference<String?>(null)
    private val utteranceSeq = AtomicInteger(0)
    private val ttsReady = AtomicBoolean(false)
    private val lastRangeStart = AtomicInteger(0)
    private val initInProgress = AtomicBoolean(false)
    private var initLatch = CountDownLatch(1)
    private var webViewRef: WeakReference<WebView>? = null
    private var noisyReceiverRegistered = false
    private var audioFocusRequest: AudioFocusRequest? = null
    private val lastNowPlayingKey = AtomicReference<String>("")

    @Volatile
    private var tts: TextToSpeech? = null

    @Volatile
    private var activeVoiceLabel: String = "Android TTS (Türkçe)"

    @Volatile
    private var mediaSession: MediaSessionCompat? = null

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                emitMediaActionToJs("pause")
            }
        }
    }

    private val audioFocusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        when (focusChange) {
            AudioManager.AUDIOFOCUS_LOSS,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                emitMediaActionToJs("pause")
            }
        }
    }

    override fun load(webView: WebView) {
        super.load(webView)
        webViewRef = WeakReference(webView)
        EssvbTtsService.actionHandler = { action -> emitMediaActionToJs(action) }
        mainHandler.post {
            val contentView = activity.findViewById<View>(android.R.id.content) ?: return@post
            ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
            ViewCompat.requestApplyInsets(contentView)
        }
        if (!noisyReceiverRegistered) {
            runCatching {
                val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    activity.registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
                } else {
                    @Suppress("DEPRECATION")
                    activity.registerReceiver(noisyReceiver, filter)
                }
                noisyReceiverRegistered = true
            }
        }
        startInitAsync("tr")
    }

    private fun emitMediaActionToJs(action: String) {
        val safeAction = action.replace(Regex("[^a-z]"), "")
        if (safeAction.isEmpty()) return
        mainHandler.post {
            val wv = webViewRef?.get() ?: return@post
            wv.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('essvb-media-action',{detail:'$safeAction'}));",
                null
            )
        }
    }

    private fun emitUtteranceEventToJs(
        utteranceId: String?,
        status: String,
        charOffset: Int = 0,
        message: String = ""
    ) {
        val uid = utteranceId ?: return
        val expected = activeUtteranceId.get()
        if (expected != null && uid != expected) {
            return
        }
        if (status == "done" || status == "stopped" || status == "error") {
            activeUtteranceId.compareAndSet(uid, null)
        }
        val escapedUid = JSONObjectQuote(uid)
        val escapedMsg = JSONObjectQuote(message)
        mainHandler.post {
            val wv = webViewRef?.get() ?: return@post
            wv.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('essvb-tts-utterance',{detail:{utteranceId:$escapedUid,status:'$status',charOffset:$charOffset,message:$escapedMsg}}));",
                null
            )
        }
    }

    private fun JSONObjectQuote(raw: String): String {
        return org.json.JSONObject.quote(raw)
    }

    private fun ensureMediaSession(): MediaSessionCompat {
        mediaSession?.let { return it }
        val session = MediaSessionCompat(activity.applicationContext, "EssvbTts").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    emitMediaActionToJs("play")
                }

                override fun onPause() {
                    emitMediaActionToJs("pause")
                }

                override fun onSkipToNext() {
                    emitMediaActionToJs("next")
                }

                override fun onSkipToPrevious() {
                    emitMediaActionToJs("prev")
                }

                override fun onStop() {
                    emitMediaActionToJs("stop")
                }
            })
        }
        mediaSession = session
        EssvbTtsService.mediaSessionToken = session.sessionToken
        return session
    }

    private fun requestAudioFocus() {
        val mgr = activity.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = audioFocusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setOnAudioFocusChangeListener(audioFocusListener, mainHandler)
                .build()
                .also { audioFocusRequest = it }
            runCatching { mgr.requestAudioFocus(req) }
        } else {
            @Suppress("DEPRECATION")
            runCatching {
                mgr.requestAudioFocus(
                    audioFocusListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                )
            }
        }
    }

    private fun abandonAudioFocus() {
        val mgr = activity.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest?.let { req -> runCatching { mgr.abandonAudioFocusRequest(req) } }
        } else {
            @Suppress("DEPRECATION")
            runCatching { mgr.abandonAudioFocus(audioFocusListener) }
        }
    }

    private fun pickVoice(engine: TextToSpeech, langTag: String, requestedId: String): Voice? {
        val voices = runCatching { engine.voices }.getOrNull() ?: return null
        if (requestedId.isNotBlank()) {
            voices.firstOrNull { it.name == requestedId }?.let { chosen ->
                return chosen
            }
        }
        val targetPrefix = if (langTag.lowercase(Locale.ROOT).startsWith("en")) "en" else "tr"
        return voices
            .filter { v ->
                !v.isNetworkConnectionRequired &&
                    v.locale.language.equals(targetPrefix, ignoreCase = true)
            }
            .sortedByDescending { v ->
                val trCountry = v.locale.country.equals("TR", ignoreCase = true)
                (if (trCountry) 100 else 0) + v.quality
            }
            .firstOrNull()
    }

    private fun formatVoiceLabel(voice: Voice): String {
        val tag = voice.locale.toLanguageTag()
        val offlineTag = if (voice.isNetworkConnectionRequired) "Ağ" else "Çevrimdışı"
        return "${voice.name} ($tag · $offlineTag)"
    }

    private fun startInitAsync(langTag: String): CountDownLatch {
        synchronized(this) {
            if (tts != null && ttsReady.get()) {
                return initLatch
            }
            if (!initInProgress.compareAndSet(false, true)) {
                return initLatch
            }
            initLatch = CountDownLatch(1)
            val created = AtomicReference<TextToSpeech?>(null)
            mainHandler.post {
                val engine = TextToSpeech(activity.applicationContext) { status ->
                    if (status == TextToSpeech.SUCCESS) {
                        val instance = created.get()
                        if (instance != null) {
                            instance.setAudioAttributes(
                                AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_MEDIA)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                    .build()
                            )
                            val trLocale = Locale.forLanguageTag("tr-TR")
                            val langRes = instance.setLanguage(trLocale)
                            if (langRes != TextToSpeech.LANG_MISSING_DATA &&
                                langRes != TextToSpeech.LANG_NOT_SUPPORTED
                            ) {
                                activeVoiceLabel = "Android TTS (Türkçe)"
                            } else {
                                activeVoiceLabel = "Android TTS (${Locale.getDefault().displayLanguage})"
                            }
                            pickVoice(instance, langTag, "")?.let { offlineVoice ->
                                instance.voice = offlineVoice
                                activeVoiceLabel = "Android Çevrimdışı (${offlineVoice.locale.toLanguageTag()})"
                            }
                            instance.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                                override fun onStart(utteranceId: String?) {
                                    lastRangeStart.set(0)
                                }

                                override fun onRangeStart(
                                    utteranceId: String?,
                                    start: Int,
                                    end: Int,
                                    frame: Int
                                ) {
                                    lastRangeStart.set(start.coerceAtLeast(0))
                                }

                                override fun onDone(utteranceId: String?) {
                                    emitUtteranceEventToJs(utteranceId, "done", 0)
                                }

                                override fun onStop(utteranceId: String?, interrupted: Boolean) {
                                    emitUtteranceEventToJs(utteranceId, "stopped", lastRangeStart.get())
                                }

                                @Deprecated("Deprecated in Android API 21")
                                override fun onError(utteranceId: String?) {
                                    emitUtteranceEventToJs(
                                        utteranceId,
                                        "error",
                                        0,
                                        "Android TTS seslendirme hatası"
                                    )
                                }

                                override fun onError(utteranceId: String?, errorCode: Int) {
                                    emitUtteranceEventToJs(
                                        utteranceId,
                                        "error",
                                        0,
                                        "Android TTS hatası (kod: $errorCode)"
                                    )
                                }
                            })
                            ttsReady.set(true)
                        }
                    }
                    initInProgress.set(false)
                    initLatch.countDown()
                }
                created.set(engine)
                tts = engine
            }
            return initLatch
        }
    }

    private fun ensureInitialized(langTag: String): TextToSpeech? {
        tts?.let { existing ->
            if (ttsReady.get()) return existing
        }
        val latch = startInitAsync(langTag)
        latch.await(8, TimeUnit.SECONDS)
        return if (ttsReady.get()) tts else null
    }

    @Command
    fun get_info(invoke: Invoke) {
        val engine = ensureInitialized("tr")
        val res = JSObject()
        res.put("available", engine != null)
        res.put("voiceName", if (engine != null) activeVoiceLabel else "")
        res.put("platform", "android")
        invoke.resolve(res)
    }

    @Command
    fun list_voices(invoke: Invoke) {
        val engine = ensureInitialized("tr")
        val arr = JSArray()
        if (engine != null) {
            val voices = runCatching { engine.voices }.getOrNull().orEmpty()
            voices
                .filter { v ->
                    val lang = v.locale.language.lowercase(Locale.ROOT)
                    lang == "tr" || lang == "en"
                }
                .sortedWith(
                    compareByDescending<Voice> { it.locale.language.equals("tr", true) }
                        .thenBy { it.isNetworkConnectionRequired }
                        .thenByDescending { it.quality }
                )
                .forEach { v ->
                    val qualityLabel = when {
                        v.quality >= Voice.QUALITY_VERY_HIGH -> "Yüksek Kalite"
                        v.quality >= Voice.QUALITY_HIGH -> "İyi Kalite"
                        else -> "Standart"
                    }
                    val obj = JSObject()
                    obj.put("id", v.name)
                    obj.put("name", formatVoiceLabel(v))
                    obj.put("lang", v.locale.toLanguageTag())
                    obj.put("offline", !v.isNetworkConnectionRequired)
                    obj.put("quality", qualityLabel)
                    arr.put(obj)
                }
        }
        val res = JSObject()
        res.put("voices", arr)
        invoke.resolve(res)
    }

    @Command
    fun open_tts_settings(invoke: Invoke) {
        mainHandler.post {
            val installIntent = Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val launched = runCatching { activity.startActivity(installIntent) }.isSuccess
            if (!launched) {
                runCatching {
                    val sysIntent = Intent("com.android.settings.TTS_SETTINGS").apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    activity.startActivity(sysIntent)
                }
            }
        }
        invoke.resolve()
    }

    @Command
    fun speak_chunk(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakChunkArgs::class.java)
        val trimmed = args.text.trim()
        if (trimmed.isEmpty()) {
            val res = JSObject()
            res.put("status", "done")
            res.put("voiceName", activeVoiceLabel)
            res.put("charOffset", 0)
            res.put("utteranceId", "")
            invoke.resolve(res)
            return
        }

        val engine = ensureInitialized(args.lang)
        if (engine == null) {
            invoke.reject("Android yerel Türkçe TTS motoru başlatılamadı")
            return
        }

        lastRangeStart.set(0)
        requestAudioFocus()

        val safeRate = args.rate.coerceIn(0.5f, 2.5f)
        val utteranceId = "essvb-${utteranceSeq.incrementAndGet()}"
        activeUtteranceId.set(utteranceId)

        mainHandler.post {
            if (activeUtteranceId.get() != utteranceId) {
                return@post
            }
            pickVoice(engine, args.lang, args.voiceId)?.let { selectedVoice ->
                engine.voice = selectedVoice
                activeVoiceLabel = formatVoiceLabel(selectedVoice)
            }
            engine.setSpeechRate(safeRate)
            val params = Bundle()
            params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC)
            val rc = engine.speak(trimmed, TextToSpeech.QUEUE_FLUSH, params, utteranceId)
            if (rc != TextToSpeech.SUCCESS) {
                emitUtteranceEventToJs(utteranceId, "error", 0, "Android TTS metni sıraya alamadı")
            }
        }

        val res = JSObject()
        res.put("status", "started")
        res.put("voiceName", activeVoiceLabel)
        res.put("charOffset", 0)
        res.put("utteranceId", utteranceId)
        invoke.resolve(res)
    }

    @Command
    fun pause(invoke: Invoke) {
        val pausedOffset = lastRangeStart.get()
        val prevId = activeUtteranceId.getAndSet(null)
        runCatching { tts?.stop() }
        mainHandler.post {
            tts?.stop()
        }
        val res = JSObject()
        res.put("charOffset", pausedOffset)
        res.put("utteranceId", prevId ?: "")
        invoke.resolve(res)
    }

    @Command
    fun resume(invoke: Invoke) {
        requestAudioFocus()
        invoke.resolve()
    }

    @Command
    fun stop(invoke: Invoke) {
        activeUtteranceId.set(null)
        lastNowPlayingKey.set("")
        runCatching { tts?.stop() }
        mainHandler.post {
            tts?.stop()
            abandonAudioFocus()
            EssvbTtsService.stopPlaybackService(activity.applicationContext)
        }
        invoke.resolve()
    }

    @Command
    fun update_now_playing(invoke: Invoke) {
        val args = invoke.parseArgs(NowPlayingArgs::class.java)
        val key = "${args.title}|${args.author}|${args.chapter}|${args.playing}"
        if (lastNowPlayingKey.getAndSet(key) == key) {
            invoke.resolve()
            return
        }
        mainHandler.post {
            val session = ensureMediaSession()
            val meta = MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, args.title.ifBlank { "ESSVB-Reader" })
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, args.author.ifBlank { "Sesli Okuma" })
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, args.chapter)
                .build()
            session.setMetadata(meta)
            val stateCode = if (args.playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED
            val state = PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or
                        PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackStateCompat.ACTION_STOP
                )
                .setState(stateCode, 0L, 1.0f)
                .build()
            session.setPlaybackState(state)
            session.isActive = args.playing

            if (args.playing || args.title.isNotBlank()) {
                EssvbTtsService.startOrUpdate(
                    activity.applicationContext,
                    args.title,
                    args.author,
                    args.chapter,
                    args.playing
                )
            }
        }
        invoke.resolve()
    }

    @Command
    fun copy_content_uri(invoke: Invoke) {
        val args = invoke.parseArgs(CopyContentUriArgs::class.java)
        val rawUri = args.uri.trim()
        if (rawUri.isEmpty()) {
            invoke.reject("Boş dosya URI'si")
            return
        }

        try {
            val parsed = Uri.parse(rawUri)
            val resolver = activity.contentResolver
            var displayName: String? = null
            resolver.query(parsed, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        displayName = cursor.getString(idx)
                    }
                }
            }

            if (displayName.isNullOrBlank()) {
                val mime = resolver.getType(parsed)
                val extFromMime = if (mime != null) MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) else null
                val fallbackExt = when {
                    mime?.contains("epub", ignoreCase = true) == true -> "epub"
                    mime?.contains("pdf", ignoreCase = true) == true -> "pdf"
                    mime?.contains("wordprocessingml", ignoreCase = true) == true -> "docx"
                    mime?.contains("msword", ignoreCase = true) == true -> "doc"
                    !extFromMime.isNullOrBlank() -> extFromMime
                    else -> "epub"
                }
                displayName = "kitap-${System.currentTimeMillis()}.$fallbackExt"
            }

            val safeName = displayName!!
                .replace(Regex("[^A-Za-z0-9._\\-ığüşöçİĞÜŞÖÇ ]"), "_")
                .replace("..", "_")
                .trim()
                .ifBlank { "kitap-${System.currentTimeMillis()}.epub" }

            val stageDir = File(activity.cacheDir, "essvb_import_${System.currentTimeMillis()}").apply {
                mkdirs()
            }
            val cacheFile = File(stageDir, safeName)
            var totalBytes = 0L
            val maxBytes = 150L * 1024L * 1024L

            val inputStream = resolver.openInputStream(parsed)
            if (inputStream == null) {
                invoke.reject("Android içerik akışı açılamadı: $rawUri")
                return
            }

            inputStream.use { input ->
                FileOutputStream(cacheFile).use { output ->
                    val buf = ByteArray(65536)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        totalBytes += read
                        if (totalBytes > maxBytes) {
                            cacheFile.delete()
                            invoke.reject("Dosya boyutu 150 MB güvenlik sınırını aşıyor")
                            return
                        }
                        output.write(buf, 0, read)
                    }
                    output.flush()
                }
            }

            if (totalBytes == 0L) {
                cacheFile.delete()
                invoke.reject("Seçilen dosya boş görünüyor")
                return
            }

            val res = JSObject()
            res.put("path", cacheFile.absolutePath)
            res.put("fileName", safeName)
            invoke.resolve(res)
        } catch (ex: Exception) {
            invoke.reject("Android dosya kopyalama hatası: ${ex.message ?: ex.javaClass.simpleName}")
        }
    }
}
