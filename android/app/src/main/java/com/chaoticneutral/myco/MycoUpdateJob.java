// android/app/src/main/java/com/chaoticneutral/myco/MycoUpdateJob.java
package com.chaoticneutral.myco;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.ConnectivityManager;
import android.os.Build;
import android.os.PersistableBundle;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.locks.ReentrantLock;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

public class MycoUpdateJob extends JobService {
    static final String PREFS = "myco_native_updates";
    static final String CHANNEL = "myco_updates";
    static final int PERIODIC = 61420, AUTO = 61421, MANUAL = 61422, NOTICE = 61423;
    static final String API = "https://api.github.com/repos/ChaoticNeutralMyco/mushroom-tracker-app/releases/latest";
    static final String BASE = "https://github.com/ChaoticNeutralMyco/mushroom-tracker-app/releases/download/v";
    static final Pattern VERSION = Pattern.compile("(0|[1-9][0-9]{0,7})\\.(0|[1-9][0-9]{0,7})\\.(0|[1-9][0-9]{0,7})");
    static final long MAX_BYTES = 512L * 1024 * 1024;
    private static final ReentrantLock LOCK = new ReentrantLock();
    private final ConcurrentHashMap<Integer, Thread> running = new ConcurrentHashMap<>();
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    static boolean enabled(Context c) { return prefs(c).getBoolean("automatic", true); }
    static boolean debug(Context c) { return (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0; }
    static File directory(Context c) { return new File(c.getFilesDir(), "myco-updates"); }
    static File ready(Context c) {
        String version = prefs(c).getString("readyVersion", "");
        return new File(directory(c), VERSION.matcher(version).matches() ? "verified-"+version+".apk" : "none.apk");
    }
    static String readyVersion(Context c) { return ready(c).isFile() ? prefs(c).getString("readyVersion", "") : ""; }
    static void channel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) c.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Myco Tracker updates", NotificationManager.IMPORTANCE_DEFAULT));
    }
    static void schedulePeriodic(Context c) {
        if (debug(c)) return;
        channel(c);
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        if (scheduler.getPendingJob(PERIODIC) == null) {
            JobInfo job = new JobInfo.Builder(PERIODIC, new ComponentName(c, MycoUpdateJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(6L * 60 * 60 * 1000).setPersisted(true).build();
            scheduler.schedule(job);
        }
    }
    static void queue(Context c, boolean manual) throws Exception {
        if (debug(c)) throw new Exception("Update downloads disabled in debug builds.");
        if (!manual && !enabled(c)) return;
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        int id = manual ? MANUAL : AUTO;
        if (scheduler.getPendingJob(id) != null) return;
        PersistableBundle extras = new PersistableBundle(); extras.putBoolean("manual", manual);
        JobInfo job = new JobInfo.Builder(id, new ComponentName(c, MycoUpdateJob.class))
            .setRequiredNetworkType(manual ? JobInfo.NETWORK_TYPE_ANY : JobInfo.NETWORK_TYPE_UNMETERED)
            .setExtras(extras).setBackoffCriteria(60000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build();
        if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) throw new Exception("Android could not schedule the update download.");
    }
    @Override public boolean onStartJob(JobParameters params) {
        Thread t = new Thread(() -> {
            boolean retry = false;
            try { LOCK.lockInterruptibly(); try { runUpdate(params.getExtras().getBoolean("manual", false)); } finally { LOCK.unlock(); } }
            catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            catch (Exception e) { retry = true; prefs(this).edit().putString("lastError", "Update download or verification failed. Retry from Application & Updates.").apply(); }
            finally { if (running.remove(params.getJobId(), Thread.currentThread())) jobFinished(params, retry); }
        }, "myco-update-" + params.getJobId());
        running.put(params.getJobId(), t); t.start(); return true;
    }
    @Override public boolean onStopJob(JobParameters params) {
        Thread t = running.remove(params.getJobId()); if (t != null) t.interrupt(); return true;
    }
    private static int compare(String a, String b) throws Exception {
        if (!VERSION.matcher(a).matches() || !VERSION.matcher(b).matches()) throw new Exception("Invalid version");
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i=0;i<3;i++) { int c = Integer.compare(Integer.parseInt(x[i]), Integer.parseInt(y[i])); if(c != 0) return c; } return 0;
    }
    private static String hex(byte[] bytes) { StringBuilder b = new StringBuilder(); for (byte v : bytes) b.append(String.format(Locale.ROOT, "%02x", v & 255)); return b.toString(); }
    static long code(PackageInfo p) { return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode; }
    private static Signature[] signers(PackageInfo p) { return Build.VERSION.SDK_INT >= 28 ? (p.signingInfo == null ? null : p.signingInfo.getApkContentsSigners()) : p.signatures; }
    static void verifyApk(Context c, File file, String version, String digest) throws Exception {
        if (!file.isFile() || !digest.matches("[a-f0-9]{64}") || file.length() > MAX_BYTES) throw new Exception("Invalid APK");
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(file)) { byte[] buf = new byte[65536]; int n; while ((n=in.read(buf))!=-1) { if(Thread.currentThread().isInterrupted()) throw new InterruptedException(); hash.update(buf,0,n); } }
        if (!hex(hash.digest()).equals(digest)) throw new Exception("APK checksum mismatch");
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageManager pm = c.getPackageManager(); PackageInfo installed = pm.getPackageInfo(c.getPackageName(), flags);
        PackageInfo candidate = pm.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (candidate == null || !c.getPackageName().equals(candidate.packageName) || !version.equals(candidate.versionName) || code(candidate) <= code(installed) || compare(version, installed.versionName) <= 0) throw new Exception("APK identity/version mismatch");
        Signature[] a = signers(installed), b = signers(candidate);
        if (a == null || b == null || a.length != 1 || b.length != 1 || !a[0].equals(b[0])) throw new Exception("APK signing identity mismatch");
        // Android's package installer independently checks the APK signature before replacing the app.
    }
    private static HttpURLConnection open(String address, boolean asset) throws Exception {
        URL url = new URL(address);
        for (int i=0;i<6;i++) {
            String host = url.getHost().toLowerCase(Locale.ROOT);
            if (!"https".equals(url.getProtocol()) || url.getUserInfo()!=null || (url.getPort()!=-1 && url.getPort()!=443) || !(asset ? host.equals("github.com") || host.equals("release-assets.githubusercontent.com") || host.equals("objects.githubusercontent.com") : host.equals("api.github.com"))) throw new Exception("Invalid update host");
            HttpURLConnection c = (HttpURLConnection)url.openConnection(); c.setInstanceFollowRedirects(false); c.setConnectTimeout(12000); c.setReadTimeout(20000); c.setRequestProperty("User-Agent", "ChaoticNeutralMycoTracker");
            if (!asset) c.setRequestProperty("Accept", "application/vnd.github+json");
            try {
                int status = c.getResponseCode();
                if (status==200) return c;
                if (status>=300 && status<400 && c.getHeaderField("Location")!=null) { url=new URL(url,c.getHeaderField("Location")); c.disconnect(); continue; }
                throw new Exception("HTTP " + status);
            } catch(Exception e) { c.disconnect(); throw e; }
        }
        throw new Exception("Too many redirects");
    }
    private JSONObject release() throws Exception {
        HttpURLConnection c = open(API,false);
        try (InputStream in=c.getInputStream(); ByteArrayOutputStream out=new ByteArrayOutputStream()) { byte[] buf=new byte[8192]; int n; while((n=in.read(buf))!=-1) { if(Thread.currentThread().isInterrupted()) throw new InterruptedException(); if(out.size()+n>2*1024*1024) throw new Exception("Metadata too large"); out.write(buf,0,n); } return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)); }
        finally { c.disconnect(); }
    }
    private boolean mayDownload(boolean manual) { return manual || (enabled(this) && !getSystemService(ConnectivityManager.class).isActiveNetworkMetered()); }
    private void runUpdate(boolean manual) throws Exception {
        if (debug(this)) return;
        JSONObject r=release(); String tag=r.optString("tag_name");
        if (!r.has("draft") || !r.has("prerelease") || r.optBoolean("draft",true) || r.optBoolean("prerelease",true) || !tag.startsWith("v")) throw new Exception("Not a stable release");
        String version=tag.substring(1); String installed=getPackageManager().getPackageInfo(getPackageName(),0).versionName;
        if (compare(version,installed)<=0) { File[] old=directory(this).listFiles(); if(old!=null) for(File f:old) if(f.getName().startsWith("verified-")) f.delete(); prefs(this).edit().remove("readyVersion").remove("readyDigest").remove("lastError").remove("availableVersion").apply(); getSystemService(NotificationManager.class).cancel(NOTICE); return; }
        prefs(this).edit().putString("availableVersion",version).remove("lastError").apply();
        String name="MycoTracker-"+version+"-Android.apk", url=BASE+version+"/"+name;
        JSONArray assets=r.getJSONArray("assets"); JSONObject asset=null;
        for(int i=0;i<assets.length();i++) { JSONObject a=assets.getJSONObject(i); if(name.equals(a.optString("name")) && url.equals(a.optString("browser_download_url")) && "uploaded".equals(a.optString("state"))) { asset=a; break; } }
        if(asset==null) throw new Exception("APK unavailable");
        long size=asset.optLong("size",0); String digest=asset.optString("digest", "");
        if(size<=0 || size>MAX_BYTES || !digest.matches("sha256:[a-f0-9A-F]{64}")) throw new Exception("Missing APK integrity metadata");
        digest=digest.substring(7).toLowerCase(Locale.ROOT);
        if(version.equals(readyVersion(this)) && digest.equals(prefs(this).getString("readyDigest", ""))) { notifyUpdate(version,true); return; }
        notifyUpdate(version,false);
        if(!mayDownload(manual)) { if (enabled(this) && !manual) queue(this,false); return; }
        if(!directory(this).isDirectory() && !directory(this).mkdirs()) throw new Exception("Cannot create update directory");
        File temp=new File(directory(this),"download-part.apk");
        try {
            HttpURLConnection c=open(url,true);
            try(InputStream in=c.getInputStream(); FileOutputStream out=new FileOutputStream(temp)) {
                byte[] buf=new byte[65536]; long count=0; int n;
                while((n=in.read(buf))!=-1) { if(Thread.currentThread().isInterrupted()) throw new InterruptedException(); if(!mayDownload(manual)) return; count+=n; if(count>size) throw new Exception("APK exceeds expected size"); out.write(buf,0,n); }
                if(count!=size) throw new Exception("Incomplete APK"); out.getFD().sync();
            } finally { c.disconnect(); }
            verifyApk(this,temp,version,digest);
            if(Thread.currentThread().isInterrupted() || !mayDownload(manual)) return;
            File target = new File(directory(this), "verified-"+version+".apk");
            if(target.exists() && !target.delete()) throw new Exception("Cannot replace old download");
            if(!temp.renameTo(target)) throw new Exception("Cannot stage APK");
            prefs(this).edit().putString("readyVersion",version).putString("readyDigest",digest).remove("lastError").commit();
            notifyUpdate(version,true);
        } finally { temp.delete(); }
    }
    private void notifyUpdate(String version, boolean ready) {
        NotificationManager manager=getSystemService(NotificationManager.class);
        if(!manager.areNotificationsEnabled()) return;
        String token=version+":"+ready;
        if(token.equals(prefs(this).getString("lastNotice", ""))) return;
        channel(this);
        Intent intent=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap=PendingIntent.getActivity(this,NOTICE,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b=Build.VERSION.SDK_INT>=26 ? new Notification.Builder(this,CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.stat_sys_download_done).setContentTitle("Myco Tracker "+version).setContentText(ready?"Verified update ready. Open Myco Tracker to install.":"New version available. Open Myco Tracker for details.").setContentIntent(tap).setAutoCancel(true);
        try { manager.notify(NOTICE,b.build()); prefs(this).edit().putString("lastNotice",token).apply(); } catch(SecurityException ignored) {}
    }
}
