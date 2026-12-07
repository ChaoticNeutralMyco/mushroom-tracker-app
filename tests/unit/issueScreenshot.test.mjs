// tests/unit/issueScreenshot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenshotDimensions, optimizeScreenshot, MAX_SCREENSHOT_BYTES } from '../../src/lib/issueScreenshot.mjs';

test('screenshot dimensions preserve aspect ratio and never upscale', () => {
  assert.deepEqual(screenshotDimensions(3840,2160),{width:2048,height:1152});
  assert.deepEqual(screenshotDimensions(1080,1920),{width:1080,height:1920});
  assert.deepEqual(screenshotDimensions(4000,8000),{width:1024,height:2048});
  assert.throws(()=>screenshotDimensions(0,1));
  assert.throws(()=>screenshotDimensions(15000,15000));
});
test('optimization uses PNG when possible; falls back to compressed images and limits size', async () => {
  let pngSize = 200, webpSize = 100000;
  let dimensions = [3840,2160];
  const original = {Image:globalThis.Image, document:globalThis.document, FileReader:globalThis.FileReader};
  const calls = [];
  class MockImage {
    set src(value) { [this.naturalWidth,this.naturalHeight] = dimensions; queueMicrotask(()=>this.onload()); }
  }
  class MockReader {
    async readAsDataURL(blob) { this.result = 'data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64'); this.onload(); }
  }
  const canvas = {
    width:0,height:0, getContext(){ return {fillRect(){},drawImage(){}}; },
    toBlob(resolve,mime,quality) {
      calls.push({mime,quality,width:this.width,height:this.height});
      const size = mime === 'image/png' ? pngSize : webpSize;
      resolve(new Blob([new Uint8Array(size)],{type:mime}));
    },
  };
  try {
    globalThis.Image = MockImage; globalThis.document = {createElement:()=>canvas}; globalThis.FileReader=MockReader;
    const file = new Blob(['image'],{type:'image/png'});
    let result = await optimizeScreenshot(file);
    assert.equal(result.mime,'image/png');
    assert.deepEqual([result.width,result.height],[2048,1152]);
    assert.ok(result.dataUrl.startsWith('data:image/png;base64,'));
    pngSize = MAX_SCREENSHOT_BYTES + 1;
    result = await optimizeScreenshot(file);
    assert.equal(result.mime,'image/webp');
    assert.ok(result.bytes <= MAX_SCREENSHOT_BYTES);
    assert.ok(calls.some(call=>call.mime==='image/webp'));
    assert.equal(canvas.width,1);
    assert.equal(canvas.height,1);
    webpSize=MAX_SCREENSHOT_BYTES+1;
    await assert.rejects(optimizeScreenshot(file),/compressed/);
    await assert.rejects(optimizeScreenshot(new Blob(['text'],{type:'text/plain'})),/Use a PNG/);
  } finally {
    for (const [key,value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key]=value;
    }
  }
});

test('file save must close successfully before caller may clear; incomplete ZIPs and failed writes reject', async () => {
  const {validateIssueZip,writeIssueZip} = await import('../../src/lib/issueScreenshot.mjs');
  // Minimal structural fixture to exercise file lifecycle.
  const bytes = Buffer.alloc(98);
  bytes.writeUInt32LE(0x04034b50,0);
  bytes.writeUInt32LE(0x06054b50,76);
  bytes.writeUInt16LE(1,86);
  bytes.writeUInt32LE(46,88);
  bytes.writeUInt32LE(30,92);
  const zip = new Blob([bytes],{type:'application/zip'});
  await validateIssueZip(zip);
  const steps = [];
  const handle = {async createWritable(){steps.push('open');return{
    async write(){steps.push('write');}, async close(){steps.push('close');}, async abort(){steps.push('abort');}
  };}};
  await writeIssueZip(handle,zip);
  steps.push('may-clear');
  assert.deepEqual(steps,['open','write','close','may-clear']);
  const failed = {async createWritable(){return{
    async write(){}, async close(){throw new Error('Disk full');}, async abort(){steps.push('aborted');}
  };}};
  await assert.rejects(writeIssueZip(failed,zip),/Disk full/);
  assert.equal(steps.at(-1),'aborted');
  await assert.rejects(writeIssueZip(handle,new Blob([bytes.subarray(0,80)],{type:'application/zip'})),/Incomplete/);
});
