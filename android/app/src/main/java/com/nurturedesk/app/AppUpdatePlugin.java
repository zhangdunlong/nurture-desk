package com.nurturedesk.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 应用内更新（Android）：下载与当前包同签名的 APK，再交给系统安装器覆盖升级。
 *
 * 只做「把网页传来的下载地址变成系统安装界面」这一件事：
 *   - 检查新版本、挑哪个资产、版本比较都在前端（src/data/app-update.ts）；
 *   - 下载交给系统 DownloadManager（断点、通知、网络切换都由系统管）；
 *   - 装的时候先把文件清掉再下（旧的同名包不能留着混用）；
 *   - Android 8.0+ 需要用户给本应用开「安装未知应用」，没开就先打开设置页并
 *     回 need_permission，前端在回到前台后自动重试，用户不用再点一次。
 *
 * 覆盖升级能成功的前提是签名一致：构建脚本固定用 .private/android 或 CI
 * Secrets 里的 release.keystore 签名（见 scripts/android-build.mjs）。
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String MIME_APK = "application/vnd.android.package-archive";
    private static final String SUB_DIR = "updates";

    private long pendingId = -1L;
    private BroadcastReceiver receiver;

    /**
     * 代取 GitHub 网页文本（检查更新的备用通道）。
     * api.github.com 的未登录接口按出口 IP 限流，共享出口常被 403；这时前端改读
     * releases.atom / expanded_assets 这类普通网页，但 WebView 跨域读不到，交给原生取。
     * 只放行 github.com 与 api.github.com，且限 512KB，避免变成任意联网代理。
     */
    @PluginMethod
    public void httpText(final PluginCall call) {
        final String url = call.getString("url", "");
        if (url == null
                || !(url.startsWith("https://github.com/") || url.startsWith("https://api.github.com/"))) {
            call.reject("不支持的地址");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(12000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("User-Agent", "NurtureDesk-AppUpdate");
                    conn.setRequestProperty("Accept", "*/*");
                    int code = conn.getResponseCode();
                    InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    StringBuilder sb = new StringBuilder();
                    if (in != null) {
                        BufferedReader br = new BufferedReader(new InputStreamReader(in, "UTF-8"));
                        char[] buf = new char[4096];
                        int n;
                        while ((n = br.read(buf)) > 0 && sb.length() < 512 * 1024) {
                            sb.append(buf, 0, n);
                        }
                        br.close();
                    }
                    JSObject ret = new JSObject();
                    ret.put("status", code);
                    ret.put("body", sb.substring(0, Math.min(sb.length(), 512 * 1024)));
                    call.resolve(ret);
                } catch (Exception e) {
                    String msg = e.getMessage();
                    call.reject("网络请求失败：" + (msg == null ? e.getClass().getSimpleName() : msg));
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }, "nd-http-text").start();
    }

    /** 前端查询当前能否直接安装（权限是否已给） */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("canInstall", canInstallUnknownApps());
        ret.put("downloading", pendingId != -1L);
        call.resolve(ret);
    }

    /** 开始下载并安装；返回 status = started | need_permission */
    @PluginMethod
    public void install(PluginCall call) {
        final String url = call.getString("url", "");
        String fileName = call.getString("fileName", "");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("更新地址无效");
            return;
        }
        if (fileName == null
                || !fileName.toLowerCase().endsWith(".apk")
                || fileName.contains("/")
                || fileName.contains("\\")
                || fileName.contains("..")) {
            fileName = "nurture-desk-update.apk";
        }
        final Context ctx = getContext();

        if (!canInstallUnknownApps()) {
            try {
                Intent i = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
            } catch (Exception e) {
                // 个别 ROM 没有这个设置页：前端会保留提示文案，用户只能自己去系统设置里开
            }
            JSObject ret = new JSObject();
            ret.put("status", "need_permission");
            call.resolve(ret);
            return;
        }

        try {
            final File dir = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), SUB_DIR);
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("无法创建下载目录");
                return;
            }
            File[] olds = dir.listFiles();
            if (olds != null) {
                for (File f : olds) {
                    if (f.getName().toLowerCase().endsWith(".apk")) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }

            DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                call.reject("系统下载服务不可用");
                return;
            }
            final String name = fileName;
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle("暖橙育儿台更新");
            req.setDescription("正在下载 " + name);
            req.setMimeType(MIME_APK);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, SUB_DIR + "/" + name);

            pendingId = dm.enqueue(req);
            unregisterReceiver();
            receiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                    if (id != pendingId) return;
                    pendingId = -1L;
                    unregisterReceiver();
                    finishDownload(context, id);
                }
            };
            IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
            if (Build.VERSION.SDK_INT >= 33) {
                // 系统广播：Android 13+ 必须显式声明 EXPORTED 才收得到
                ctx.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                ctx.registerReceiver(receiver, filter);
            }

            JSObject ret = new JSObject();
            ret.put("status", "started");
            call.resolve(ret);
        } catch (Exception e) {
            String msg = e.getMessage();
            call.reject("开始下载失败：" + (msg == null ? e.getClass().getSimpleName() : msg));
        }
    }

    private void finishDownload(Context ctx, long id) {
        DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return;
        Cursor c = null;
        try {
            c = dm.query(new DownloadManager.Query().setFilterById(id));
            if (c == null || !c.moveToFirst()) {
                notifyEvent("failed", "查不到下载结果");
                return;
            }
            int st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (st != DownloadManager.STATUS_SUCCESSFUL) {
                int reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                notifyEvent("failed", "下载没有完成（错误码 " + reason + "）");
                return;
            }
            String local = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
            if (local == null || local.length() == 0) {
                notifyEvent("failed", "找不到下载好的更新包");
                return;
            }
            File apk = new File(Uri.parse(local).getPath());
            if (!apk.isFile()) {
                notifyEvent("failed", "更新包已不存在");
                return;
            }
            Uri apkUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(apkUri, MIME_APK);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            notifyEvent("installing", "");
        } catch (Exception e) {
            String msg = e.getMessage();
            notifyEvent("failed", msg == null ? "打开系统安装器失败" : msg);
        } finally {
            if (c != null) c.close();
        }
    }

    private void notifyEvent(String status, String message) {
        JSObject d = new JSObject();
        d.put("status", status);
        if (message != null && message.length() > 0) d.put("message", message);
        notifyListeners("update", d);
    }

    private boolean canInstallUnknownApps() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void unregisterReceiver() {
        if (receiver == null) return;
        try {
            getContext().unregisterReceiver(receiver);
        } catch (Exception ignored) {
            // 没注册成功或已经不在，无所谓
        }
        receiver = null;
    }

    @Override
    protected void handleOnDestroy() {
        unregisterReceiver();
        super.handleOnDestroy();
    }
}
