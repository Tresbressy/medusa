package dev.medusa.remote;

import android.animation.ValueAnimator;
import android.app.NativeActivity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.View;

/** NativeActivity plus deep links (medusa://pair?...) for cold and warm starts, and the system "remove animations" switch. */
public class MedusaActivity extends NativeActivity {
    static {
        System.loadLibrary("medusa_remote"); // same .so NativeActivity loads, so the JNI symbols below resolve
    }

    private static native void onLink(String uri);

    private static native void onMotion(boolean enabled);

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved == null) deliver(getIntent()); // a recreated activity must not replay the old link
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        deliver(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        onMotion(ValueAnimator.areAnimatorsEnabled());
    }

    /** Called from Rust (src/android.rs) on egui's thread: 0 tap, 1 select, 2 confirm, 3 reject. */
    public void haptic(final int kind) {
        runOnUiThread(() -> {
            View view = getWindow().getDecorView();
            int effect;
            if (kind == 2) {
                effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
            } else if (kind == 3) {
                effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
            } else if (kind == 1) {
                effect = Build.VERSION.SDK_INT >= 27 ? HapticFeedbackConstants.KEYBOARD_RELEASE : HapticFeedbackConstants.VIRTUAL_KEY;
            } else {
                effect = HapticFeedbackConstants.VIRTUAL_KEY;
            }
            view.performHapticFeedback(effect); // follows the system "touch feedback" setting
        });
    }

    private static void deliver(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; // reopened from recents
        String uri = intent.getDataString();
        if (uri != null) onLink(uri);
    }
}
