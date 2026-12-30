// SPDX-License-Identifier: Apache-2.0 OR MIT
package app.zubinli.lifeledger.shell

import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class HapticArgs {
    var type: String = ""
}

// The native side of the page shell: haptics, ringer mode and safe-area insets. No permission is needed.
@TauriPlugin
class ShellPlugin(private val activity: Activity) : Plugin(activity) {
    private var webView: WebView? = null
    private var pushed: String? = null

    override fun load(webView: WebView) {
        this.webView = webView
        webView.post {
            @Suppress("DEPRECATION") // still what makes the system report the keyboard as an inset
            activity.window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            val decor = activity.window.decorView
            ViewCompat.setOnApplyWindowInsetsListener(decor) { view, insets ->
                // The app draws edge to edge, so the keyboard would cover the page. Shrink the WebView's parent
                // instead, and hand the keyboard inset on as zero so that a newer WebView does not make room twice.
                activity.findViewById<View>(android.R.id.content)?.setPadding(0, 0, 0, keyboardHeight(insets))
                push(values(insets))
                val handled = WindowInsetsCompat.Builder(insets)
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .build()
                ViewCompat.onApplyWindowInsets(view, handled)
            }
            ViewCompat.requestApplyInsets(decor)
        }
    }

    private fun keyboardHeight(insets: WindowInsetsCompat): Int =
        if (insets.isVisible(WindowInsetsCompat.Type.ime())) insets.getInsets(WindowInsetsCompat.Type.ime()).bottom else 0

    // CSS pixels. With the keyboard up the page ends above it, so nothing is left to avoid at the bottom.
    private fun values(insets: WindowInsetsCompat): JSObject {
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = keyboardHeight(insets)
        val density = activity.resources.displayMetrics.density.toDouble()
        val result = JSObject()
        result.put("top", bars.top / density)
        result.put("right", bars.right / density)
        result.put("bottom", if (keyboard > 0) 0.0 else bars.bottom / density)
        result.put("left", bars.left / density)
        result.put("keyboard", keyboard / density)
        return result
    }

    // A push before the page listens is lost; the page asks with `insets` when it starts.
    private fun push(values: JSObject) {
        val json = values.toString()
        if (json == pushed) return
        pushed = json
        webView?.evaluateJavascript("window.dispatchEvent(new CustomEvent('life-ledger-insets',{detail:$json}))", null)
    }

    @Command
    fun insets(invoke: Invoke) {
        activity.runOnUiThread {
            val current = ViewCompat.getRootWindowInsets(activity.window.decorView)
            if (current == null) invoke.reject("insets-unavailable") else invoke.resolve(values(current))
        }
    }

    // A type this Android version does not have is skipped.
    @Command
    fun haptic(invoke: Invoke) {
        val constant: Int? = when (invoke.parseArgs(HapticArgs::class.java).type) {
            "CONTEXT_CLICK" -> HapticFeedbackConstants.CONTEXT_CLICK
            "CLOCK_TICK" -> HapticFeedbackConstants.CLOCK_TICK
            "KEYBOARD_TAP" -> HapticFeedbackConstants.KEYBOARD_TAP
            "TEXT_HANDLE_MOVE" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) HapticFeedbackConstants.TEXT_HANDLE_MOVE else null
            "CONFIRM" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else null
            "REJECT" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else null
            "GESTURE_THRESHOLD_ACTIVATE" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
                    HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
                else null
            else -> null
        }
        activity.runOnUiThread {
            if (constant != null) webView?.performHapticFeedback(constant)
            invoke.resolve(JSObject())
        }
    }

    // Both reads are open to every app; changing either would need a permission.
    @Command
    fun ringerMode(invoke: Invoke) {
        val mode = try {
            val notifications = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val audio = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            when (notifications.currentInterruptionFilter) {
                NotificationManager.INTERRUPTION_FILTER_UNKNOWN -> "unknown"
                NotificationManager.INTERRUPTION_FILTER_ALL -> when (audio.ringerMode) {
                    AudioManager.RINGER_MODE_NORMAL -> "normal"
                    AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
                    AudioManager.RINGER_MODE_SILENT -> "silent"
                    else -> "unknown"
                }
                else -> "dnd"
            }
        } catch (ex: Exception) {
            "unknown"
        }
        invoke.resolve(JSObject().put("mode", mode))
    }
}
