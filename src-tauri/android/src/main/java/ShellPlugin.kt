// SPDX-License-Identifier: Apache-2.0 OR MIT
package app.zubinli.lifeledger.shell

import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.res.Configuration
import android.media.AudioManager
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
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
class ShellPlugin(activity: Activity) : Plugin(activity) {
    // The system can still replace the Activity (new wallpaper colours on Android 12 to 14 are not verified). The
    // plugin object stays, so everything goes through the Activity that is on screen now.
    private var current: Activity = activity
    private var pushed: String? = null
    private var densityDpi = activity.resources.configuration.densityDpi

    override fun load(webView: WebView) {
        webView.post {
            followFontScale(webView, current.resources.configuration.fontScale)
            bind(current)
        }
    }

    // The Activity handles configuration changes itself (scripts/android-manifest.mjs), so the WebView is not rebuilt.
    override fun onConfigurationChanged(newConfig: Configuration) {
        webView()?.let { followFontScale(it, newConfig.fontScale) }
        if (newConfig.densityDpi != densityDpi) {
            densityDpi = newConfig.densityDpi
            resizeOnce()
        }
        // Insets are handed on in CSS pixels, which a display size change redefines.
        ViewCompat.requestApplyInsets(current.window.decorView)
    }

    // A display size change leaves the WebView's size in device pixels as it was, and the page's size in CSS pixels
    // stayed the old one, too big for the screen, until something resized the view. So resize it by a pixel and back.
    private fun resizeOnce() {
        val content = current.findViewById<View>(android.R.id.content) ?: return
        val bottom = content.paddingBottom
        content.setPadding(0, 0, 0, bottom + 1)
        content.postDelayed({ content.setPadding(0, 0, 0, bottom) }, 100)
    }

    // What a new WebView does on its own (Chromium's AwSettings: (int) (fontScale * 100)), but it does not follow a
    // later change by itself. The same rule at start and on a change, so both look alike.
    private fun followFontScale(web: WebView, fontScale: Float) {
        web.settings.textZoom = (fontScale * 100).toInt()
    }

    override fun onResume(activity: AppCompatActivity) {
        if (activity === current) return
        current = activity
        bind(activity)
        // Tauri's app plugin put its Back callback on the first Activity only, so it went away with that one.
        activity.onBackPressedDispatcher.addCallback(activity, backTo(activity))
    }

    private fun bind(activity: Activity) {
        pushed = null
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

    // What the app plugin does for Back, through the page: its hook is there exactly while it listens.
    private fun backTo(activity: AppCompatActivity) = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            val callback = this
            val leave = {
                callback.isEnabled = false
                activity.onBackPressedDispatcher.onBackPressed()
                callback.isEnabled = true
            }
            val web = webView()
            if (web == null) {
                leave()
            } else {
                web.evaluateJavascript("typeof window.lifeLedgerBack === 'function' && (window.lifeLedgerBack(), true)") {
                    if (it != "true") leave()
                }
            }
        }
    }

    private fun webView(view: View = current.window.decorView): WebView? =
        view as? WebView ?: (view as? ViewGroup)?.let { group ->
            (0 until group.childCount).firstNotNullOfOrNull { webView(group.getChildAt(it)) }
        }

    private fun keyboardHeight(insets: WindowInsetsCompat): Int =
        if (insets.isVisible(WindowInsetsCompat.Type.ime())) insets.getInsets(WindowInsetsCompat.Type.ime()).bottom else 0

    // CSS pixels. With the keyboard up the page ends above it, so nothing is left to avoid at the bottom.
    private fun values(insets: WindowInsetsCompat): JSObject {
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = keyboardHeight(insets)
        val density = current.resources.displayMetrics.density.toDouble()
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
        val web = webView() ?: return
        pushed = json
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('life-ledger-insets',{detail:$json}))", null)
    }

    @Command
    fun insets(invoke: Invoke) {
        current.runOnUiThread {
            val root = ViewCompat.getRootWindowInsets(current.window.decorView)
            if (root == null) invoke.reject("insets-unavailable") else invoke.resolve(values(root))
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
        current.runOnUiThread {
            if (constant != null) webView()?.performHapticFeedback(constant)
            invoke.resolve(JSObject())
        }
    }

    // Both reads are open to every app; changing either would need a permission.
    @Command
    fun ringerMode(invoke: Invoke) {
        val mode = try {
            val notifications = current.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val audio = current.getSystemService(Context.AUDIO_SERVICE) as AudioManager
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
