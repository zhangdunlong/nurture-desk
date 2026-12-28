package com.nurturedesk.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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
}
