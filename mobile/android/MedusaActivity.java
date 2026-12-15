package dev.medusa.remote;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.NativeActivity;
import android.content.Intent;
import android.content.pm.PackageManager;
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
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.Settings;
import android.util.Size;
import android.view.HapticFeedbackConstants;
import android.view.Surface;
import android.view.View;
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * NativeActivity plus deep links (medusa://pair?...) for cold and warm starts, the system "remove animations" switch,
 * haptics, and the in-app QR scanner's camera (Camera2, back camera, YUV frames handed to Rust in src/scanner.rs).
 */
public class MedusaActivity extends NativeActivity {
    static {
        System.loadLibrary("medusa_remote"); // same .so NativeActivity loads, so the JNI symbols below resolve
    }

    private static native void onLink(String uri);

    private static native void onMotion(boolean enabled);

    /** One frame's YUV_420_888 planes (direct buffers, valid only during the call), strides, size, sensor rotation. */
    private static native void onFrame(ByteBuffer y, int yRowStride, ByteBuffer u, ByteBuffer v, int uvRowStride,
            int uvPixelStride, int width, int height, int rotation);

    /** The camera's state: one of the CAM_ values, the same numbers as scanner::CamState in Rust. */
    private static native void onCamera(int state);

    private static final int CAM_OFF = 0, CAM_STARTING = 1, CAM_RUNNING = 2, CAM_DENIED = 3, CAM_DENIED_FOREVER = 4,
            CAM_NONE = 5, CAM_FAILED = 6;
    private static final int REQUEST_CAMERA = 47;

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
        resumed = true;
        // the scanner is still open: pick the camera up again (the user may also have just allowed it in settings)
        if (cameraWanted && !asking) {
            if (hasCamera()) openCamera();
            else onCamera(deniedState());
        }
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
}
