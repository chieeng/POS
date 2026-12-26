package com.chieeng.pos;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What a browser does and an Android WebView doesn't, added here so apps/web needs no code for
 * the phone app: saving a file (CSV exports), window.print(), password links, and trying again
 * from the "no internet" page.
 */
@CapacitorPlugin(name = "Shell")
public class ShellPlugin extends Plugin {

    /** Runs in the app's own pages, before their scripts. */
    private static final String PAGE_SCRIPT = """
        (() => {
          const blobs = new Map();
          const create = URL.createObjectURL.bind(URL);
          const revoke = URL.revokeObjectURL.bind(URL);
          URL.createObjectURL = (object) => {
            const url = create(object);
            if (object instanceof Blob) blobs.set(url, object);
            return url;
          };
          URL.revokeObjectURL = (url) => {
            blobs.delete(url);
            revoke(url);
          };
          addEventListener('click', (event) => {
            const link = event.target instanceof Element && event.target.closest('a[download]');
            const blob = link && blobs.get(link.href);
            if (!blob) return;
            event.preventDefault();
            const reader = new FileReader();
            reader.onload = () => posShell.postMessage(JSON.stringify({
              action: 'save',
              name: link.download,
              type: blob.type,
              data: reader.result.slice(reader.result.indexOf(',') + 1),
            }));
            reader.readAsDataURL(blob);
          }, true);
          window.print = () => posShell.postMessage(JSON.stringify({ action: 'print' }));
        })();
        """;

    @Override
    public void load() {
        if (
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) {
            Logger.warn("Shell", "This WebView is too old to save files or print.");
            return;
        }
        // Only the app's own address may call in: never another site or the Turnstile frame.
        Set<String> origins = Set.of(bridge.getConfig().getServerUrl());
        WebView view = bridge.getWebView();
        WebViewCompat.addWebMessageListener(view, "posShell", origins, (v, message, origin, mainFrame, reply) -> {
            if (mainFrame) onMessage(message.getData());
        });
        WebViewCompat.addDocumentStartJavaScript(view, PAGE_SCRIPT, origins);
    }

    private void onMessage(String text) {
        try {
            JSONObject message = new JSONObject(text);
            switch (message.getString("action")) {
                case "save" -> execute(() -> save(message));
                case "print" -> print();
                default -> Logger.warn("Shell", "Unknown action");
            }
        } catch (JSONException e) {
            Logger.warn("Shell", "Unreadable message");
        }
    }

    /** Into the phone's Downloads, like a browser (SRS 7.2, CSV downloads). */
    private void save(JSONObject message) {
        ContentResolver files = getContext().getContentResolver();
        Uri file = null;
        try {
            String name = message.getString("name");
            byte[] data = Base64.decode(message.getString("data"), Base64.DEFAULT);
            // "text/csv;charset=utf-8" is not a type MediaStore knows.
            String type = message.optString("type").split(";")[0];

            ContentValues entry = new ContentValues();
            entry.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            entry.put(MediaStore.MediaColumns.MIME_TYPE, type.isEmpty() ? "application/octet-stream" : type);
            entry.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            file = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, entry);
            if (file == null) throw new IOException("No file created");
            try (OutputStream out = files.openOutputStream(file)) {
                if (out == null) throw new IOException("File not writable");
                out.write(data);
            }
            toast(getContext().getString(R.string.saved_to_downloads, name));
        } catch (JSONException | IOException | RuntimeException e) {
            Logger.error("Shell", "Save failed", e);
            if (file != null) files.delete(file, null, null);
            toast(getContext().getString(R.string.save_failed));
        }
    }

    private void toast(String text) {
        getActivity().runOnUiThread(() -> Toast.makeText(getContext(), text, Toast.LENGTH_LONG).show());
    }

    private void print() {
        PrintManager printer = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
        String job = getContext().getString(R.string.app_name);
        printer.print(job, bridge.getWebView().createPrintDocumentAdapter(job), new PrintAttributes.Builder().build());
    }

    /** "Try again" on the "no internet" page (www/index.html). */
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if (!"pos-shell".equals(url.getScheme())) return null;
        bridge.getWebView().loadUrl(bridge.getConfig().getServerUrl());
        return true;
    }

    /** A password link opened the app: show it, once. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri link = intent.getData();
        if (link == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        Uri app = Uri.parse(bridge.getConfig().getServerUrl());
        // Any app can send any address here: open only our own set-password page.
        if (
            !app.getScheme().equals(link.getScheme()) ||
            !app.getAuthority().equals(link.getAuthority()) ||
            !"/set-password".equals(link.getPath())
        ) return;
        intent.setData(null);
        bridge.getWebView().loadUrl(link.toString());
    }
}
