package dev.essvb.reader.tts

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.support.v4.media.session.MediaSessionCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.media.app.NotificationCompat.MediaStyle

class EssvbTtsService : Service() {
    companion object {
        const val CHANNEL_ID = "essvb_tts_playback"
        const val NOTIFICATION_ID = 3091

        const val ACTION_START_OR_UPDATE = "dev.essvb.reader.tts.ACTION_UPDATE"
        const val ACTION_STOP_SERVICE = "dev.essvb.reader.tts.ACTION_STOP_SERVICE"
        const val ACTION_MEDIA_PREV = "dev.essvb.reader.tts.MEDIA_PREV"
        const val ACTION_MEDIA_TOGGLE = "dev.essvb.reader.tts.MEDIA_TOGGLE"
        const val ACTION_MEDIA_NEXT = "dev.essvb.reader.tts.MEDIA_NEXT"
        const val ACTION_MEDIA_STOP = "dev.essvb.reader.tts.MEDIA_STOP"

        const val EXTRA_TITLE = "title"
        const val EXTRA_AUTHOR = "author"
        const val EXTRA_CHAPTER = "chapter"
        const val EXTRA_PLAYING = "playing"

        @Volatile
        var mediaSessionToken: MediaSessionCompat.Token? = null

        @Volatile
        var actionHandler: ((String) -> Unit)? = null

        fun startOrUpdate(
            context: Context,
            title: String,
            author: String,
            chapter: String,
            playing: Boolean
        ) {
            val intent = Intent(context, EssvbTtsService::class.java).apply {
                action = ACTION_START_OR_UPDATE
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_AUTHOR, author)
                putExtra(EXTRA_CHAPTER, chapter)
                putExtra(EXTRA_PLAYING, playing)
            }
            runCatching {
                if (playing && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
        }

        fun stopPlaybackService(context: Context) {
            val intent = Intent(context, EssvbTtsService::class.java).apply {
                action = ACTION_STOP_SERVICE
            }
            runCatching { context.stopService(intent) }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_SERVICE -> {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_MEDIA_PREV -> {
                actionHandler?.invoke("prev")
                return START_STICKY
            }
            ACTION_MEDIA_TOGGLE -> {
                actionHandler?.invoke("toggle")
                return START_STICKY
            }
            ACTION_MEDIA_NEXT -> {
                actionHandler?.invoke("next")
                return START_STICKY
            }
            ACTION_MEDIA_STOP -> {
                actionHandler?.invoke("stop")
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                val title = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "ESSVB-Reader" }
                val author = intent?.getStringExtra(EXTRA_AUTHOR).orEmpty().ifBlank { "Sesli Kitap" }
                val chapter = intent?.getStringExtra(EXTRA_CHAPTER).orEmpty()
                val playing = intent?.getBooleanExtra(EXTRA_PLAYING, true) ?: true
                publishNotification(title, author, chapter, playing)
                return START_STICKY
            }
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Sesli Kitap Oynatma",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "ESSVB-Reader kilit ekranı ve arka plan sesli okuma kontrolleri"
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildServicePendingIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, EssvbTtsService::class.java).apply {
            this.action = action
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        return PendingIntent.getService(this, reqCode, intent, flags)
    }

    private fun publishNotification(title: String, author: String, chapter: String, playing: Boolean) {
        ensureChannel()
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val contentIntent = launchIntent?.let {
            it.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            PendingIntent.getActivity(this, 10, it, flags)
        }

        val toggleIcon = if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val toggleLabel = if (playing) "Duraklat" else "Oynat"

        val mediaStyle = MediaStyle().setShowActionsInCompactView(0, 1, 2)
        mediaSessionToken?.let { mediaStyle.setMediaSession(it) }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title)
            .setContentText(if (chapter.isNotBlank()) chapter else author)
            .setSubText(author)
            .setContentIntent(contentIntent)
            .setOngoing(playing)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(
                android.R.drawable.ic_media_previous,
                "Önceki",
                buildServicePendingIntent(ACTION_MEDIA_PREV, 1)
            )
            .addAction(
                toggleIcon,
                toggleLabel,
                buildServicePendingIntent(ACTION_MEDIA_TOGGLE, 2)
            )
            .addAction(
                android.R.drawable.ic_media_next,
                "Sonraki",
                buildServicePendingIntent(ACTION_MEDIA_NEXT, 3)
            )
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "Kapat",
                buildServicePendingIntent(ACTION_MEDIA_STOP, 4)
            )
            .setStyle(mediaStyle)

        val notif = builder.build()
        runCatching {
            val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            } else {
                0
            }
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notif, fgType)
        }.onFailure {
            val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            mgr?.notify(NOTIFICATION_ID, notif)
        }
    }
}
