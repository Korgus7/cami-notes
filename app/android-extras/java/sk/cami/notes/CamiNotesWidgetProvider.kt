package sk.cami.notes

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

class CamiNotesWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    for (widgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, widgetId)
    }
  }

  companion object {
    private const val REQ_NEW_NOTE = 1001
    private const val REQ_NEW_VOICE = 1002

    private fun updateWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      widgetId: Int
    ) {
      val views = RemoteViews(context.packageName, R.layout.widget_caminotes)

      val newNoteIntent = Intent(context, MainActivity::class.java).apply {
        action = MainActivity.ACTION_NEW_NOTE
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        )
      }
      val newNotePending = PendingIntent.getActivity(
        context,
        REQ_NEW_NOTE,
        newNoteIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      views.setOnClickPendingIntent(R.id.widget_btn_new_note, newNotePending)

      val newVoiceIntent = Intent(context, MainActivity::class.java).apply {
        action = MainActivity.ACTION_NEW_VOICE_NOTE
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        )
      }
      val newVoicePending = PendingIntent.getActivity(
        context,
        REQ_NEW_VOICE,
        newVoiceIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      views.setOnClickPendingIntent(R.id.widget_btn_voice_note, newVoicePending)

      appWidgetManager.updateAppWidget(widgetId, views)
    }
  }
}
