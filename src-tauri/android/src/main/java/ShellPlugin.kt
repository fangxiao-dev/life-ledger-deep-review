// SPDX-License-Identifier: Apache-2.0 OR MIT
package app.zubinli.lifeledger.shell

import android.app.Activity
import android.app.NotificationManager
import android.content.ClipboardManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.media.AudioManager
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import kotlin.math.abs

@InvokeArg
class HapticArgs {
    var type: String = ""
}

@InvokeArg
class SystemBarsArgs {
    var dark: Boolean = false
}

// The native side of the page shell: haptics, ringer mode, safe-area insets and the look of the system bars' icons.
// No permission is needed.
@TauriPlugin
class ShellPlugin(activity: Activity) : Plugin(activity) {
    // The system can still replace the Activity (new wallpaper colours on Android 12 to 14 are not verified). The
    // plugin object stays, so everything goes through the Activity that is on screen now.
    private var current: Activity = activity
    private var pushed: String? = null
    // The page's theme, once it has said it. It may differ from the system's, which is all the window knows.
    private var darkPage: Boolean? = null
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
            fitPage(10)
        }
        // After whatever else reacts to the change, such as a system theme switch.
        current.window.decorView.post { paintBars() }
        // Insets are handed on in CSS pixels, which a display size change redefines.
        ViewCompat.requestApplyInsets(current.window.decorView)
    }

    // A display size change leaves the WebView's size in device pixels as it was, and Chromium works out the page's
    // size in CSS pixels only when that changes (ui/android/view_android.cc, ViewAndroid::OnSizeChanged: px / scale,
    // nothing when the px are the same). The new scale reaches it on its own time, and no layout runs while the window
    // is hidden. So: once the view is being drawn, ask the page; when it knows the new ratio and its size still does
    // not match the view's, resize the view. Ask again until it fits, a limited number of times.
    private fun fitPage(tries: Int) {
        val web = webView() ?: return
        if (tries <= 0) return
        onNextDraw(web) {
            web.postDelayed({
                web.evaluateJavascript("[innerWidth, innerHeight, devicePixelRatio]") { result ->
                    val page = runCatching { JSONArray(result) }.getOrNull()
                    val density = current.resources.displayMetrics.density
                    if (page == null || abs(page.getDouble(2) - density) > 0.01) {
                        fitPage(tries - 1)
                    } else if (abs(page.getDouble(0) - web.width / density) > 2 ||
                        abs(page.getDouble(1) - web.height / density) > 2
                    ) {
                        resize(web) { fitPage(tries - 1) }
                    }
                }
            }, 200)
            true
        }
    }

    // One layout pass a pixel shorter, which is never drawn. The WebView's own margin: the content's padding is the
    // keyboard's.
    private fun resize(web: WebView, done: () -> Unit) {
        val params = web.layoutParams as? ViewGroup.MarginLayoutParams ?: return
        params.bottomMargin += 1
        web.layoutParams = params
        onNextDraw(web) {
            params.bottomMargin -= 1
            web.layoutParams = params
            done()
            false
        }
    }

    // Runs once, when the view is next about to be drawn: its window is visible and laid out. False drops the frame.
    private fun onNextDraw(view: View, run: () -> Boolean) {
        view.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                view.viewTreeObserver.removeOnPreDrawListener(this)
                return run()
            }
        })
        view.invalidate()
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
        // Its display size may differ from the last one seen. A new WebView fits already; check once it draws.
        densityDpi = activity.resources.configuration.densityDpi
        onNextDraw(activity.window.decorView) {
            fitPage(10)
            true
        }
        // Tauri's app plugin put its Back callback on the first Activity only, so it went away with that one.
        activity.onBackPressedDispatcher.addCallback(activity, backTo(activity))
    }

    // Dark icons on a light page, light icons on a dark one.
    private fun paintBars() {
        val dark = darkPage ?: return
        // API 26 to 28 only: enableEdgeToEdge paints the navigation bar there with a scrim picked by the system's
        // theme, so icons that follow the page could sit on their own colour. These are androidx.activity 1.10.1's
        // two scrims (EdgeToEdge.kt, DefaultDarkScrim and DefaultLightScrim). Elsewhere nothing is painted:
        // from 29 the bar is see-through, on 24 and 25 it is always the dark scrim with light icons, and the status
        // bar is transparent on all of them. Not tried on such a device.
        if (Build.VERSION.SDK_INT in Build.VERSION_CODES.O..Build.VERSION_CODES.P) {
            @Suppress("DEPRECATION")
            current.window.navigationBarColor =
                if (dark) Color.argb(0x80, 0x1b, 0x1b, 0x1b) else Color.argb(0xe6, 0xff, 0xff, 0xff)
        }
        WindowCompat.getInsetsController(current.window, current.window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    private fun bind(activity: Activity) {
        pushed = null
        paintBars()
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

    @Command
    fun systemBars(invoke: Invoke) {
        val dark = invoke.parseArgs(SystemBarsArgs::class.java).dark
        current.runOnUiThread {
            darkPage = dark
            paintBars()
            invoke.resolve(JSObject())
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

    // Read only when the page asks (the "Paste" the user tapped): never ahead, never watched, never logged. No
    // permission: Android 9 lets any app read; from Android 10 only the focused app gets the text (others get none);
    // from Android 12 the system tells the user when it came from another app; Android 13's "sensitive" mark only hides
    // the system's own preview. Plain text only: a picture or a link to a file is not opened. Cut short: an amount needs
    // a dozen characters, and the rest of a long clipboard is none of the page's business.
    @Command
    fun clipboardText(invoke: Invoke) {
        current.runOnUiThread {
            val text = try {
                val clipboard = current.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                // Asking what kind it is does not count as a read.
                if (clipboard.primaryClipDescription?.hasMimeType("text/*") != true) null
                else clipboard.primaryClip?.getItemAt(0)?.text?.toString()
            } catch (ex: Exception) {
                null
            }
            invoke.resolve(JSObject().put("text", text.orEmpty().trim().take(64)))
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
