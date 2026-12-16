package fr.pleinfrontiere.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.List;
import java.util.Locale;

public class MainActivity extends Activity {

    private static final int REQ_LOCATION = 42;
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean locationPending = false;
    private LocationListener activeListener;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.addJavascriptInterface(new Bridge(), "Android");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                android.util.Log.i("CarbubuJS", "pageFinished " + url);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, android.webkit.WebResourceError err) {
                android.util.Log.e("CarbubuJS", "loadError " + req.getUrl() + " " + err.getErrorCode() + " " + err.getDescription());
            }

            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail d) {
                android.util.Log.e("CarbubuJS", "renderGone crash=" + d.didCrash());
                recreate();
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("file".equals(u.getScheme())) return false;
                openExternal(u.toString());
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, hasLocationPermission(), false);
            }

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                android.util.Log.i("CarbubuJS", m.messageLevel() + " " + m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }
        });

        if (savedInstanceState != null) {
            web.restoreState(savedInstanceState);
        } else {
            web.loadUrl("file:///android_asset/www/index.html");
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.handleBack ? window.handleBack() : false", value -> {
            if (!"true".equals(value)) MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onDestroy() {
        stopListening();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception ignored) { }
    }

    // ---------------- Localisation native ----------------

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void startLocation() {
        if (!hasLocationPermission()) {
            locationPending = true;
            requestPermissions(new String[]{
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
            return;
        }
        fetchLocation();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_LOCATION || !locationPending) return;
        locationPending = false;
        if (hasLocationPermission()) fetchLocation();
        else sendLocationError("Autorisation de localisation refusée");
    }

    @SuppressWarnings("MissingPermission")
    private void fetchLocation() {
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { sendLocationError("Service de localisation absent"); return; }

        Location best = null;
        try {
            List<String> providers = lm.getProviders(true);
            for (String p : providers) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
        } catch (SecurityException e) {
            sendLocationError("Autorisation de localisation refusée");
            return;
        }
        if (best != null && System.currentTimeMillis() - best.getTime() < 5 * 60 * 1000) {
            sendLocation(best);
            return;
        }

        List<String> enabled = new java.util.ArrayList<>();
        for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, "fused"}) {
            try { if (lm.isProviderEnabled(p)) enabled.add(p); } catch (Exception ignored) { }
        }
        if (enabled.isEmpty()) {
            if (best != null) sendLocation(best);
            else sendLocationError("Active la localisation de ton téléphone");
            return;
        }

        final Location fallback = best;
        stopListening();
        activeListener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                stopListening();
                sendLocation(location);
            }
            @Override public void onStatusChanged(String p, int status, Bundle extras) { }
            @Override public void onProviderEnabled(String p) { }
            @Override public void onProviderDisabled(String p) { }
        };
        try {
            for (String p : enabled) lm.requestLocationUpdates(p, 0L, 0f, activeListener, Looper.getMainLooper());
        } catch (SecurityException e) {
            stopListening();
            sendLocationError("Autorisation de localisation refusée");
            return;
        }
        final LocationListener mine = activeListener;
        main.postDelayed(() -> {
            if (activeListener == mine) {
                stopListening();
                if (fallback != null) sendLocation(fallback);
                else sendLocationError("Position introuvable, réessaie dehors");
            }
        }, 20000);
    }

    private void stopListening() {
        if (activeListener == null) return;
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        try { if (lm != null) lm.removeUpdates(activeListener); } catch (Exception ignored) { }
        activeListener = null;
    }

    private void sendLocation(Location l) {
        final String js = String.format(Locale.US, "window.__onNativeLocation && window.__onNativeLocation(%f,%f,null)",
                l.getLatitude(), l.getLongitude());
        main.post(() -> web.evaluateJavascript(js, null));
    }

    private void sendLocationError(String msg) {
        final String js = "window.__onNativeLocation && window.__onNativeLocation(null,null," +
                org.json.JSONObject.quote(msg) + ")";
        main.post(() -> web.evaluateJavascript(js, null));
    }

    // ---------------- Pont JavaScript ----------------

    private class Bridge {
        @JavascriptInterface
        public void requestLocation() {
            main.post(MainActivity.this::startLocation);
        }

        @JavascriptInterface
        public void openUrl(String url) {
            main.post(() -> openExternal(url));
        }

        @JavascriptInterface
        public String version() {
            return Build.VERSION.RELEASE;
        }
    }
}
