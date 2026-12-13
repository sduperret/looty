package io.github.untypequicode.looty.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Rafraîchit le widget toutes les 30 minutes (seulement tant qu'un widget est posé sur l'écran d'accueil). */
class WidgetWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        Widgets.updateAll(applicationContext)
        return Result.success()
    }

    companion object {
        private val receivers = listOf(LootyWidgetReceiver::class.java, AgendaWidgetReceiver::class.java, TodayWidgetReceiver::class.java, ShortcutsWidgetReceiver::class.java)

        fun hasWidgets(ctx: Context): Boolean {
            val m = AppWidgetManager.getInstance(ctx)
            return receivers.any { m.getAppWidgetIds(ComponentName(ctx, it)).isNotEmpty() }
        }

        /** Programme la mise à jour périodique si un widget existe, la retire sinon (ajout / retrait d'un widget, démarrage). */
        fun sync(ctx: Context) {
            val wm = WorkManager.getInstance(ctx)
            if (!hasWidgets(ctx)) { wm.cancelUniqueWork("looty-widget"); return }
            val req = PeriodicWorkRequestBuilder<WidgetWorker>(30, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
                .build()
            // UPDATE : reprend aussi les contraintes si une ancienne version avait programmé sans elles.
            wm.enqueueUniquePeriodicWork("looty-widget", ExistingPeriodicWorkPolicy.UPDATE, req)
        }
    }
}
