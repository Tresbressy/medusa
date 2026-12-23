package dev.medusa.remote;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.NativeActivity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Insets;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.net.Uri;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Size;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.Surface;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * NativeActivity plus deep links (medusa://pair?...) for cold and warm starts, the system "remove animations" switch,
 * haptics, the in-app QR scanner's camera (Camera2, back camera, YUV frames handed to Rust in src/scanner.rs), the
 * soft keyboard's text field (src/ime.rs), the back gesture's edge, and Back at the root.
 */
public class MedusaActivity extends NativeActivity {
    static {
        System.loadLibrary("medusa_remote"); // same .so NativeActivity loads, so the JNI symbols below resolve
    }

    private static native void onRemoteSecret(String value);
    private static final String REMOTE_KEY = "medusa.remote.v2";

    // Android Keystore holds the non-exportable key. Only authenticated ciphertext goes to preferences.
    public void remoteSecret(byte[] value) {
        android.content.SharedPreferences vault = getSharedPreferences(REMOTE_KEY, MODE_PRIVATE);
        try {
            java.security.KeyStore store = java.security.KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (value != null && value.length == 0) {
                vault.edit().clear().commit();
                store.deleteEntry(REMOTE_KEY);
                return;
            }
            if (value == null && !vault.contains("sealed")) return;
            if (!store.containsAlias(REMOTE_KEY)) {
                if (value == null) return;
                javax.crypto.KeyGenerator generator = javax.crypto.KeyGenerator.getInstance("AES", "AndroidKeyStore");
                generator.init(new android.security.keystore.KeyGenParameterSpec.Builder(REMOTE_KEY,
                    android.security.keystore.KeyProperties.PURPOSE_ENCRYPT | android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
                generator.generateKey();
            }
            java.security.Key key = store.getKey(REMOTE_KEY, null);
            javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            java.util.Base64.Encoder encoder = java.util.Base64.getEncoder();
            if (value != null) {
                cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, key);
                if (vault.edit().putString("iv", encoder.encodeToString(cipher.getIV()))
                        .putString("sealed", encoder.encodeToString(cipher.doFinal(value))).commit()) onRemoteSecret("saved");
                else vault.edit().clear().commit();
            } else {
                java.util.Base64.Decoder decoder = java.util.Base64.getDecoder();
                cipher.init(javax.crypto.Cipher.DECRYPT_MODE, key, new javax.crypto.spec.GCMParameterSpec(128,
                    decoder.decode(vault.getString("iv", ""))));
                onRemoteSecret(new String(cipher.doFinal(decoder.decode(vault.getString("sealed", ""))),
                    java.nio.charset.StandardCharsets.UTF_8));
            }
        } catch (Exception unavailable) {
            vault.edit().clear().commit();
        }
    }

    private static native void onDiagnostics(int value);
    private static volatile java.net.HttpURLConnection sending;
    private static volatile boolean optedIn;
    private static boolean installed;

    // Store a fixed category only. Never serialize the exception or the activity.
    public void initDiagnostics(byte[] raw) {
        String dsn = new String(raw, java.nio.charset.StandardCharsets.UTF_8);
        if (!dsn.matches("https://[a-f0-9]{32}@[a-z0-9.-]+\\.ingest(\\.[a-z]+)?\\.sentry\\.io/[0-9]+")) return;
        android.content.SharedPreferences prefs = getSharedPreferences("diagnostics", MODE_PRIVATE);
        optedIn = prefs.getBoolean("enabled", false);
        onDiagnostics(optedIn ? 1 : 0);
        if (!installed) {
            installed = true;
            Thread.UncaughtExceptionHandler prior = Thread.getDefaultUncaughtExceptionHandler();
            if (prior != null) Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
                try { markCrash(prefs, "java-exception"); }
                finally { prior.uncaughtException(thread, error); }
            });
        }
        String pending = prefs.getString("pending", "");
        prefs.edit().remove("pending").commit();
        if (optedIn && ("java-exception".equals(pending) || "rust-panic".equals(pending))) {
            new Thread(() -> sendCrash(dsn, pending), "diagnostics").start();
        }
    }

    private static void markCrash(android.content.SharedPreferences prefs, String kind) {
        if (optedIn) prefs.edit().putString("pending", kind).commit();
    }

    public void recordPanic() {
        markCrash(getSharedPreferences("diagnostics", MODE_PRIVATE), "rust-panic");
    }

    public void setDiagnostics(int value) {
        boolean enable = value == 1;
        optedIn = false;
        java.net.HttpURLConnection current = sending;
        if (current != null) current.disconnect();
        optedIn = getSharedPreferences("diagnostics", MODE_PRIVATE).edit()
            .remove("pending").putBoolean("enabled", enable).commit() && enable;
        onDiagnostics(optedIn ? 1 : 0);
    }

    private void sendCrash(String dsn, String kind) {
        java.net.HttpURLConnection connection = null;
        try {
            java.net.URL url = new java.net.URL(dsn);
            String id = java.util.UUID.randomUUID().toString().replace("-", "");
            String release = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            org.json.JSONObject header = new org.json.JSONObject().put("event_id", id).put("dsn", dsn);
            org.json.JSONObject event = new org.json.JSONObject().put("event_id", id).put("platform", "java")
                .put("level", "error").put("message", kind).put("release", "medusa-android@" + release)
                .put("tags", new org.json.JSONObject().put("android_api", android.os.Build.VERSION.SDK_INT));
            byte[] body = (header + "\n{\"type\":\"event\"}\n" + event + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            connection = (java.net.HttpURLConnection) new java.net.URL("https://" + url.getHost()
                + "/api" + url.getPath() + "/envelope/").openConnection();
            sending = connection;
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(4000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/x-sentry-envelope");
            if (!optedIn) return;
            try (java.io.OutputStream stream = connection.getOutputStream()) {
                if (optedIn) stream.write(body);
            }
            connection.getResponseCode();
        } catch (Exception ignored) {
            // Offline reports are dropped.
        } finally {
            if (connection != null) connection.disconnect();
            sending = null;
        }
    }

    private static native void onLink(String uri);

    private static native void onMotion(boolean enabled);

    /** One frame's YUV_420_888 planes (direct buffers, valid only during the call), strides, size, sensor rotation. */
    private static native void onFrame(ByteBuffer y, int yRowStride, ByteBuffer u, ByteBuffer v, int uvRowStride,
            int uvPixelStride, int width, int height, int rotation);

    /** The camera's state: one of the CAM_ values, the same numbers as scanner::CamState in Rust. */
    private static native void onCamera(int state);

    /** The keyboard changed field `gen`'s text or selection (UTF-16 offsets); `version` counts those changes. */
    private static native void onImeState(int gen, int version, String text, int selStart, int selEnd);

    /** The keyboard's action key for field `gen`: IME_SEND or IME_DONE. */
    private static native void onImeAction(int gen, int action);

    /** The system gesture insets in pixels; the left one is the back gesture's strip. */
    private static native void onGestureInsets(int left, int right);

    /** A file picked with + : its name and bytes, or `error` (then `data` is null) saying why it can't be sent. */
    private static native void onPicked(String name, byte[] data, String error);

    /** A finished voice recording (16 kHz mono 16-bit), or `error` (then `pcm` is null) saying why there is none. */
    private static native void onHeard(byte[] pcm, String error);
    /** How loud the last 100 ms of the recording was (0 to 1), for the mic's glow. */
    private static native void onLevel(float level);
    /** The speech model is copied out of the APK and ready at {@code path} (src/voice.rs). */
    private static native void onVoiceModel(String path);

    private static final int IME_SEND = 1, IME_DONE = 2;
    private static final int PICK = 41, MAX_FILE = 10 * 1024 * 1024;

    private static final int CAM_OFF = 0, CAM_STARTING = 1, CAM_RUNNING = 2, CAM_DENIED = 3, CAM_DENIED_FOREVER = 4,
            CAM_NONE = 5, CAM_FAILED = 6;
    private static final int REQUEST_CAMERA = 47, REQUEST_MIC = 48;
    private static final int RATE = 16000, MAX_RECORDING = 60 * RATE * 2; // one minute of 16-bit samples

    // Voice typing: the recording in progress, if any. Started and stopped on the UI thread; read on its own thread.
    private volatile boolean recording;

    // Camera state, touched only on the UI thread. Camera callbacks run on cameraThread and hop over with
    // runOnUiThread; a callback from an older open (cameraGen moved on) closes what it was given and stops.
    // The camera thread lives until the activity is destroyed and every open still in flight has answered
    // (`opening`), so a late onOpened always has a thread to run on and closes the device it was handed.
    private boolean cameraWanted, resumed, asking;
    private volatile int cameraGen; // written on the UI thread only; also read on the camera thread
    private volatile boolean destroyed;
    private final AtomicInteger opening = new AtomicInteger();
    private volatile HandlerThread quitLater; // the camera thread, once onDestroy has let go of it
    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private ImageReader reader;
    private CameraDevice device;
    private CameraCaptureSession session;
    private Integer focusMode;

    // The keyboard's text field, UI thread only. See src/ime.rs: NativeActivity's own view has no InputConnection,
    // so the keyboard could only send bare keys (no voice typing, no held or word-wise Backspace). This EditText is
    // a real editor for the keyboard to talk to. It is never seen: NativeActivity's surface belongs to Rust, which
    // draws the field and mirrors this one's text and selection. While no field is open it cannot take the focus;
    // its host takes it instead, so clearing it never hands the focus straight back to it.
    private FrameLayout imeHost;
    private ImeEdit ime;
    private int imeGen, imeVersion;
    private boolean imeQuiet, imeFlushPending;
    private int gestureLeft = -1, gestureRight = -1;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setUpIme();
        new Thread(this::copyVoiceModel, "voice-model").start();
        final View decor = getWindow().getDecorView();
        decor.getViewTreeObserver().addOnGlobalLayoutListener(this::reportGestureInsets);
        if (saved == null) deliver(getIntent()); // a recreated activity must not replay the old link
    }

    /** whisper.cpp reads the model from a file, so the APK's copy (assets/voice.bin) goes to app storage once.
     *  A build without it (cargo without --features voice) has no asset: voice typing then goes to the PC. */
    private void copyVoiceModel() {
        java.io.File file = new java.io.File(getFilesDir(), "voice.bin");
        long installed;
        try {
            installed = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
        } catch (PackageManager.NameNotFoundException never) {
            installed = Long.MAX_VALUE;
        }
        if (file.lastModified() >= installed) { // copied since this version was installed
            onVoiceModel(file.getPath());
            return;
        }
        java.io.File tmp = new java.io.File(getFilesDir(), "voice.bin.part");
        try (java.io.InputStream in = getAssets().open("voice.bin");
             java.io.OutputStream out = new java.io.FileOutputStream(tmp)) {
            byte[] buf = new byte[1 << 20];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        } catch (java.io.IOException noModel) {
            tmp.delete();
            return;
        }
        if (tmp.renameTo(file)) onVoiceModel(file.getPath());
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
        resumed = true;
        // the scanner is still open: pick the camera up again (the user may also have just allowed it in settings)
        if (cameraWanted && !asking) {
            if (hasCamera()) openCamera();
            else onCamera(deniedState());
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) reportGestureInsets();
    }

    @Override
    protected void onPause() {
        resumed = false;
        closeCamera(); // never hold the camera in the background; onResume reopens it while the scanner is open
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        cameraWanted = false;
        closeCamera();
        destroyed = true;
        if (cameraThread != null) {
            // after the reader's close, which closeCamera queued. An open still in flight keeps the thread until it
            // answers (see openResolved): a quit thread would never deliver onOpened, and the device would stay open.
            quitLater = cameraThread;
            if (opening.get() == 0) cameraThread.quitSafely();
            cameraThread = null;
            cameraHandler = null;
        }
        super.onDestroy();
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

    /**
     * Called from Rust on Back with nothing left to go back to: the app goes to the background like any app's first
     * screen, and stays alive (finishing would end Rust's event loop, which cannot start again in this process).
     */
    public void toBackground() {
        runOnUiThread(() -> moveTaskToBack(true));
    }

    /**
     * Back reaches Rust as a key (src/lib.rs steps back one layer, and at the root calls toBackground), because
     * NativeActivity hands every key to Rust before the activity sees it. This app does not opt in to Android 13's
     * OnBackInvokedCallback (cargo-apk cannot set the manifest flag), so Android sends the plain key, and its system
     * back-to-home animation is not shown. Should a Back ever reach the activity itself, it must not finish it either.
     */
    @Override
    @SuppressWarnings("deprecation") // the legacy path is the one this app uses, see above
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    /** The back gesture's strip at each edge (Android 10+, 0 with button navigation), sent to Rust when it changes. */
    @SuppressWarnings("deprecation") // getSystemGestureInsets is the only form on API 29
    private void reportGestureInsets() {
        int left = 0, right = 0;
        if (Build.VERSION.SDK_INT >= 29) {
            WindowInsets wi = getWindow().getDecorView().getRootWindowInsets();
            if (wi == null) return;
            Insets g = Build.VERSION.SDK_INT >= 30 ? wi.getInsets(WindowInsets.Type.systemGestures()) : wi.getSystemGestureInsets();
            left = g.left;
            right = g.right;
        }
        if (left == gestureLeft && right == gestureRight) return;
        gestureLeft = left;
        gestureRight = right;
        onGestureInsets(left, right);
    }

    /** The never-drawn EditText the keyboard talks to, in a host that takes the focus whenever no field is open. */
    private void setUpIme() {
        imeHost = new FrameLayout(this);
        imeHost.setFocusable(true);
        imeHost.setFocusableInTouchMode(true);
        imeHost.setDescendantFocusability(ViewGroup.FOCUS_BEFORE_DESCENDANTS);
        imeHost.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        ime = new ImeEdit(this);
        ime.setFocusable(false);
        ime.setBackground(null);
        ime.setPadding(0, 0, 0, 0);
        ime.setAlpha(0f);
        ime.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        ime.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {}

            @Override
            public void afterTextChanged(Editable s) {
                imeChanged();
            }
        });
        ime.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_NULL) {
                // Enter as a key (from a keyboard that sends keys, see ImeEdit): on the composer it sends, unless
                // Shift is held; on a one-line field it is Done. TextView asks on the key's down and up.
                if (event == null) return false;
                boolean multi = (ime.getInputType() & InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0;
                boolean send = (ime.getImeOptions() & EditorInfo.IME_MASK_ACTION) == EditorInfo.IME_ACTION_SEND;
                if (multi && (!send || event.isShiftPressed())) return false; // a line break
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) imeAction(send ? IME_SEND : IME_DONE);
                return true;
            }
            imeAction(actionId == EditorInfo.IME_ACTION_SEND ? IME_SEND : IME_DONE);
            return true; // Rust decides: send, or put the keyboard away (never TextView's "next field")
        });
        imeHost.addView(ime, new FrameLayout.LayoutParams(1, 1));
        addContentView(imeHost, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** The EditText, with keys the keyboard sends handed straight to it. */
    private final class ImeEdit extends EditText {
        ImeEdit(Context c) {
            super(c);
        }

        @Override
        public InputConnection onCreateInputConnection(EditorInfo out) {
            InputConnection ic = super.onCreateInputConnection(out);
            // TextView turns the Enter key of a multi-line field into a line break; the composer's Enter is Send
            if ((out.imeOptions & EditorInfo.IME_MASK_ACTION) == EditorInfo.IME_ACTION_SEND) {
                out.imeOptions &= ~EditorInfo.IME_FLAG_NO_ENTER_ACTION;
            }
            if (ic == null) return null;
            return new InputConnectionWrapper(ic, true) {
                @Override
                public boolean sendKeyEvent(KeyEvent event) {
                    // Keys a keyboard sends (Backspace and its repeats while held, Enter) would go through the
                    // window's input queue, which NativeActivity hands to Rust before any view sees them. Give them
                    // to the field directly, as a normal app's field gets them.
                    return ImeEdit.this.dispatchKeyEvent(event);
                }
            };
        }

        @Override
        protected void onSelectionChanged(int selStart, int selEnd) {
            super.onSelectionChanged(selStart, selEnd);
            imeChanged();
        }
    }

    /** The keyboard changed the field: count it now (a change from Rust based on an older count is dropped), report soon. */
    private void imeChanged() {
        if (ime == null || imeQuiet || !ime.isFocused()) return;
        imeVersion++;
        if (!imeFlushPending) {
            imeFlushPending = true;
            ime.post(this::imeFlush); // one report for a burst (a word swiped away, a suggestion picked)
        }
    }

    private void imeFlush() {
        imeFlushPending = false;
        if (!ime.isFocused()) return;
        onImeState(imeGen, imeVersion, ime.getText().toString(), ime.getSelectionStart(), ime.getSelectionEnd());
    }

    private void imeAction(int action) {
        if (imeFlushPending) imeFlush(); // Rust gets the final text before the action
        onImeAction(imeGen, action);
    }

    private InputMethodManager imm() {
        return (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
    }

    private static String utf8(byte[] b) {
        return b == null ? "" : new String(b, StandardCharsets.UTF_8);
    }

    /** Sets the text and selection without counting it as the keyboard's change. */
    private void imeApply(String text, int start, int end) {
        imeQuiet = true;
        try {
            if (!ime.getText().toString().equals(text)) ime.setText(text);
            int n = ime.length();
            start = Math.max(0, Math.min(start, n));
            end = Math.max(0, Math.min(end, n));
            if (ime.getSelectionStart() != start || ime.getSelectionEnd() != end) ime.setSelection(start, end);
        } finally {
            imeQuiet = false;
        }
    }

    /** Puts the (unseen) field over the drawn one, so the keyboard's cursor-anchored popups point at it. */
    private void imeMoveTo(int x, int y, int w, int h) {
        int[] at = new int[2];
        imeHost.getLocationInWindow(at);
        int hw = Math.max(1, imeHost.getWidth()), hh = Math.max(1, imeHost.getHeight());
        w = Math.max(1, Math.min(w, hw));
        h = Math.max(1, Math.min(h, hh));
        int left = Math.max(0, Math.min(x - at[0], hw - w)), top = Math.max(0, Math.min(y - at[1], hh - h));
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) ime.getLayoutParams();
        if (lp.leftMargin == left && lp.topMargin == top && lp.width == w && lp.height == h) return;
        lp.leftMargin = left;
        lp.topMargin = top;
        lp.width = w;
        lp.height = h;
        ime.setLayoutParams(lp);
    }

    /**
     * Called from Rust when a field takes the focus: Android's input type and IME options for it, its text (UTF-8),
     * selection (UTF-16), place (window pixels) and the most characters it takes (0: no limit; a code field, whose
     * spaces and dashes are dropped first, so a pasted "K7M-W3P" still fits). The keyboard comes up for it.
     */
    public void imeOpen(final int gen, final int type, final int options, final byte[] text, final int selStart, final int selEnd,
            final int x, final int y, final int w, final int h, final int maxLen) {
        final String t = utf8(text);
        runOnUiThread(() -> {
            imeGen = gen;
            imeVersion = 0;
            imeFlushPending = false;
            imeQuiet = true;
            try {
                ime.setFocusable(true);
                ime.setFocusableInTouchMode(true);
                if (ime.getInputType() != type) ime.setInputType(type);
                ime.setImeOptions(options);
                ime.setFilters(maxLen > 0 ? new InputFilter[] {codeFilter(maxLen)} : new InputFilter[0]);
            } finally {
                imeQuiet = false;
            }
            imeApply(t, selStart, selEnd);
            imeMoveTo(x, y, w, h);
            boolean had = ime.isFocused();
            ime.requestFocus();
            if (had) imm().restartInput(ime); // another field's settings were in use
            ime.post(() -> {
                if (imeGen == gen && ime.isFocused()) imm().showSoftInput(ime, 0);
            });
        });
    }

    /**
     * Keeps a code field to letters and digits, at most {@code max} of them, as the keyboard types or pastes, so
     * nothing past the limit ever shows. Input that already fits passes untouched (its composing span kept).
     */
    private static InputFilter codeFilter(final int max) {
        return (source, start, end, dest, dstart, dend) -> {
            StringBuilder keep = new StringBuilder();
            for (int i = start; i < end; i++) {
                char c = source.charAt(i);
                if (Character.isLetterOrDigit(c)) keep.append(c);
            }
            int room = Math.max(0, max - (dest.length() - (dend - dstart)));
            if (keep.length() == end - start && keep.length() <= room) return null;
            return keep.length() > room ? keep.substring(0, room) : keep.toString();
        };
    }

    /** Called from Rust after it changed the field (a tap moved the cursor, the composer was cleared), based on change `base`. */
    public void imeSet(final int gen, final int base, final byte[] text, final int selStart, final int selEnd) {
        final String t = utf8(text);
        runOnUiThread(() -> {
            // the keyboard changed it since: Rust takes that change in instead of this one
            if (gen != imeGen || base != imeVersion || imeFlushPending) return;
            imeApply(t, selStart, selEnd);
        });
    }

    /** Called from Rust when the focused field is tapped: the keyboard comes back if it was put away. */
    public void imeShow(final int gen) {
        runOnUiThread(() -> {
            if (gen == imeGen && ime.isFocused()) imm().showSoftInput(ime, 0);
        });
    }

    /** Called from Rust when the focused field moved on screen (window pixels). */
    public void imeMove(final int gen, final int x, final int y, final int w, final int h) {
        runOnUiThread(() -> {
            if (gen == imeGen) imeMoveTo(x, y, w, h);
        });
    }

    /** Called from Rust when the field lost the focus: the keyboard goes away. */
    public void imeClose(final int gen) {
        runOnUiThread(() -> {
            if (gen != imeGen) return; // a newer field already has it
            imeFlushPending = false;
            imm().hideSoftInputFromWindow(ime.getWindowToken(), 0);
            imeHost.requestFocus();
            ime.setFocusable(false);
        });
    }

    /** Called from Rust when the scanner opens (and on "Allow camera" / "Try again"). Asks for permission first. */
    public void cameraStart() {
        runOnUiThread(() -> {
            cameraWanted = true;
            if (hasCamera()) {
                if (resumed) openCamera(); // else onResume opens it
            } else if (!asking) {
                asking = true;
                onCamera(CAM_STARTING);
                requestPermissions(new String[] {Manifest.permission.CAMERA}, REQUEST_CAMERA);
            }
        });
    }

    /** Called from Rust when the scanner closes. */
    public void cameraStop() {
        runOnUiThread(() -> {
            cameraWanted = false;
            closeCamera();
            onCamera(CAM_OFF);
        });
    }

    /** Called from Rust: this app's page in Android settings, where a camera permission denied for good is turned on. */
    public void openAppSettings() {
        runOnUiThread(() -> {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null));
            try {
                startActivity(i);
            } catch (RuntimeException e) {
                // no settings app to open: the scanner keeps showing how to turn it on
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == REQUEST_MIC) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) record();
            else onHeard(null, "Allow the microphone for Medusa in Settings to use voice typing");
            return;
        }
        if (code != REQUEST_CAMERA) return;
        asking = false;
        if (!cameraWanted) return;
        if (results.length == 0) {
            // the request was interrupted (Android 11+ also does this when the dialog is dismissed): a plain no,
            // so "Allow camera" asks again instead of sending the user to settings
            onCamera(CAM_DENIED);
        } else if (results[0] == PackageManager.PERMISSION_GRANTED) {
            if (resumed) openCamera(); // usually onResume, which follows the system dialog, opens it
        } else {
            onCamera(deniedState());
        }
    }

    private boolean hasCamera() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    /** After a "no", Android shows a rationale hint while it would still ask; once it would not, only settings help. */
    private int deniedState() {
        return shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) ? CAM_DENIED : CAM_DENIED_FOREVER;
    }

    /** Opens the back camera (else any camera) into an ImageReader near 1280x720. UI thread. */
    private void openCamera() {
        if (reader != null) return; // already open or opening
        final int gen = ++cameraGen;
        CameraManager manager = (CameraManager) getSystemService(CAMERA_SERVICE);
        try {
            String id = null;
            CameraCharacteristics chosen = null;
            for (String c : manager.getCameraIdList()) {
                CameraCharacteristics ch = manager.getCameraCharacteristics(c);
                Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                boolean back = facing != null && facing == CameraCharacteristics.LENS_FACING_BACK;
                if (back || id == null) {
                    id = c;
                    chosen = ch;
                }
                if (back) break;
            }
            if (id == null) {
                onCamera(CAM_NONE);
                return;
            }
            StreamConfigurationMap map = chosen.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Size size = pickSize(map == null ? null : map.getOutputSizes(ImageFormat.YUV_420_888));
            if (size == null) {
                onCamera(CAM_FAILED);
                return;
            }
            Integer sensor = chosen.get(CameraCharacteristics.SENSOR_ORIENTATION);
            final int rotation = sensor == null ? 90 : sensor; // the activity is portrait only
            focusMode = null;
            int[] modes = chosen.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
            if (modes != null) {
                for (int m : modes) {
                    if (m == CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE) focusMode = m;
                }
            }

            if (cameraThread == null) {
                cameraThread = new HandlerThread("medusa-camera");
                cameraThread.start();
                cameraHandler = new Handler(cameraThread.getLooper());
            }
            reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 2);
            // newest frame only: older ones are dropped while Rust copies one; Rust keeps only the newest as well
            reader.setOnImageAvailableListener(r -> {
                Image img = null;
                try {
                    img = r.acquireLatestImage();
                    if (img == null) return;
                    Image.Plane[] p = img.getPlanes();
                    onFrame(p[0].getBuffer(), p[0].getRowStride(), p[1].getBuffer(), p[2].getBuffer(), p[1].getRowStride(),
                            p[1].getPixelStride(), img.getWidth(), img.getHeight(), rotation);
                } catch (IllegalStateException e) {
                    // the reader is closing
                } finally {
                    if (img != null) img.close();
                }
            }, cameraHandler);
            onCamera(CAM_STARTING);
            final AtomicBoolean answered = new AtomicBoolean();
            opening.incrementAndGet();
            try {
                manager.openCamera(id, new CameraDevice.StateCallback() {
                    @Override
                    public void onOpened(CameraDevice d) {
                        if (gen != cameraGen) {
                            d.close(); // closed, reopened or destroyed meanwhile: close it here, the UI may be gone
                        } else {
                            runOnUiThread(() -> {
                                if (gen != cameraGen) {
                                    d.close(); // closed or reopened on the way over
                                    return;
                                }
                                device = d;
                                startSession(gen);
                            });
                        }
                        openResolved(answered);
                    }

                    @Override
                    public void onDisconnected(CameraDevice d) {
                        d.close(); // another app with higher priority took it
                        runOnUiThread(() -> fail(gen));
                        openResolved(answered);
                    }

                    @Override
                    public void onError(CameraDevice d, int error) {
                        d.close(); // in use by another app, disabled by policy, or a device error
                        runOnUiThread(() -> fail(gen));
                        openResolved(answered);
                    }
                }, cameraHandler);
            } catch (CameraAccessException | SecurityException | IllegalArgumentException | IllegalStateException e) {
                openResolved(answered); // refused outright: no callback will come
                throw e;
            }
        } catch (CameraAccessException | SecurityException | IllegalArgumentException | IllegalStateException e) {
            fail(gen);
        }
    }

    /**
     * An open has had its first answer (opened, or failed before or instead of opening; a later disconnect of an
     * opened device does not count twice). Once the activity is destroyed and no open is in flight, the camera
     * thread quits. Camera thread, or the UI thread when openCamera threw.
     */
    private void openResolved(AtomicBoolean answered) {
        if (!answered.compareAndSet(false, true)) return;
        if (opening.decrementAndGet() == 0 && destroyed) {
            HandlerThread t = quitLater;
            if (t != null) t.quitSafely(); // a second quit (onDestroy's, racing this one) does no harm
        }
    }

    @SuppressWarnings("deprecation") // the List<Surface> form is the one that exists on API 26 to 27
    private void startSession(final int gen) {
        try {
            final Surface surface = reader.getSurface();
            device.createCaptureSession(Collections.singletonList(surface), new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(CameraCaptureSession s) {
                    runOnUiThread(() -> {
                        if (gen != cameraGen || device == null) {
                            s.close();
                            return;
                        }
                        session = s;
                        try {
                            CaptureRequest.Builder b = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                            b.addTarget(surface);
                            if (focusMode != null) b.set(CaptureRequest.CONTROL_AF_MODE, focusMode);
                            s.setRepeatingRequest(b.build(), null, cameraHandler);
                            onCamera(CAM_RUNNING);
                        } catch (CameraAccessException | IllegalStateException | IllegalArgumentException e) {
                            fail(gen);
                        }
                    });
                }

                @Override
                public void onConfigureFailed(CameraCaptureSession s) {
                    runOnUiThread(() -> fail(gen));
                }
            }, cameraHandler);
        } catch (CameraAccessException | IllegalStateException | IllegalArgumentException e) {
            fail(gen);
        }
    }

    /** The open from `gen` failed or the camera went away: close it and tell Rust, unless a newer open took over. */
    private void fail(int gen) {
        if (gen != cameraGen) return;
        closeCamera();
        if (cameraWanted) onCamera(CAM_FAILED);
    }

    /** UI thread. The reader is closed on the camera thread, after any frame Rust is still reading from it. */
    private void closeCamera() {
        cameraGen++;
        if (session != null) {
            try {
                session.close();
            } catch (RuntimeException e) {
                // already closed with its device
            }
            session = null;
        }
        if (device != null) {
            device.close();
            device = null;
        }
        if (reader != null) {
            final ImageReader r = reader;
            if (cameraHandler != null) cameraHandler.post(r::close);
            else r.close();
            reader = null;
        }
    }

    /** The YUV size closest to 1280x720, preferring 16:9 and at most 1920 wide: enough to read a QR across a desk. */
    private static Size pickSize(Size[] sizes) {
        if (sizes == null || sizes.length == 0) return null;
        Size best = null;
        long bestScore = Long.MAX_VALUE;
        for (Size s : sizes) {
            if (s.getWidth() > 1920 || s.getHeight() > 1440) continue;
            long score = Math.abs((long) s.getWidth() * s.getHeight() - 1280L * 720L);
            if ((long) s.getWidth() * 9 != (long) s.getHeight() * 16) score += 400_000; // another shape crops more
            if (score < bestScore) {
                best = s;
                bestScore = score;
            }
        }
        return best != null ? best : sizes[sizes.length - 1];
    }

    private static void deliver(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; // reopened from recents
        String uri = intent.getDataString();
        if (uri != null) onLink(uri);
    }

    private static final String ALERTS = "android.permission.POST_NOTIFICATIONS"; // Android 13+
    private static final int REQUEST_ALERTS = 48;

    /** Asks once (Android 13+) to show alerts, the first time the app is connected to the desktop. */
    public void askAlerts() {
        runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(ALERTS) == PackageManager.PERMISSION_GRANTED) return;
            android.content.SharedPreferences prefs = getSharedPreferences("medusa", MODE_PRIVATE);
            if (prefs.getBoolean("askedAlerts", false) || asking) return;
            prefs.edit().putBoolean("askedAlerts", true).apply();
            requestPermissions(new String[] {ALERTS}, REQUEST_ALERTS);
        });
    }

    /**
     * Called from Rust (src/android.rs) on the stream thread when a run needs the user or is done: "run id, title,
     * text" joined by U+001F as UTF-8. Shown only while the app is not in front; a tap opens that run.
     */
    public void alert(final byte[] utf8) {
        final String[] part = new String(utf8, StandardCharsets.UTF_8).split("\u001f", 3);
        if (part.length != 3) return;
        runOnUiThread(() -> {
            if (resumed) return; // the app on screen already shows it
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null || (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(ALERTS) != PackageManager.PERMISSION_GRANTED)) return;
            nm.createNotificationChannel(new NotificationChannel("runs", "Runs", NotificationManager.IMPORTANCE_DEFAULT));
            Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("medusa://run?id=" + Uri.encode(part[0])), this, MedusaActivity.class);
            PendingIntent tap = PendingIntent.getActivity(this, part[0].hashCode(), open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            int icon = getResources().getIdentifier("ic_launcher_monochrome", "drawable", getPackageName());
            Notification n = new Notification.Builder(this, "runs")
                    .setSmallIcon(icon != 0 ? icon : android.R.drawable.stat_notify_more)
                    .setContentTitle(part[1])
                    .setContentText(part[2])
                    .setContentIntent(tap)
                    .setAutoCancel(true)
                    .build();
            nm.notify(part[0].hashCode(), n); // one alert per run: a newer state replaces the older
        });
    }

    /** Android's own file picker (photos, PDFs, text, any file). The pick comes back in onActivityResult. */
    public void pickFile() {
        runOnUiThread(() -> {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            try {
                startActivityForResult(i, PICK);
            } catch (Exception e) {
                onPicked("", null, "This phone has no file picker");
            }
        });
    }

    /**
     * Voice typing: the first call starts recording (asking for the microphone the first time), the next stops it
     * and hands the recording to Rust, which has the desktop's own speech model write it down. A minute at most.
     */
    public void listen() {
        runOnUiThread(() -> {
            if (recording) {
                recording = false; // the recording thread sees this, stops and hands over what it has
            } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                record();
            } else {
                requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQUEST_MIC);
            }
        });
    }

    private void record() {
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        final AudioRecord rec;
        try {
            rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
            if (rec.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException();
            rec.startRecording();
        } catch (Exception e) {
            onHeard(null, "This phone's microphone couldn't start");
            return;
        }
        recording = true;
        new Thread(() -> {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[3200]; // 100 ms
            while (recording && out.size() < MAX_RECORDING) {
                int n = rec.read(buf, 0, buf.length);
                if (n < 0) break;
                out.write(buf, 0, n);
                long sum = 0;
                for (int i = 0; i + 1 < n; i += 2) {
                    int v = (short) ((buf[i] & 0xff) | (buf[i + 1] << 8));
                    sum += (long) v * v;
                }
                onLevel(n < 2 ? 0f : (float) Math.sqrt(sum / (double) (n / 2)) / 32768f);
            }
            recording = false;
            onLevel(0f);
            rec.stop();
            rec.release();
            onHeard(out.toByteArray(), null);
        }).start();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (result != RESULT_OK || data == null) return; // cancelled: nothing to do
        if (request == PICK && data.getData() != null) {
            final Uri uri = data.getData();
            new Thread(() -> read(uri)).start(); // off the UI thread: a file can be large or on the network
        }
    }

    private void read(Uri uri) {
        String name = "file";
        try (Cursor c = getContentResolver().query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) name = c.getString(0);
                if (!c.isNull(1) && c.getLong(1) > MAX_FILE) {
                    onPicked(name, null, "is over 10 MB");
                    return;
                }
            }
        } catch (Exception e) {
            // no name or size: read it anyway
        }
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) throw new java.io.IOException();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > MAX_FILE) {
                    onPicked(name, null, "is over 10 MB");
                    return;
                }
            }
            onPicked(name, out.toByteArray(), null);
        } catch (Exception e) {
            onPicked(name, null, "could not be read");
        }
    }
}
