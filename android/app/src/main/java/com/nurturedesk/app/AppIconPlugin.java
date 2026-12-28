package com.nurturedesk.app;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;

/**
 * 手机桌面图标切换（Android）。
 *
 * 六款图标（暖怀 / 小脚印 / 晚安曲 / 新芽 / 绘本 / 晨光）在 AndroidManifest 里各对应一个 MAIN+LAUNCHER 的
 * activity-alias；这里只做一件事：用 PackageManager.setComponentEnabledSetting 先启用目标
 * alias、再停用其余五个（DONT_KILL_APP，当前界面不退出），并把选择存进 SharedPreferences。
 * 应用每次启动时（load）核对一次：若系统里的启用状态和记录不一致（例如覆盖升级后组件状态
 * 被重置），按记录重新应用。
 */
@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {

    private static final String PREFS = "nd_app_icon";
    private static final String KEY = "current";

    /** 变体 id 与 AndroidManifest 里的 activity-alias 后缀一一对应 */
    private static final String[] IDS = { "default", "sakura", "night", "matcha", "book", "sunrise" };
    private static final String[] ALIAS_SUFFIX = {
            "MainActivityDefault",
            "MainActivitySakura",
            "MainActivityNight",
            "MainActivityMatcha",
            "MainActivityBook",
            "MainActivitySunrise"
    };

    private static int indexOf(String id) {
        if (id == null) return -1;
        for (int i = 0; i < IDS.length; i++) {
            if (IDS[i].equals(id)) return i;
        }
        return -1;
    }

    private ComponentName componentOf(Context ctx, int idx) {
        String pkg = ctx.getPackageName();
        return new ComponentName(pkg, pkg + "." + ALIAS_SUFFIX[idx]);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** 系统当前真正生效的桌面入口（解析 MAIN/LAUNCHER 得到）；解析不到返回 -1 */
    private int resolvedIndex() {
        Context ctx = getContext();
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent i = new Intent(Intent.ACTION_MAIN);
            i.addCategory(Intent.CATEGORY_LAUNCHER);
            i.setPackage(ctx.getPackageName());
            ResolveInfo ri = pm.resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY);
            if (ri == null || ri.activityInfo == null) return -1;
            String name = ri.activityInfo.name;
            for (int k = 0; k < IDS.length; k++) {
                if (ALIAS_SUFFIX[k].equals(name) || (ctx.getPackageName() + "." + ALIAS_SUFFIX[k]).equals(name)) {
                    return k;
                }
            }
        } catch (Exception ignored) {
            // 解析失败按本地记录处理
        }
        return -1;
    }

    /** 当前样式：以系统里生效的 alias 为准，读不到再看本地记录 */
    private int currentIndex() {
        int r = resolvedIndex();
        if (r >= 0) return r;
        int saved = indexOf(prefs().getString(KEY, "default"));
        return saved >= 0 ? saved : 0;
    }

    /** 先开目标 alias，再关其余；DONT_KILL_APP 保证当前界面不退出 */
    private boolean apply(int idx) {
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        try {
            pm.setComponentEnabledSetting(
                    componentOf(ctx, idx),
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP);
            for (int k = 0; k < IDS.length; k++) {
                if (k == idx) continue;
                pm.setComponentEnabledSetting(
                        componentOf(ctx, k),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP);
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public void load() {
        super.load();
        try {
            int saved = indexOf(prefs().getString(KEY, "default"));
            int want = saved >= 0 ? saved : 0;
            int have = resolvedIndex();
            if (have >= 0 && have != want) apply(want);
        } catch (Exception ignored) {
            // 同步失败不影响启动，用户可在设置里重新选择
        }
    }

    /** 查询当前桌面图标样式：{ ok, current } */
    @PluginMethod
    public void getCurrent(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("current", IDS[currentIndex()]);
        ret.put("ok", true);
        call.resolve(ret);
    }

    /** 切换桌面图标样式：{ id } → { ok, current } */
    @PluginMethod
    public void setIcon(PluginCall call) {
        String id = call.getString("id", "default");
        int idx = indexOf(id);
        if (idx < 0) {
            call.reject("不支持的图标样式");
            return;
        }
        if (!apply(idx)) {
            call.reject("切换桌面图标失败，请稍后再试");
            return;
        }
        prefs().edit().putString(KEY, IDS[idx]).apply();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("current", IDS[idx]);
        call.resolve(ret);
    }

    /**
     * 自定义图片图标：把上传的图做成桌面快捷方式（ShortcutManager 钉到桌面）。
     * 系统桌面图标只能是应用内资源，改不了任意图片；钉快捷方式是 Android 上做「换图标」的标准做法：
     * 桌面上会多一个用上传图片当图标的「暖橙育儿台」快捷方式，原应用图标保留。
     * 入参 { dataUrl }（data:image/...;base64,....，前端已裁成方形 JPEG）；返回 { ok }。
     */
    @PluginMethod
    public void pinCustomIcon(PluginCall call) {
        String dataUrl = call.getString("dataUrl", "");
        int comma = dataUrl == null ? -1 : dataUrl.indexOf(',');
        if (comma < 0 || comma + 1 >= dataUrl.length()) {
            call.reject("图片数据不对，请重新选一张图");
            return;
        }
        Bitmap src = null;
        try {
            byte[] raw = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
            src = BitmapFactory.decodeByteArray(raw, 0, raw.length);
        } catch (Throwable ignored) {
            // 解不开按下面统一报错
        }
        if (src == null || src.getWidth() < 8 || src.getHeight() < 8) {
            call.reject("图片解不开，换一张 JPG 或 PNG 试试");
            return;
        }

        // 中心裁正方形，再缩到 432（桌面快捷方式图标够清晰）
        int side = Math.min(src.getWidth(), src.getHeight());
        Bitmap sq = Bitmap.createBitmap(src, (src.getWidth() - side) / 2, (src.getHeight() - side) / 2, side, side);
        Bitmap icon = Bitmap.createScaledBitmap(sq, 432, 432, true);

        Context ctx = getContext();
        try {
            FileOutputStream fos = new FileOutputStream(new File(ctx.getFilesDir(), "custom_icon_" + System.currentTimeMillis() + ".png"));
            icon.compress(Bitmap.CompressFormat.PNG, 100, fos);
            fos.close();
        } catch (Throwable ignored) {
            // 存一份留档，失败不影响钉图标
        }

        String label = ctx.getString(R.string.app_name);
        Intent launch = new Intent(ctx, MainActivity.class);
        launch.setAction(Intent.ACTION_MAIN);
        launch.addCategory(Intent.CATEGORY_LAUNCHER);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        if (Build.VERSION.SDK_INT < 26) {
            // Android 7.x 及以下：旧版 INSTALL_SHORTCUT 广播，有的桌面收不到，由用户看桌面结果
            Intent add = new Intent("com.android.launcher.action.INSTALL_SHORTCUT");
            add.putExtra(Intent.EXTRA_SHORTCUT_NAME, label);
            add.putExtra(Intent.EXTRA_SHORTCUT_ICON, icon);
            add.putExtra(Intent.EXTRA_SHORTCUT_INTENT, launch);
            ctx.sendBroadcast(add);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
            return;
        }

        ShortcutManager sm = (ShortcutManager) ctx.getSystemService(Context.SHORTCUT_SERVICE);
        if (sm == null || !sm.isRequestPinShortcutSupported()) {
            call.reject("这台手机的桌面不接受添加图标，可以试试系统自带的图标编辑");
            return;
        }
        try {
            ShortcutInfo si = new ShortcutInfo.Builder(ctx, "nd_custom_" + System.currentTimeMillis())
                    .setShortLabel(label)
                    .setLongLabel(label)
                    .setIcon(Icon.createWithBitmap(icon))
                    .setIntent(launch)
                    .build();
            Intent result = sm.createShortcutResultIntent(si);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, result, flags);
            if (!sm.requestPinShortcut(si, pi.getIntentSender())) {
                call.reject("桌面没有接受添加请求，请稍后再试");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("添加没有成功，请稍后再试");
        }
    }
}
