package com.streamingidiot.classplayer;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.streamingidiot.sidance.SIDanceFolderPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/*
 * Opening a .dance file (or a song) from another app: "Open with" from email, chat or the Files app, or "Share" to
 * SI Class Player. The file is copied into the app's cache, and the page is told where it is
 * (window.ClassPlayerOpen(url, name)); the page adds it like a file picked in Songs.
 */
public class MainActivity extends BridgeActivity {
    private final List<String[]> pending = new ArrayList<>();
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SIDanceFolderPlugin.class);   // the shared SI Dance Files folder (si-files.js)
        super.onCreate(savedInstanceState);
        take(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        take(intent);
    }

    private void take(Intent intent) {
        if (intent == null) return;
        List<Uri> uris = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) uris.add(intent.getData());
        else if (Intent.ACTION_SEND.equals(action)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        if (uris.isEmpty()) return;
        setIntent(new Intent(this, MainActivity.class)); // don't open it again after a restart
        new Thread(() -> {
            for (Uri u : uris) {
                try {
                    String name = nameOf(u);
                    File dir = new File(getCacheDir(), "incoming");
                    if (!dir.exists() && !dir.mkdirs()) continue;
                    File out = new File(dir, System.currentTimeMillis() + "-" + name.replaceAll("[\\\\/:*?\"<>|]", "_"));
                    try (InputStream in = getContentResolver().openInputStream(u); OutputStream os = new FileOutputStream(out)) {
                        if (in == null) continue;
                        byte[] buf = new byte[65536]; int n;
                        while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                    }
                    synchronized (pending) { pending.add(new String[] { out.getAbsolutePath(), name }); }
                } catch (Exception ignored) { }
            }
            main.post(this::deliver);
        }).start();
    }

    private String nameOf(Uri u) {
        String name = null;
        if ("content".equals(u.getScheme())) {
            try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) { }
        }
        if (name == null) name = u.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "shared.dance";
        int slash = name.lastIndexOf('/');
        return slash >= 0 ? name.substring(slash + 1) : name;
    }

    // Hand the files to the page once it is ready (it may still be starting); try again every half second for 30 s.
    private int tries = 0;
    private void deliver() {
        String[] item;
        synchronized (pending) { if (pending.isEmpty()) { tries = 0; return; } item = pending.get(0); }
        WebView wv = getBridge() != null ? getBridge().getWebView() : null;
        if (wv == null) { retry(); return; }
        String url = "/_capacitor_file_" + item[0];
        String js = "(function(){return typeof window.ClassPlayerOpen==='function'?(window.ClassPlayerOpen(" + q(url) + "," + q(item[1]) + "),'yes'):'no'})()";
        wv.evaluateJavascript(js, r -> {
            if (r != null && r.contains("yes")) { synchronized (pending) { pending.remove(item); } tries = 0; main.post(this::deliver); }
            else retry();
        });
    }
    private void retry() { if (++tries < 60) main.postDelayed(this::deliver, 500); }
    private static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 32 || c > 126) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
}
