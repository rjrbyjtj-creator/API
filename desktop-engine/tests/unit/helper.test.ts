import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { HelperProcess } from "../../src/computer/helper-process.js";
import { createWindowsHelper } from "../../src/computer/windows-driver.js";

const FAKE = `require("readline").createInterface({input:process.stdin}).on("line",l=>{
 const r=JSON.parse(Buffer.from(l,"base64"));
 if(r.op==="hang")return; if(r.op==="crash")process.exit(1);
 if(r.op==="crash-with-error"){console.error("PowerShell bootstrap failed");process.exit(17);}
 const reply=r.op==="bad"?{id:r.id,ok:false,error:"boom"}:{id:r.id,ok:true,result:r.value};
 console.log("noise");console.log("@@R "+Buffer.from(JSON.stringify(reply)).toString("base64"));});`;

test("helper RPC: Persian round trip, errors, timeout, crash and recovery", async () => {
  const helper = new HelperProcess(() => spawn(process.execPath, ["-e", FAKE]), 60_000);
  assert.equal(await helper.call("echo", { value: "سلام دنیا" }), "سلام دنیا");
  await assert.rejects(helper.call("bad", {}), /boom/);
  await assert.rejects(helper.call("hang", {}, 100), { code: "TIMEOUT" });
  assert.equal(helper.running, false);
  await assert.rejects(helper.call("crash", {}), { code: "DRIVER" });
  await assert.rejects(
    helper.call("crash-with-error", {}),
    (error: unknown) => error instanceof Error &&
      error.message.includes("exit code 17") &&
      error.message.includes("PowerShell bootstrap failed")
  );
  const abort = new AbortController();
  const pending = helper.call("hang", {}, 5000, abort.signal);
  abort.abort();
  await assert.rejects(pending, { code: "CANCELLED" });
  assert.equal(await helper.call("echo", { value: 2 }), 2);
  helper.dispose();
  assert.equal(helper.running, false);
});


test("Windows PowerShell helper starts and answers its bootstrap probe", {
  skip: process.platform !== "win32",
}, async () => {
  const helper = createWindowsHelper(30_000);
  try {
    assert.equal(await helper.call("ping", {}, 15_000), "pong");
    const monitors = await helper.call("monitors", {}, 15_000);
    assert.ok(Array.isArray(monitors), "the helper must return monitor metadata");
  } finally {
    helper.dispose();
  }
});
