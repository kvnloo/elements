package expo.modules.z0haptics

import android.content.Context
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
import android.view.View
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Hardware-calibrated Android LRA haptic engine, ported from kvnloo/radial-atlas
 * `native/android/S25HapticEngine.kt` (3e9ba23) and tuned from live Galaxy S25 Ultra telemetry:
 *
 * - The S25 Ultra HAL (`sec-vibrator-aidl`) supports COMPOSE_EFFECTS across all 8 LRA primitives
 *   (CLICK, TICK, LOW_TICK, THUD, SPIN, QUICK_RISE, SLOW_RISE, QUICK_FALL; max 10 per composition;
 *   float scale 0..1) + 256-level AMPLITUDE_CONTROL.
 * - API 34+ HapticFeedbackConstants let One UI pick its platform-tuned tables and respect the
 *   system touch-feedback intensity setting.
 *
 * Priority preemption lives in `z0Haptics.ts` so the policy is testable without a device; this
 * class only plays one descriptor `{kind, androidConstant, composition[], intensity}`.
 */
class S25HapticEngine(
    context: Context,
    hostView: View? = null,
) {
    private val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }

    private val viewRef = WeakReference(hostView)

    private val touchAttrs: VibrationAttributes? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            VibrationAttributes.Builder()
                .setUsage(VibrationAttributes.USAGE_TOUCH)
                .build()
        } else {
            null
        }

    private val supportedPrimitives: Map<String, Int> by lazy {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@lazy emptyMap()
        val vib = vibrator ?: return@lazy emptyMap()
        val candidates = buildMap {
            put("CLICK", VibrationEffect.Composition.PRIMITIVE_CLICK)
            put("TICK", VibrationEffect.Composition.PRIMITIVE_TICK)
            put("QUICK_RISE", VibrationEffect.Composition.PRIMITIVE_QUICK_RISE)
            put("SLOW_RISE", VibrationEffect.Composition.PRIMITIVE_SLOW_RISE)
            put("QUICK_FALL", VibrationEffect.Composition.PRIMITIVE_QUICK_FALL)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                put("LOW_TICK", VibrationEffect.Composition.PRIMITIVE_LOW_TICK)
                put("THUD", VibrationEffect.Composition.PRIMITIVE_THUD)
                put("SPIN", VibrationEffect.Composition.PRIMITIVE_SPIN)
            }
        }
        val keys = candidates.keys.toList()
        val ids = keys.map { candidates.getValue(it) }.toIntArray()
        val mask = vib.arePrimitivesSupported(*ids)
        buildMap {
            for (i in keys.indices) {
                if (mask.getOrNull(i) == true) put(keys[i], ids[i])
            }
        }
    }

    companion object {
        // S25 Ultra VibratorInfo reports compositionSizeMax = 10.
        private const val MAX_COMPOSITION_SIZE = 10
        // Only plain navigation taps fast-path to View.performHapticFeedback; every choreographed
        // kind stays on VibrationEffect.Composition so the feel never changes mid-drag.
        private val VIEW_FASTPATH_KINDS = setOf("touch")
    }

    /**
     * Play a structured tactile descriptor:
     * `{"kind":"press","androidConstant":<int>,"composition":[{"primitive":"THUD","scale":0.8,"delayMs":0}],"intensity":0.6}`
     */
    fun playJson(rawJson: String, hostView: View? = null) {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return
        val kind = obj.optString("kind", "touch")
        val androidConst = obj.optInt("androidConstant", HapticFeedbackConstants.CLOCK_TICK)
        val compArr = obj.optJSONArray("composition")
        val activeView = hostView ?: viewRef.get()

        if (kind in VIEW_FASTPATH_KINDS && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            if (activeView != null && activeView.isAttachedToWindow && isAllowedConstant(androidConst)) {
                activeView.post { if (activeView.isAttachedToWindow) activeView.performHapticFeedback(androidConst) }
                return
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && compArr != null && compArr.length() > 0 && supportedPrimitives.isNotEmpty()) {
            val builder = VibrationEffect.startComposition()
            var added = 0
            val count = minOf(compArr.length(), MAX_COMPOSITION_SIZE)
            for (i in 0 until count) {
                val step = compArr.optJSONObject(i) ?: continue
                val primId = resolvePrimitive(step.optString("primitive", "")) ?: continue
                val scale = step.optDouble("scale", 0.5).toFloat().coerceIn(0.05f, 1.0f)
                val delayMs = step.optInt("delayMs", 0).coerceIn(0, 1000)
                builder.addPrimitive(primId, scale, delayMs)
                added++
            }
            if (added > 0) {
                vibrateEffect(builder.compose())
                return
            }
        }

        if (activeView != null && activeView.isAttachedToWindow && isAllowedConstant(androidConst)) {
            activeView.post { if (activeView.isAttachedToWindow) activeView.performHapticFeedback(androidConst) }
            return
        }
        val vib = vibrator ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intensity = obj.optDouble("intensity", 0.6).coerceIn(0.1, 1.0)
            val amp = if (vib.hasAmplitudeControl()) (intensity * 255).toInt().coerceIn(20, 255) else VibrationEffect.DEFAULT_AMPLITUDE
            vibrateEffect(VibrationEffect.createOneShot(14L, amp))
        }
    }

    private fun resolvePrimitive(name: String): Int? =
        supportedPrimitives[name]
            ?: when (name) {
                "LOW_TICK" -> supportedPrimitives["TICK"] ?: supportedPrimitives["CLICK"]
                "THUD" -> supportedPrimitives["CLICK"]
                "QUICK_RISE", "SLOW_RISE", "QUICK_FALL", "SPIN" -> supportedPrimitives["TICK"] ?: supportedPrimitives["CLICK"]
                else -> supportedPrimitives["CLICK"]
            }

    private fun vibrateEffect(effect: VibrationEffect) {
        val vib = vibrator ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val attrs = touchAttrs
            if (attrs != null) {
                vib.vibrate(effect, attrs)
                return
            }
        }
        @Suppress("DEPRECATION")
        vib.vibrate(effect)
    }

    private fun isAllowedConstant(constant: Int): Boolean = when (constant) {
        HapticFeedbackConstants.CLOCK_TICK,
        HapticFeedbackConstants.CONTEXT_CLICK,
        HapticFeedbackConstants.CONFIRM,
        HapticFeedbackConstants.REJECT,
        HapticFeedbackConstants.GESTURE_START,
        HapticFeedbackConstants.GESTURE_END -> true
        else -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && constant in listOf(
            HapticFeedbackConstants.TOGGLE_ON,
            HapticFeedbackConstants.TOGGLE_OFF,
            HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE,
            HapticFeedbackConstants.GESTURE_THRESHOLD_DEACTIVATE,
            HapticFeedbackConstants.DRAG_START,
            HapticFeedbackConstants.SEGMENT_TICK,
            HapticFeedbackConstants.SEGMENT_FREQUENT_TICK,
        )
    }

    /** Live hardware diagnostics for Settings. */
    fun capabilitiesJson(): String = JSONObject().apply {
        put("sdk", Build.VERSION.SDK_INT)
        put("hasAmplitudeControl", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && vibrator?.hasAmplitudeControl() == true)
        put("maxCompositionSize", MAX_COMPOSITION_SIZE)
        put("primitives", JSONArray(supportedPrimitives.keys.toList()))
    }.toString()
}
