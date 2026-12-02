// android/app/src/main/java/com/chaoticneutral/myco/MycoUpdaterPlugin.java
package com.chaoticneutral.myco;

import android.Manifest;
import android.app.job.JobScheduler;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "MycoUpdater", permissions = {@Permission(alias="notifications", strings={Manifest.permission.POST_NOTIFICATIONS})})
public class MycoUpdaterPlugin extends Plugin {
    private static final Pattern RELEASE = Pattern.compile("^https://github\\.com/ChaoticNeutralMyco/mushroom-tracker-app/releases/download/v([0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8})/MycoTracker-\\1-Android\\.apk$");
    private void open(PluginCall call,String url) {
        getActivity().runOnUiThread(() -> { try { Intent intent=new Intent(Intent.ACTION_VIEW,Uri.parse(url)); intent.addCategory(Intent.CATEGORY_BROWSABLE); getActivity().startActivity(intent); call.resolve(); } catch(Exception e) { call.reject("No browser could open the page."); } });
    }
    @PluginMethod public void openDownload(PluginCall call) { String url=call.getString("url"); if(url==null || !RELEASE.matcher(url).matches()) { call.reject("Unrecognized update download URL."); return; } open(call,url); }
    @PluginMethod public void openDownloadCenter(PluginCall call) { open(call,"https://mushroom-tracker-app.vercel.app/downloads"); }
    @PluginMethod public void getUpdateState(PluginCall call) {
        JSObject result=new JSObject(); result.put("automatic",MycoUpdateJob.enabled(getContext())); result.put("readyVersion",MycoUpdateJob.readyVersion(getContext())); result.put("availableVersion",MycoUpdateJob.prefs(getContext()).getString("availableVersion","")); result.put("lastError",MycoUpdateJob.prefs(getContext()).getString("lastError","")); call.resolve(result);
    }
    @PluginMethod public void setAutomatic(PluginCall call) {
        Boolean value=call.getBoolean("enabled"); if(value==null) { call.reject("Missing update preference."); return; }
        if(!MycoUpdateJob.prefs(getContext()).edit().putBoolean("automatic",value).commit()) { call.reject("Cannot save update preference."); return; }
        if(!value) getContext().getSystemService(JobScheduler.class).cancel(MycoUpdateJob.AUTO);
        call.resolve();
    }
    @PluginMethod public void queueUpdate(PluginCall call) { try { MycoUpdateJob.queue(getContext(),Boolean.TRUE.equals(call.getBoolean("manual"))); call.resolve(); } catch(Exception e) { call.reject(e.getMessage()); } }
    @PluginMethod public void installReady(PluginCall call) {
        String version=call.getString("version");
        if(version==null || !version.equals(MycoUpdateJob.readyVersion(getContext()))) { call.reject("No verified update is ready."); return; }
        new Thread(() -> {
            try {
                java.io.File candidate = MycoUpdateJob.ready(getContext());
                MycoUpdateJob.verifyApk(getContext(),candidate,version,MycoUpdateJob.prefs(getContext()).getString("readyDigest",""));
                getActivity().runOnUiThread(() -> { try {
                    JSObject result=new JSObject();
                    if(Build.VERSION.SDK_INT>=26 && !getContext().getPackageManager().canRequestPackageInstalls()) { getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getContext().getPackageName()))); result.put("permissionRequired",true); }
                    else { Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",candidate); Intent intent=new Intent(Intent.ACTION_VIEW); intent.setDataAndType(uri,"application/vnd.android.package-archive"); intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); getActivity().startActivity(intent); result.put("permissionRequired",false); }
                    call.resolve(result);
                } catch(Exception e) { call.reject("Android could not open the package installer."); } });
            } catch(Exception e) { call.reject("Downloaded APK failed verification; download again from the official center."); }
        },"myco-install-verify").start();
    }
    @PluginMethod public void enableNotifications(PluginCall call) {
        if(Build.VERSION.SDK_INT>=33 && getPermissionState("notifications")!=PermissionState.GRANTED) requestPermissionForAlias("notifications",call,"notificationPermissionResult");
        else notificationPermissionResult(call);
    }
    @PermissionCallback private void notificationPermissionResult(PluginCall call) {
        JSObject result=new JSObject(); result.put("granted",getContext().getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()); call.resolve(result);
    }
}
