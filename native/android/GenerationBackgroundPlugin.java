package io.github.n3me5is.chatboxvenice;

import android.content.Intent;
import android.os.Build;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "GenerationBackground")
public class GenerationBackgroundPlugin extends Plugin {
    static volatile boolean requested;
    static volatile int epoch;
    private static WeakReference<GenerationBackgroundPlugin> instance = new WeakReference<>(null);

    @Override public void load() { instance = new WeakReference<>(this); }

    @PluginMethod public void start(PluginCall call) {
        try {
            if (!requested) {
                Intent intent = new Intent(getContext(), GenerationBackgroundService.class);
                intent.putExtra("epoch", ++epoch);
                intent.putExtra("title", call.getString("title"));
                intent.putExtra("text", call.getString("text"));
                requested = true;
                if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(intent);
                else getContext().startService(intent);
            }
            keepWebViewRunning();
            JSObject result = new JSObject();
            result.put("active", true);
            call.resolve(result);
        } catch (RuntimeException error) {
            requested = false;
            call.reject("Android could not start background generation protection", error);
        }
    }

    @PluginMethod public void stop(PluginCall call) {
        requested = false;
        if (GenerationBackgroundService.runningEpoch == epoch)
            getContext().stopService(new Intent(getContext(), GenerationBackgroundService.class));
        call.resolve();
    }

    @Override protected void handleOnPause() { if (requested) keepWebViewRunning(); }

    private void keepWebViewRunning() {
        getActivity().runOnUiThread(() -> {
            if (!requested || getBridge() == null) return;
            WebView webView = getBridge().getWebView();
            if (Build.VERSION.SDK_INT >= 26) webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            webView.onResume();
            webView.resumeTimers();
        });
    }

    static void stopped(int serviceEpoch) {
        if (serviceEpoch != epoch) return;
        requested = false;
        GenerationBackgroundPlugin plugin = instance.get();
        if (plugin != null && plugin.getBridge() != null) {
            plugin.getActivity().runOnUiThread(() -> {
                if (requested || plugin.getBridge() == null) return;
                if (Build.VERSION.SDK_INT >= 26)
                    plugin.getBridge().getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);
                plugin.notifyListeners("stopped", new JSObject());
            });
        }
    }
}
