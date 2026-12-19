package sk.cami.notes

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : TauriActivity() {

  companion object {
    const val ACTION_NEW_NOTE = "sk.cami.notes.ACTION_NEW_NOTE"
    const val ACTION_NEW_VOICE_NOTE = "sk.cami.notes.ACTION_NEW_VOICE_NOTE"
    private const val EXTRA_HANDLED = "sk.cami.notes.INTENT_HANDLED"
    private const val PENDING_FILE_NAME = "pending_android_actions.json"
    private const val MAX_IMAGE_DIM = 1400
    private const val JPEG_QUALITY = 82
    private const val MAX_SHARED_IMAGES = 8
    private const val MAX_TOTAL_IMAGE_BYTES = 5_500_000
    private val fileLock = Any()
    private val shareExecutor = Executors.newSingleThreadExecutor()
  }

  // Pozadie pásikov pod stavovým riadkom (hore) a navigačnou lištou (dole)
  private val barsBackground = SystemBarsBackground()

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applySystemBarInsets()
    handleIncomingIntent(intent)
  }

  // Edge-to-edge: WebView by inak kreslil pod stavový riadok a klávesnica by ho nezmenšila.
  // Obsah odsadíme o stavový riadok, výrez displeja, navigačnú lištu a klávesnicu.
  private fun applySystemBarInsets() {
    val root = findViewById<View>(android.R.id.content) ?: return
    root.background = barsBackground
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      barsBackground.topHeight = bars.top
      barsBackground.invalidateSelf()
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(root)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(SystemBarsBridge(), "CamiSystemBars")
  }

  // Volá sa z aplikácie (window.CamiSystemBars.setColors) pri zmene svetlej/tmavej témy
  inner class SystemBarsBridge {
    @JavascriptInterface
    fun setColors(top: String, bottom: String, darkIcons: Boolean) {
      val topColor = try { Color.parseColor(top) } catch (_: Throwable) { return }
      val bottomColor = try { Color.parseColor(bottom) } catch (_: Throwable) { return }
      runOnUiThread {
        barsBackground.topColor = topColor
        barsBackground.bottomColor = bottomColor
        barsBackground.invalidateSelf()
        WindowCompat.getInsetsController(window, window.decorView).apply {
          isAppearanceLightStatusBars = darkIcons
          isAppearanceLightNavigationBars = darkIcons
        }
      }
    }
  }

  private class SystemBarsBackground : Drawable() {
    var topColor = Color.TRANSPARENT
    var bottomColor = Color.TRANSPARENT
    var topHeight = 0
    private val paint = Paint()

    override fun draw(canvas: Canvas) {
      val b = bounds
      paint.color = bottomColor
      canvas.drawRect(b, paint)
      if (topHeight > 0) {
        paint.color = topColor
        canvas.drawRect(
          b.left.toFloat(),
          b.top.toFloat(),
          b.right.toFloat(),
          (b.top + topHeight).toFloat(),
          paint
        )
      }
    }

    override fun setAlpha(alpha: Int) {}

    override fun setColorFilter(colorFilter: ColorFilter?) {}

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleIncomingIntent(intent)
  }

  private fun handleIncomingIntent(incoming: Intent?) {
    if (incoming == null) return
    if (incoming.getBooleanExtra(EXTRA_HANDLED, false)) return

    val action = incoming.action ?: return
    when (action) {
      ACTION_NEW_NOTE -> {
        incoming.putExtra(EXTRA_HANDLED, true)
        enqueueAction(
          JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("kind", "new_note")
            put("createdAt", System.currentTimeMillis())
          }
        )
      }

      ACTION_NEW_VOICE_NOTE -> {
        incoming.putExtra(EXTRA_HANDLED, true)
        enqueueAction(
          JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("kind", "new_voice_note")
            put("createdAt", System.currentTimeMillis())
          }
        )
      }

      Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
        incoming.putExtra(EXTRA_HANDLED, true)
        val subject = incoming.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
        val sharedText = incoming.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
        val uris = extractSharedUris(incoming)

        if (uris.isEmpty() && sharedText.isEmpty() && subject.isEmpty()) {
          return
        }

        if (uris.isEmpty()) {
          enqueueAction(
            JSONObject().apply {
              put("id", UUID.randomUUID().toString())
              put("kind", "share")
              put("title", subject)
              put("text", sharedText)
              put("images", JSONArray())
              put("createdAt", System.currentTimeMillis())
            }
          )
          return
        }

        // Decode & downscale shared photos off the main thread to avoid UI jank/ANR
        val limitedUris = uris.take(MAX_SHARED_IMAGES)
        shareExecutor.execute {
          val imagesJson = JSONArray()
          var totalBytes = 0

          for (uri in limitedUris) {
            try {
              val encoded = encodeSharedImage(uri) ?: continue
              if (totalBytes + encoded.sizeBytes > MAX_TOTAL_IMAGE_BYTES) {
                continue
              }
              totalBytes += encoded.sizeBytes
              imagesJson.put(
                JSONObject().apply {
                  put("name", encoded.name)
                  put("mimeType", "image/jpeg")
                  put("size", encoded.sizeBytes)
                  put("dataUrl", encoded.dataUrl)
                }
              )
            } catch (_: Throwable) {
              // Skip unreadable URI and continue with remaining items
            }
          }

          if (imagesJson.length() > 0 || sharedText.isNotEmpty() || subject.isNotEmpty()) {
            enqueueAction(
              JSONObject().apply {
                put("id", UUID.randomUUID().toString())
                put("kind", "share")
                put("title", subject)
                put("text", sharedText)
                put("images", imagesJson)
                put("createdAt", System.currentTimeMillis())
              }
            )
          }
        }
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun extractSharedUris(incoming: Intent): List<Uri> {
    val result = LinkedHashSet<Uri>()
    when (incoming.action) {
      Intent.ACTION_SEND -> {
        val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          incoming.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          incoming.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        if (uri != null) result.add(uri)
      }

      Intent.ACTION_SEND_MULTIPLE -> {
        val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          incoming.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          incoming.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        }
        if (list != null) {
          for (u in list) {
            if (u != null) result.add(u)
          }
        }
      }
    }

    if (result.isEmpty()) {
      val clip = incoming.clipData
      if (clip != null) {
        for (i in 0 until clip.itemCount) {
          val u = clip.getItemAt(i)?.uri
          if (u != null) result.add(u)
        }
      }
    }

    return result.toList()
  }

  private data class EncodedImage(
    val name: String,
    val sizeBytes: Int,
    val dataUrl: String
  )

  private fun encodeSharedImage(uri: Uri): EncodedImage? {
    val bitmap = decodeScaledBitmap(uri) ?: return null
    return try {
      val out = ByteArrayOutputStream()
      if (!bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) {
        return null
      }
      val bytes = out.toByteArray()
      if (bytes.isEmpty()) return null
      val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
      val rawName = queryDisplayName(uri) ?: "fotka.jpg"
      val baseName = rawName.replace(Regex("\\.[^.]+$"), "").ifBlank { "fotka" }
      EncodedImage(
        name = "$baseName.jpg",
        sizeBytes = bytes.size,
        dataUrl = "data:image/jpeg;base64,$b64"
      )
    } finally {
      bitmap.recycle()
    }
  }

  private fun decodeScaledBitmap(uri: Uri): Bitmap? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      return try {
        val source = ImageDecoder.createSource(contentResolver, uri)
        ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          val w = info.size.width
          val h = info.size.height
          val longest = maxOf(w, h)
          if (longest > MAX_IMAGE_DIM) {
            val scale = MAX_IMAGE_DIM.toFloat() / longest.toFloat()
            decoder.setTargetSize(
              maxOf(1, (w * scale).toInt()),
              maxOf(1, (h * scale).toInt())
            )
          }
        }
      } catch (_: Throwable) {
        decodeScaledBitmapLegacy(uri)
      }
    }
    return decodeScaledBitmapLegacy(uri)
  }

  private fun decodeScaledBitmapLegacy(uri: Uri): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    contentResolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }
    val srcW = bounds.outWidth
    val srcH = bounds.outHeight
    if (srcW <= 0 || srcH <= 0) return null

    var sample = 1
    var longest = maxOf(srcW, srcH)
    while (longest / 2 >= MAX_IMAGE_DIM) {
      sample *= 2
      longest /= 2
    }

    val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
    val decoded = contentResolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: return null

    val maxSide = maxOf(decoded.width, decoded.height)
    if (maxSide <= MAX_IMAGE_DIM) return decoded

    val scale = MAX_IMAGE_DIM.toFloat() / maxSide.toFloat()
    val targetW = maxOf(1, (decoded.width * scale).toInt())
    val targetH = maxOf(1, (decoded.height * scale).toInt())
    val scaled = Bitmap.createScaledBitmap(decoded, targetW, targetH, true)
    if (scaled != decoded) {
      decoded.recycle()
    }
    return scaled
  }

  private fun queryDisplayName(uri: Uri): String? {
    return try {
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) cursor.getString(idx) else null
        } else {
          null
        }
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun enqueueAction(actionObj: JSONObject) {
    synchronized(fileLock) {
      try {
        val target = File(filesDir, PENDING_FILE_NAME)
        val arr = if (target.exists()) {
          try {
            JSONArray(target.readText(Charsets.UTF_8))
          } catch (_: Throwable) {
            JSONArray()
          }
        } else {
          JSONArray()
        }

        // Keep queue bounded in case app was never opened
        while (arr.length() >= 10) {
          arr.remove(0)
        }
        arr.put(actionObj)

        val tmp = File(filesDir, "$PENDING_FILE_NAME.tmp")
        tmp.writeText(arr.toString(), Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
          target.writeText(arr.toString(), Charsets.UTF_8)
          tmp.delete()
        }
      } catch (_: Throwable) {
        // Ignore storage write errors
      }
    }
  }
}
