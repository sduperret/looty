package io.github.untypequicode.looty

import android.app.Application

class LootyApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // Hors du fil principal : programmations WorkManager et canaux ne retardent pas l'ouverture.
        Thread({
            io.github.untypequicode.looty.push.Notifier.ensureChannels(this)
            io.github.untypequicode.looty.push.Push.restore(this)
            io.github.untypequicode.looty.widget.WidgetWorker.sync(this)
            io.github.untypequicode.looty.update.UpdateWorker.schedule(this)
        }, "looty-init").apply { priority = Thread.MIN_PRIORITY }.start()
    }
}
