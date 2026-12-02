// tests/unit/appUpdates.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions, androidReleaseUpdate, webReleaseUpdate, RELEASE_REPO } from "../../src/lib/appUpdates.js";
const release = {tag_name:"v1.1.6",draft:false,prerelease:false,body:"notes",assets:[{name:"MycoTracker-1.1.6-Android.apk",state:"uploaded",size:42,browser_download_url:`https://github.com/${RELEASE_REPO}/releases/download/v1.1.6/MycoTracker-1.1.6-Android.apk`}]};
test("numeric comparisons and malformed versions",()=>{assert.equal(compareVersions("1.10.0","1.9.9"),1);assert.equal(compareVersions("1.1.5","v1.1.5"),0);assert.equal(compareVersions("1.1.4","1.1.5"),-1);for(const v of ["1.2","1.2.3-beta","1.02.3","1.2.3/evil",undefined])assert.throws(()=>compareVersions(v,"1.1.5"));});
test("Android accepts only stable matching release asset",()=>{assert.equal(androidReleaseUpdate(release,"1.1.5").version,"1.1.6");assert.equal(androidReleaseUpdate(release,"1.1.6"),null);assert.throws(()=>androidReleaseUpdate({...release,prerelease:true},"1.1.5"));assert.throws(()=>androidReleaseUpdate({...release,draft:true},"1.1.5"));assert.throws(()=>androidReleaseUpdate({...release,assets:[]},"1.1.5"));assert.throws(()=>androidReleaseUpdate({...release,assets:[{...release.assets[0],browser_download_url:"https://evil.example/file.apk"}]},"1.1.5"));});
test("web checks only newer versions",()=>{assert.deepEqual(webReleaseUpdate({version:"1.1.6",notes:["fixed"]},"1.1.5"),{version:"1.1.6",notes:"fixed"});assert.equal(webReleaseUpdate({version:"1.1.4"},"1.1.5"),null);assert.throws(()=>webReleaseUpdate({},"1.1.5"));});

import { stableDownloads, automaticUpdatesEnabled, AUTO_UPDATE_KEY } from "../../src/lib/appUpdates.js";
test("automatic updates are default-on and only explicit opt-out disables them",()=>{
  assert.equal(automaticUpdatesEnabled({getItem:()=>null}),true);
  assert.equal(automaticUpdatesEnabled({getItem:k=>k===AUTO_UPDATE_KEY?"off":null}),false);
  assert.equal(automaticUpdatesEnabled({getItem:()=>"on"}),true);
  assert.equal(automaticUpdatesEnabled({getItem:()=>{throw Error("denied")}}),true);
});
test("public downloads accept exact stable asset names and official paths",()=>{
  const name="Chaotic.Neutral.Myco.Tracker_1.1.6_x64-setup.exe";
  const windows={name,state:"uploaded",size:123,browser_download_url:`https://github.com/${RELEASE_REPO}/releases/download/v1.1.6/${name}`};
  const data=stableDownloads({...release,assets:[...release.assets,windows]});
  assert.equal(data.version,"1.1.6"); assert.equal(data.android.size,42); assert.equal(data.windows.url,windows.browser_download_url);
  assert.equal(stableDownloads({...release,assets:[{...windows,browser_download_url:"https://evil.test/setup.exe"}]}).windows,null);
  assert.throws(()=>stableDownloads({...release,draft:true})); assert.throws(()=>stableDownloads({...release,prerelease:true})); assert.throws(()=>stableDownloads({...release,tag_name:"1.1.6"}));
});
